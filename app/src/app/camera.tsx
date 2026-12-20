import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CameraType,
  CameraView,
  FlashMode,
  useCameraPermissions,
  type CameraMountError,
} from 'expo-camera';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Reanimated from 'react-native-reanimated';
import { useComposerBottomMargin } from '../lib/composerKeyboardMargin';
import { NeonButton } from '../components/ui';
import { OnceIcon } from '../components/OnceIcon';
import { appAlert } from '../lib/dialog';
import {
  deleteChatFile,
  getLastChatSendError,
  rateLimitMessage,
  sendMediaMessage,
  uploadChatFile,
} from '../services/chat';
import { fonts, spacing, withAlpha } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

const FLASH_CYCLE: FlashMode[] = ['off', 'auto', 'on'];

/** كاميرا جوّه التطبيق — بتفتح كاميرا الهاتف نفسها (مش معرض الصور)،
 *  والصورة بتتاخد لملف مؤقت في التطبيق بس وبتتمسح بعد الإرسال —
 *  مبتتحفظش في الاستوديو/المعرض خالص. شغالة على الويب (getUserMedia)
 *  وعلى التطبيق الأصلي.
 *
 *  التبديل أمامي/خلفي بيحصل ورا حركة قلب وغطاء هادي يخفي زمن إعادة
 *  ربط الجلسة، مع حارس ضد الضغط المتكرر وتصفير ready أثناء التبديل —
 *  فلا تجميد باين ولا تراكم طلبات. وأي فشل بدء بيبان بتنبيه عربي
 *  وزر إعادة محاولة بدل السواد الصامت (onMountError). */
