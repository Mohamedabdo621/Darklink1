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
import { CameraPreview } from '../components/camera/CameraPreview';
import { useCameraPermissionState } from '../components/camera/useCameraPermissionState';
import type {
  CameraFacing,
  CameraFlash,
  CameraPreviewHandle,
} from '../components/camera/types';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Reanimated from 'react-native-reanimated';
import { useComposerBottomMargin } from '../lib/composer/composerKeyboardMargin';
import { NeonButton } from '../components/ui';
import { PhotoPermissionNotice } from '../components/PhotoPermissionNotice';
import { OnceIcon } from '../components/OnceIcon';
import { LazyImageEditor as ImageEditor } from '../components/image-editor/LazyImageEditor';
import {
  type EditedImage,
  type ImageEditorSource,
  type ImageEditorState,
} from '../components/image-editor/types';
import { appAlert } from '../lib/dialog';
import {
  getLastChatSendError,
  rateLimitMessage,
  sendChatMediaFile,
} from '../services/chat';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

const FLASH_CYCLE: CameraFlash[] = ['off', 'auto', 'on'];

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
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const params = useLocalSearchParams<{
    conversationId?: string;
    senderId?: string;
    replyToId?: string;
  }>();
  const permission = useCameraPermissionState();
  const requestPermission = permission.requestPermission;
  const cameraRef = useRef<CameraPreviewHandle>(null);
  const [facing, setFacing] = useState<CameraFacing>('back');
  const [ready, setReady] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [flash, setFlash] = useState<CameraFlash>('off');
  const [mountError, setMountError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoSource, setPhotoSource] = useState<'camera' | 'gallery'>('camera');
  // الأصل محفوظ عشان تغيير الفلتر بعد الالتقاط يبدأ منه، مش من نسخة
  // اتفلترت قبل كده فتتركب الفلاتر فوق بعض.
  const [originalPhoto, setOriginalPhoto] = useState<ImageEditorSource | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorState, setEditorState] = useState<ImageEditorState | undefined>(undefined);
  /** مرة واحدة لصورة الكاميرا — نفس أيقونة ١ بتاعة المعرض في الشات */
  const [viewOnce, setViewOnce] = useState(false);
  /** تعليق الصورة — بيتبعت مشفر جوه ظرف مفتاح الوسائط */
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);
  /** رفض إذن المعرض من زرار المعرض — شرح هادي + زر إعدادات،
   *  وإذن الكاميرا نفسه ليه شاشته الكاملة تحت */
  const [galleryPermDenied, setGalleryPermDenied] = useState(false);
  const [gridOn, setGridOn] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState<0 | 3 | 5>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const flippingRef = useRef(false);
  const shootingRef = useRef(false);
  const sendBusyRef = useRef(false);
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
    if (!permission.granted || ready || photoUri || mountError) return;
    const id = setTimeout(() => setMountError('timeout'), 6000);
    return () => clearTimeout(id);
  }, [permission.granted, ready, photoUri, mountError, retryKey, facing]);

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
    (message: string) => {
      setReady(false);
      setMountError(message || 'mount-error');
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
      cameraRef.current?.focus(x, y);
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
    if (!cameraRef.current || !ready || flippingRef.current || shootingRef.current) return;
    shootingRef.current = true;
    try {
      const photo = await cameraRef.current.takePhoto();
      if (photo?.uri && photo.width > 0 && photo.height > 0) {
        setPhotoSource('camera');
        setViewOnce(false);
        setCaption('');
        setOriginalPhoto({ uri: photo.uri, width: photo.width, height: photo.height });
        setEditorState(undefined);
        setPhotoUri(photo.uri);
        setEditorOpen(true);
      }
    } catch {
      appAlert(t('common.error'), t('camera.captureFailed'));
    } finally {
      shootingRef.current = false;
    }
  }, [ready, t]);

  const cancelCountdown = useCallback(() => {
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = null;
    setCountdown(null);
  }, []);

  const shootWithTimer = useCallback(() => {
    if (countdown !== null) {
      cancelCountdown();
      return;
    }
    if (!ready || flippingRef.current || shootingRef.current) return;
    if (timerSeconds === 0) {
      void takePhoto();
      return;
    }
    let remaining = timerSeconds;
    setCountdown(remaining);
    Haptics.selectionAsync().catch(() => {});
    countdownRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        cancelCountdown();
        void takePhoto();
      } else {
        setCountdown(remaining);
        Haptics.selectionAsync().catch(() => {});
      }
    }, 1000);
  }, [cancelCountdown, countdown, ready, takePhoto, timerSeconds]);

  /** المعرض من شاشة الكاميرا: اختيار صورة موجودة ومراجعتها وإرسالها
   *  بنفس مسار صورة الكاميرا (من غير ما نمسح ملف المستخدم بعد الإرسال). */
  const pickFromGallery = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setGalleryPermDenied(true);
      return;
    }
    setGalleryPermDenied(false);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    if (asset.width <= 0 || asset.height <= 0) return;
    setPhotoSource('gallery');
    setViewOnce(false);
    setCaption('');
    setOriginalPhoto({ uri: asset.uri, width: asset.width, height: asset.height });
    setEditorState(undefined);
    setPhotoUri(asset.uri);
    setEditorOpen(true);
  }, []);

  const onEditorConfirm = useCallback(
    (images: EditedImage[], states: ImageEditorState[]) => {
      const image = images[0];
      setEditorOpen(false);
      if (!image) return;
      setPhotoUri(image.uri);
      setEditorState(states[0]);
    },
    [],
  );

  const sendPhoto = useCallback(async () => {
    if (!photoUri || !conversationId || !senderId || busy || sendBusyRef.current) return;
    sendBusyRef.current = true;
    setBusy(true);
    try {
      const extMatch = /\.(\w+)(?:\?.*)?$/.exec(photoUri);
      const ext = (extMatch?.[1] ?? 'jpg').toLowerCase();
      const contentType =
        ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const msg = await sendChatMediaFile({
        conversationId,
        senderId,
        kind: 'image',
        localUri: photoUri,
        ext: ext === 'jpeg' ? 'jpg' : ext,
        contentType,
        replyToId,
        viewOnce,
        caption,
      });
      if (!msg) {
        // الرسالة متحفظتش — سيب الصورة المحلية والشاشة مفتوحة عشان
        // المستخدم يحاول تاني. حد السرعة ليه رسالة عربية واضحة.
        appAlert(
          t('common.error'),
          rateLimitMessage(getLastChatSendError()) ??
            t('misc.photoSendFailed'),
        );
        return;
      }
      // امسح الملفات المؤقتة بعد الإرسال — أصل الكاميرا والنسخة
      // المعدلة. أصل المعرض ملف المستخدم نفسه، ما يتمسحش.
      const temporaryUris = new Set<string>();
      if (photoUri.startsWith('file://')) temporaryUris.add(photoUri);
      if (photoSource === 'camera' && originalPhoto?.uri.startsWith('file://')) {
        temporaryUris.add(originalPhoto.uri);
      }
      if (photoSource === 'gallery' && photoUri === originalPhoto?.uri) {
        temporaryUris.delete(photoUri);
      }
      for (const uri of temporaryUris) {
        try {
          new File(uri).delete();
        } catch {
          // الملف مش موجود أصلًا — تمام
        }
      }
      router.back();
    } catch {
      appAlert(t('common.error'), t('misc.photoSendFailed'));
    } finally {
      sendBusyRef.current = false;
      setBusy(false);
    }
  }, [photoUri, photoSource, originalPhoto, viewOnce, caption, conversationId, senderId, replyToId, busy, t]);

  // ---- الإذن ----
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
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.permissionCancel}>
          <Text style={{ color: colors.muted }}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // نفس محرر المعرض والمنشور والستوري: بيفتح بعد الالتقاط أو اختيار
  // صورة من المعرض، وإلغاؤه يرجع لمراجعة الصورة من غير ما يضيعها.
  if (editorOpen && originalPhoto) {
    return (
      <ImageEditor
        sources={[originalPhoto]}
        defaultRatio="free"
        initialState={editorState}
        onCancel={() => setEditorOpen(false)}
        onConfirm={onEditorConfirm}
      />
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
              setOriginalPhoto(null);
              setEditorState(undefined);
              setEditorOpen(false);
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
            onPress={() => setEditorOpen(true)}
            style={[styles.previewToolPill, busy && styles.previewOff]}
            disabled={busy || !originalPhoto}
            hitSlop={6}
            accessibilityLabel={ar ? 'تعديل وفلاتر' : 'Edit and filters'}>
            <Ionicons name="color-filter-outline" size={19} color={colors.primaryBright} />
            <Text style={styles.previewToolText}>{ar ? 'فلاتر' : 'Filters'}</Text>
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
                placeholder={t('storyCreate.caption')}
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
  // زي كاميرا الموبايل: شريط أسود فوق (فلاش/إغلاق) وشريط أسود تحت
  // (معرض/تصوير/تبديل)، والمعاينة مستطيلة بحواف مستقيمة بينهما.
  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: insets.top + spacing.md,
          paddingBottom: insets.bottom + spacing.md,
        },
      ]}>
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
        <View style={styles.flashWrap}>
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
          </TouchableOpacity>
          <Text style={styles.flashBadge}>{flashLabel}</Text>
        </View>
      </View>

      <View style={styles.frameArea}>
        <View style={styles.frame}>
          <Animated.View
            style={[styles.cameraWrap, { transform: [{ scaleX: flipScale }] }]}>
            <CameraPreview
              ref={cameraRef}
              facing={facing}
              flash={flash}
              retryKey={retryKey}
              onReady={onCameraReady}
              onError={onMountError}
            />
          </Animated.View>
          {/* غطاء القلب: يخفي تجميد/سواد إعادة ربط الجلسة أثناء التبديل */}
          <Animated.View
            pointerEvents="none"
            style={[styles.flipCover, { opacity: coverOpacity }]}
          />
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={(e) =>
              onPreviewPress(e.nativeEvent.locationX, e.nativeEvent.locationY)
            }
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
          {gridOn ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={[styles.gridLineV, { left: '33.333%' }]} />
              <View style={[styles.gridLineV, { left: '66.666%' }]} />
              <View style={[styles.gridLineH, { top: '33.333%' }]} />
              <View style={[styles.gridLineH, { top: '66.666%' }]} />
            </View>
          ) : null}
          {countdown !== null ? (
            <View pointerEvents="none" style={styles.countdownWrap}>
              <Text style={styles.countdownText}>{countdown}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.cameraTools}>
        <TouchableOpacity
          onPress={() => setGridOn((v) => !v)}
          style={[styles.toolPill, gridOn && styles.toolPillOn]}
          accessibilityLabel={ar ? 'شبكة التصوير' : 'Camera grid'}
          accessibilityState={{ selected: gridOn }}>
          <Ionicons name="grid-outline" size={18} color={colors.white} />
          <Text style={styles.toolText}>{ar ? 'شبكة' : 'Grid'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTimerSeconds((v) => (v === 0 ? 3 : v === 3 ? 5 : 0))}
          style={[styles.toolPill, timerSeconds > 0 && styles.toolPillOn]}
          accessibilityLabel={ar ? 'مؤقت التصوير' : 'Camera timer'}>
          <Ionicons name="timer-outline" size={18} color={colors.white} />
          <Text style={styles.toolText}>
            {timerSeconds === 0 ? (ar ? 'مؤقت' : 'Timer') : `${timerSeconds}s`}
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.hint} pointerEvents="none">
        {t('camera.doubleTapFlip')}
      </Text>

      {galleryPermDenied ? (
        <View style={styles.galleryNotice}>
          <PhotoPermissionNotice onDismiss={() => setGalleryPermDenied(false)} />
        </View>
      ) : null}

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
          onPress={shootWithTimer}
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
    // زي كاميرا الموبايل الأصلية: شريط أسود صلب فوق وتحت، ومعاينة
    // مستطيلة من الحافة للحافة بحواف مستقيمة بين الشريطين.
    screen: {
      flex: 1,
      backgroundColor: '#000000',
    },
    frameArea: {
      flex: 1,
      justifyContent: 'center',
      backgroundColor: '#000000',
    },
    frame: {
      width: '100%',
      aspectRatio: 3 / 4,
      maxHeight: '100%',
      overflow: 'hidden',
      backgroundColor: '#000000',
      // locationX فيزيائي من الشمال، وYoga في RTL بيقلب left
      // بتاع مربع التركيز المطلق فكان بيظهر معكوس (دوسة يمين
      // تطلع شمال — بلاغ Alex 2027-01-01). ltr هنا بيخلي left
      // فيزيائي زي locationX في العربي والإنجليزي. الإطار جواه
      // الكاميرا ومربع التركيز بس، مفيش محتوى بيتأثر بالاتجاه.
      direction: 'ltr',
    },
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
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      backgroundColor: '#000000',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    flashWrap: { alignItems: 'center', gap: 4 },
    who: { alignItems: 'center', paddingTop: 13 },
    whoText: {
      color: colors.white,
      fontSize: fonts.sizes.sm,
      fontWeight: '700',
    },
    glassBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.16)',
      backgroundColor: 'rgba(255,255,255,0.08)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    glassBtnLit: {
      backgroundColor: colors.primaryCalm,
      borderColor: colors.primaryCalm,
    },
    flashBadge: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.primaryBright,
    },
    gridLineV: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(255,255,255,0.45)',
    },
    gridLineH: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(255,255,255,0.45)',
    },
    countdownWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    countdownText: {
      color: colors.white,
      fontSize: 88,
      fontWeight: '800',
      textShadowColor: 'rgba(0,0,0,0.55)',
      textShadowRadius: 12,
    },
    cameraTools: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing.md,
      paddingTop: spacing.md,
      backgroundColor: '#000000',
    },
    toolPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 19,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.16)',
      backgroundColor: 'rgba(255,255,255,0.08)',
    },
    toolPillOn: {
      backgroundColor: colors.primaryCalm,
      borderColor: colors.primaryCalm,
    },
    toolText: { color: colors.white, fontSize: fonts.sizes.sm, fontWeight: '700' },
    hint: {
      textAlign: 'center',
      fontSize: fonts.sizes.sm,
      color: 'rgba(255,255,255,0.65)',
      backgroundColor: '#000000',
      paddingTop: spacing.md,
    },
    bottomBar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      backgroundColor: '#000000',
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.md,
    },
    side: { width: 64, alignItems: 'center', gap: 7 },
    sideLabel: {
      fontSize: 11,
      color: 'rgba(255,255,255,0.8)',
    },
    galleryBtn: {
      width: 46,
      height: 46,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.35)',
      backgroundColor: 'rgba(255,255,255,0.08)',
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
    permissionCancel: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      marginTop: spacing.sm,
    },
    galleryNotice: {
      backgroundColor: '#000000',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
    },
    permissionText: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      textAlign: 'center',
      marginBottom: spacing.sm,
    },
  });