export default function CameraScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    conversationId?: string;
    senderId?: string;
    replyToId?: string;
  }>();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>('back');
  const [ready, setReady] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [flash, setFlash] = useState<FlashMode>('off');
  const [mountError, setMountError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoSource, setPhotoSource] = useState<'camera' | 'gallery'>('camera');
  /** مرة واحدة لصورة الكاميرا — نفس أيقونة ١ بتاعة المعرض في الشات */
  const [viewOnce, setViewOnce] = useState(false);
  /** تعليق الصورة — بيتبعت مشفر جوه ظرف مفتاح الوسائط */
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);

  const flippingRef = useRef(false);
  const flipTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef(0);
  const spinTargetRef = useRef(0);
  const [flipScale] = useState(() => new Animated.Value(1));
  const [coverOpacity] = useState(() => new Animated.Value(0));
  const [spinAnim] = useState(() => new Animated.Value(0));
  const [focusAnim] = useState(() => new Animated.Value(0));

  const composerMarginStyle = useComposerBottomMargin(insets.bottom + spacing.md);
  const conversationId = params.conversationId ?? '';
  const senderId = params.senderId ?? '';
  const replyToId = params.replyToId ? params.replyToId : null;

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReducedMotion(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  useEffect(
    () => () => {
      if (flipTimeoutRef.current) clearTimeout(flipTimeoutRef.current);
    },
    [],
  );

  // لو الجلسة ما فتحتش خالص (لا ready ولا خطأ) منسيبش سواد صامت —
  // بعد مهلة كافية بنعرض نفس تنبيه الخطأ وإعادة المحاولة.
  useEffect(() => {
    if (!permission?.granted || ready || photoUri || mountError) return;
    const id = setTimeout(() => setMountError('timeout'), 6000);
    return () => clearTimeout(id);
  }, [permission?.granted, ready, photoUri, mountError, retryKey, facing]);

  const endFlipCover = useCallback(() => {
    if (flipTimeoutRef.current) {
      clearTimeout(flipTimeoutRef.current);
      flipTimeoutRef.current = null;
    }
    flippingRef.current = false;
    setFlipping(false);
    Animated.timing(coverOpacity, {
      toValue: 0,
      duration: reducedMotion ? 0 : 260,
      useNativeDriver: true,
    }).start();
  }, [coverOpacity, reducedMotion]);

  const onCameraReady = useCallback(() => {
    setReady(true);
    endFlipCover();
  }, [endFlipCover]);

  const onMountError = useCallback(
    (event: CameraMountError) => {
      setReady(false);
      setMountError(event?.message ?? 'mount-error');
      endFlipCover();
    },
    [endFlipCover],
  );

  const retryMount = useCallback(() => {
    setMountError(null);
    setReady(false);
    setRetryKey((k) => k + 1);
  }, []);

  /** تبديل أمامي/خلفي: قلب ناعم + غطاء يخفي إعادة الربط، مرة واحدة
   *  في المرة (الحارس يمنع التراكم)، وready بيتصفّر لحد ما الجلسة
   *  الجديدة تفتح فعلاً. */
  const flipCamera = useCallback(() => {
    if (flippingRef.current || mountError || photoUri) return;
    flippingRef.current = true;
    setFlipping(true);
    setReady(false);
    Haptics.selectionAsync().catch(() => {});
    spinTargetRef.current += 180;
    Animated.timing(spinAnim, {
      toValue: spinTargetRef.current,
      duration: reducedMotion ? 0 : 450,
      useNativeDriver: true,
    }).start();
    const half = reducedMotion ? 0 : 200;
    Animated.parallel([
      Animated.timing(flipScale, {
        toValue: 0.02,
        duration: half,
        useNativeDriver: true,
      }),
      Animated.timing(coverOpacity, {
        toValue: 1,
        duration: half,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setFacing((f) => (f === 'back' ? 'front' : 'back'));
      Animated.timing(flipScale, {
        toValue: 1,
        duration: half,
        useNativeDriver: true,
      }).start();
      // أمان: لو ready اتأخر عن كده، الغطاء يتشال والحارس يتفك —
      // ومهلة السواد فوق هتعرض تنبيه الخطأ لو الجلسة ما فتحتش.
      flipTimeoutRef.current = setTimeout(endFlipCover, 4000);
    });
  }, [coverOpacity, endFlipCover, flipScale, mountError, photoUri, reducedMotion, spinAnim]);

  /** دوسة على المعاينة = حلقة تركيز بصرية، دوستين = تبديل الكاميرا. */
  const onPreviewPress = useCallback(
    (x: number, y: number) => {
      const now = Date.now();
      if (now - lastTapRef.current < 300) {
        lastTapRef.current = 0;
        flipCamera();
        return;
      }
      lastTapRef.current = now;
      setFocusPoint({ x, y });
      focusAnim.setValue(0);
      Animated.sequence([
        Animated.timing(focusAnim, {
          toValue: 1,
          duration: reducedMotion ? 0 : 180,
          useNativeDriver: true,
        }),
        Animated.delay(320),
        Animated.timing(focusAnim, {
          toValue: 0,
          duration: reducedMotion ? 0 : 220,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [flipCamera, focusAnim, reducedMotion],
  );

  const cycleFlash = useCallback(() => {
    Haptics.selectionAsync().catch(() => {});
    setFlash((f) => FLASH_CYCLE[(FLASH_CYCLE.indexOf(f) + 1) % FLASH_CYCLE.length]);
  }, []);

  const takePhoto = useCallback(async () => {
    if (!cameraRef.current || !ready || flippingRef.current) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.8,
        skipProcessing: true,
      });
      if (photo?.uri) {
        setPhotoSource('camera');
        setViewOnce(false);
        setCaption('');
        setPhotoUri(photo.uri);
      }
    } catch {
      appAlert(t('common.error'), t('camera.captureFailed'));
    }
  }, [ready, t]);

  /** المعرض من شاشة الكاميرا: اختيار صورة موجودة ومراجعتها وإرسالها
   *  بنفس مسار صورة الكاميرا (من غير ما نمسح ملف المستخدم بعد الإرسال). */
  const pickFromGallery = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    setPhotoSource('gallery');
    setViewOnce(false);
    setCaption('');
    setPhotoUri(res.assets[0].uri);
  }, []);

  const sendPhoto = useCallback(async () => {
    if (!photoUri || !conversationId || !senderId || busy) return;
    setBusy(true);
    try {
      const extMatch = /\.(\w+)(?:\?.*)?$/.exec(photoUri);
      const ext = (extMatch?.[1] ?? 'jpg').toLowerCase();
      const contentType =
        ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const path = await uploadChatFile(
        'chat-media',
        conversationId,
        senderId,
        photoUri,
        ext === 'jpeg' ? 'jpg' : ext,
        contentType,
      );
      if (!path) {
        appAlert(t('common.error'), t('misc.photoUploadFailed'));
        return;
      }
      const msg = await sendMediaMessage(
        conversationId,
        senderId,
        'image',
        path,
        replyToId,
        null,
        viewOnce,
        caption,
      );
      if (!msg) {
        // الرفع نجح بس الرسالة متحفظتش — امسح الملف من التخزين عشان
        // ميبقاش يتيم، وسيب الصورة المحلية والشاشة مفتوحة عشان
        // المستخدم يحاول تاني. حد السرعة ليه رسالة عربية واضحة.
        await deleteChatFile('chat-media', path);
        appAlert(
          t('common.error'),
          rateLimitMessage(getLastChatSendError()) ??
            t('misc.photoSendFailed'),
        );
        return;
      }
      // امسح الملف المؤقت من الهاتف بعد ما اتبعت — ميفضلش أي أثر.
      // صورة المعرض ملف المستخدم نفسه، ما تتمسحش.
      if (photoSource === 'camera' && photoUri.startsWith('file://')) {
        try {
          new File(photoUri).delete();
        } catch {
          // الملف مش موجود أصلًا — تمام
        }
      }
      router.back();
    } catch {
      appAlert(t('common.error'), t('misc.photoSendFailed'));
    } finally {
      setBusy(false);
    }
  }, [photoUri, photoSource, viewOnce, caption, conversationId, senderId, replyToId, busy, t]);

  // ---- الإذن ----
  if (!permission) {
    return <View style={styles.black} />;
  }
  if (!permission.granted) {
    return (
      <View style={styles.permission}>
        <Ionicons name="camera-outline" size={64} color={colors.muted} />
        <Text style={styles.permissionTitle}>{t('camera.needPermission')}</Text>
        <Text style={styles.permissionText}>{t('camera.permissionHint')}</Text>
        {permission.canAskAgain ? (
          <NeonButton title={t('camera.allow')} onPress={() => void requestPermission()} />
        ) : (
          <NeonButton
            title={t('camera.openSettings')}
            onPress={() => void Linking.openSettings()}
          />
        )}
        <TouchableOpacity onPress={() => router.back()} style={{ marginTop: spacing.lg }}>
          <Text style={{ color: colors.muted }}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ---- مراجعة الصورة بعد الالتقاط/الاختيار ----
  // الترتيب المعتمد: أدوات فوق، كبسولة تعليق وجنبها مرة واحدة براها تحت،
  // إرسال دائرة بنفسجية. التعليق بيتبعت مشفر جوه ظرف المفتاح.
  if (photoUri) {
    return (
      <View style={styles.black}>
        {/* الصورة كاملة بلا قصّ (زي ما هتتبعت بالظبط) */}
        <Image
          source={{ uri: photoUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
        />
        {/* أدوات فوق: إعادة التصوير + إغلاق، حبّات شيت صلبة هادية */}
        <View style={[styles.previewTools, { marginTop: insets.top + spacing.md }]}>
          <TouchableOpacity
            onPress={() => {
              setPhotoUri(null);
              setViewOnce(false);
              setCaption('');
            }}
            style={[styles.previewToolPill, busy && styles.previewOff]}
            disabled={busy}
            hitSlop={6}
            accessibilityLabel={t('camera.retake')}>
            <Ionicons name="refresh-outline" size={19} color={colors.primaryBright} />
            <Text style={styles.previewToolText}>{t('camera.retake')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.previewToolCircle, busy && styles.previewOff]}
            disabled={busy}
            hitSlop={6}
            accessibilityLabel={t('common.cancel')}>
            <Ionicons name="close" size={22} color={colors.text} />
          </TouchableOpacity>
        </View>
        {/* تحت: كبسولة تعليق + مرة واحدة براها جنبها + إرسال دائرة
            بنفسجية — الكيبورد بيرفعها بارتفاعه الفعلي */}
        <KeyboardAvoidingView
          automaticOffset
          behavior="padding"
          style={styles.previewBottomWrap}>
          <Reanimated.View
            style={[styles.previewBottomRow, composerMarginStyle]}>
            <View style={styles.captionCapsule}>
              <TextInput
                value={caption}
                onChangeText={(v) => setCaption(v.slice(0, 500))}
                placeholder={t('reels.caption')}
                placeholderTextColor={colors.muted}
                style={styles.captionInput}
                multiline
                maxLength={500}
                editable={!busy}
                cursorColor={colors.primaryBright}
                selectionColor={colors.primaryBright}
              />
            </View>
            <TouchableOpacity
              onPress={() => setViewOnce((v) => !v)}
              disabled={busy}
              hitSlop={6}
              style={[styles.previewOnceBtn, busy && styles.previewOff]}
              accessibilityLabel={t('chat.viewOnce')}
              accessibilityState={{ selected: viewOnce }}>
              <OnceIcon size={38} active={viewOnce} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void sendPhoto()}
              disabled={busy}
              style={[styles.previewSendCircle, busy && styles.previewOff]}
              accessibilityLabel={t('camera.send')}>
              {busy ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Ionicons
                  name="paper-plane"
                  size={22}
                  color="#ffffff"
                  style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }}
                />
              )}
            </TouchableOpacity>
          </Reanimated.View>
        </KeyboardAvoidingView>
      </View>
    );
  }

  const flashLabel =
    flash === 'off'
      ? t('camera.flashOff')
      : flash === 'auto'
        ? t('camera.flashAuto')
        : t('camera.flashOn');
  const spinRotate = spinAnim.interpolate({
    inputRange: [0, 360],
    outputRange: ['0deg', '360deg'],
  });

  // ---- المعاينة الحية ----
  return (
    <View style={styles.black}>
      <Animated.View style={[styles.cameraWrap, { transform: [{ scaleX: flipScale }] }]}>
        <CameraView
          key={retryKey}
          ref={cameraRef}
          style={styles.camera}
          facing={facing}
          flash={flash}
          onCameraReady={onCameraReady}
          onMountError={onMountError}
        />
      </Animated.View>
      {/* غطاء القلب: يخفي تجميد/سواد إعادة ربط الجلسة أثناء التبديل */}
      <Animated.View
        pointerEvents="none"
        style={[styles.flipCover, { opacity: coverOpacity }]}
      />
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={(e) => onPreviewPress(e.nativeEvent.locationX, e.nativeEvent.locationY)}
      />
      {focusPoint ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.focusRing,
            {
              left: focusPoint.x - 37,
              top: focusPoint.y - 37,
              opacity: focusAnim,
              transform: [
                {
                  scale: focusAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1.3, 1],
                  }),
                },
              ],
            },
          ]}
        />
      ) : null}

      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.glassBtn}
          hitSlop={8}
          accessibilityLabel={t('common.cancel')}>
          <Ionicons name="close" size={24} color={colors.white} />
        </TouchableOpacity>
        <View style={styles.who}>
          <Text style={styles.whoText}>
            {facing === 'back' ? t('camera.backCamera') : t('camera.frontCamera')}
          </Text>
        </View>
        <TouchableOpacity
          onPress={cycleFlash}
          style={[styles.glassBtn, flash !== 'off' && styles.glassBtnLit]}
          hitSlop={8}
          accessibilityLabel={flashLabel}>
          <Ionicons
            name={flash === 'off' ? 'flash-off-outline' : 'flash-outline'}
            size={23}
            color={colors.white}
          />
          <Text style={styles.flashBadge}>{flashLabel}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.hint} pointerEvents="none">
        {t('camera.doubleTapFlip')}
      </Text>

      <View style={styles.bottomBar}>
        <View style={styles.side}>
          <TouchableOpacity
            onPress={() => void pickFromGallery()}
            style={styles.galleryBtn}
            hitSlop={8}
            accessibilityLabel={t('camera.gallery')}>
            <Ionicons name="images-outline" size={23} color={colors.white} />
          </TouchableOpacity>
          <Text style={styles.sideLabel}>{t('camera.gallery')}</Text>
        </View>
        <TouchableOpacity
          onPress={() => void takePhoto()}
          disabled={!ready || flipping}
          style={[styles.shutter, (!ready || flipping) && { opacity: 0.5 }]}
          hitSlop={12}
          accessibilityLabel={t('camera.tapToCapture')}>
          <View style={styles.shutterInner} />
        </TouchableOpacity>
        <View style={styles.side}>
          <TouchableOpacity
            onPress={flipCamera}
            disabled={flipping}
            style={styles.glassBtn}
            hitSlop={8}
            accessibilityLabel={facing === 'back' ? t('camera.front') : t('camera.back')}>
            <Animated.View style={{ transform: [{ rotate: spinRotate }] }}>
              <Ionicons name="camera-reverse-outline" size={24} color={colors.white} />
            </Animated.View>
          </TouchableOpacity>
          <Text style={styles.sideLabel}>
            {facing === 'back' ? t('camera.front') : t('camera.back')}
          </Text>
        </View>
      </View>

      {mountError ? (
        <View style={styles.errorOverlay}>
          <Ionicons name="alert-circle-outline" size={56} color={colors.muted} />
          <Text style={styles.errorTitle}>{t('camera.mountError')}</Text>
          <NeonButton title={t('camera.retry')} onPress={retryMount} />
          <TouchableOpacity onPress={() => router.back()} style={{ marginTop: spacing.lg }}>
            <Text style={{ color: colors.muted }}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    black: { flex: 1, backgroundColor: '#000000' },
    cameraWrap: { flex: 1 },
    camera: { flex: 1 },
    flipCover: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(18,10,38,0.94)',
    },
    focusRing: {
      position: 'absolute',
      width: 74,
      height: 74,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: colors.primaryBright,
    },
    topBar: {
      position: 'absolute',
      top: spacing.xl,
      left: spacing.lg,
      right: spacing.lg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    who: { alignItems: 'center' },
    whoText: {
      color: 'rgba(255,255,255,0.92)',
      fontSize: fonts.sizes.sm,
      fontWeight: '700',
      textShadowColor: 'rgba(0,0,0,0.6)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 8,
    },
    glassBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.16)',
      backgroundColor: 'rgba(11,11,18,0.42)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    glassBtnLit: {
      backgroundColor: withAlpha(colors.primary, 0.55),
      borderColor: withAlpha(colors.primaryPale, 0.6),
    },
    flashBadge: {
      position: 'absolute',
      bottom: -16,
      fontSize: 10,
      fontWeight: '700',
      color: colors.primaryBright,
    },
    hint: {
      position: 'absolute',
      bottom: 132,
      left: 0,
      right: 0,
      textAlign: 'center',
      fontSize: fonts.sizes.sm,
      color: 'rgba(255,255,255,0.75)',
      textShadowColor: 'rgba(0,0,0,0.8)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 8,
    },
    bottomBar: {
      position: 'absolute',
      bottom: spacing.xxl,
      left: spacing.xl,
      right: spacing.xl,
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
    },
    side: { width: 64, alignItems: 'center', gap: 7 },
    sideLabel: {
      fontSize: 11,
      color: 'rgba(255,255,255,0.8)',
      textShadowColor: 'rgba(0,0,0,0.7)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 6,
    },
    galleryBtn: {
      width: 46,
      height: 46,
      borderRadius: 13,
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.55)',
      backgroundColor: 'rgba(26,22,38,0.6)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    shutter: {
      width: 78,
      height: 78,
      borderRadius: 39,
      borderWidth: 4,
      borderColor: colors.white,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },
    shutterInner: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: colors.white,
    },
    previewTools: {
      position: 'absolute',
      top: 0,
      start: spacing.md,
      end: spacing.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    previewToolPill: {
      height: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: colors.sheet,
      borderRadius: 999,
      paddingHorizontal: 16,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 12,
      elevation: 6,
    },
    previewToolText: {
      color: colors.text,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
    },
    previewToolCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.sheet,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 12,
      elevation: 6,
    },
    previewBottomWrap: {
      position: 'absolute',
      start: 0,
      end: 0,
      bottom: 0,
    },
    previewBottomRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
    },
    captionCapsule: {
      flex: 1,
      minHeight: 52,
      maxHeight: 110,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.sheet,
      borderRadius: 26,
      paddingStart: 18,
      paddingEnd: 18,
      paddingVertical: 6,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.28,
      shadowRadius: 16,
      elevation: 8,
    },
    captionInput: {
      flex: 1,
      color: colors.text,
      fontSize: fonts.sizes.md,
      maxHeight: 96,
      paddingVertical: 6,
    },
    previewOnceBtn: {
      width: 46,
      height: 54,
      alignItems: 'center',
      justifyContent: 'center',
    },
    previewSendCircle: {
      width: 54,
      height: 54,
      borderRadius: 27,
      backgroundColor: colors.primaryCalm,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.28,
      shadowRadius: 16,
      elevation: 8,
    },
    previewOff: { opacity: 0.55 },
    errorOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(6,6,11,0.92)',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      padding: spacing.xl,
    },
    errorTitle: {
      color: colors.white,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
      textAlign: 'center',
      lineHeight: 26,
    },
    permission: {
      flex: 1,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      padding: spacing.xl,
    },
    permissionTitle: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: fonts.weights.bold,
      textAlign: 'center',
    },
    permissionText: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      textAlign: 'center',
      marginBottom: spacing.sm,
    },
  });
