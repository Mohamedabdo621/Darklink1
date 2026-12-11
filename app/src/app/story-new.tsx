// بند 30 + 10 + 50 — إنشاء قصة: اختيار الوسائط أولًا (كاميرا / معرض /
// قصة نصية كصفوف بسيطة مش كروت)، معاينة القصة النصية قبل النشر،
// رفع صورة/فيديو مع شريط تقدّم. الفيديو لحد 30 دقيقة (بند 50، تحديث
// 2026-12-10): المنتقي بيقبل لحد 30 دقيقة، والمحرر الأصلي
// (react-native-video-trim، زي واتساب — خط زمني + مقابض سحب +
// معاينة حيّة) بيقصّ أي مقطع ≤60 ثانية؛ الأطول من 30 دقيقة بس هو
// اللي مرفوض عند الاختيار. الخادم بيرفض الأطول من 60 ثانية كخط
// دفاع أخير.
import React, { useState, useMemo } from 'react';
import { ActivityIndicator, I18nManager, Image, Linking, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import VideoTrim, { showEditor, trim } from 'react-native-video-trim';
import type { FinishTrimmingEvent, VideoTrimErrorEvent } from 'react-native-video-trim';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { NeonButton, BackButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { compressImage } from '../lib/compressImage';
import { createImageStory, createTextStory, createVideoStory } from '../services/stories';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

/** أقصى طول للمقطع المقصوص اللي بيتنشر — 60 ثانية (بند 50). */
const VIDEO_MAX_SECONDS = 60;
/** أقصى طول للفيديو اللي ينفع يتختار للقصة — 30 دقيقة (تحديث 2026-12-10). */
const VIDEO_PICK_MAX_SECONDS = 30 * 60;

/** يحوّل مسارًا مطلقًا (من غير مخطط) إلى file:// — الرفع بيحتاج URI. */
function toFileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

/**
 * محرر القصّ الأصلي (WhatsApp-style): خط زمني بمصغّرات + مقابض سحب
 * لاختيار مقطع ≤60 ثانية، ومعاينة حيّة للمقطع المختار. بيرجع مسار
 * الملف المقصوص، أو null لو المستخدم لغى. بيرمي خطأ لو فشل القصّ
 * نفسه (onError) أو لو الموديول الأصلي مش موجود (Expo Go).
 */
async function openVideoTrimmer(
  uri: string,
  opts: {
    theme: 'light' | 'dark';
    accent: string;
    headerText: string;
    saveText: string;
    cancelText: string;
    trimmingText: string;
  },
): Promise<string | null> {
  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    let subs: ReturnType<typeof VideoTrim.onFinishTrimming>[] = [];
    const cleanup = () => {
      subs.forEach((s) => s.remove());
      subs = [];
    };
    const done = (value: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };
    subs = [
      VideoTrim.onFinishTrimming(({ outputPath }: FinishTrimmingEvent) =>
        done(toFileUri(outputPath)),
      ),
      VideoTrim.onCancel(() => done(null)),
      VideoTrim.onError(({ message }: VideoTrimErrorEvent) => fail(message)),
      // احتياط: لو اتقفل المحرر من غير onCancel (زر الرجوع في أندرويد)
      VideoTrim.onHide(() => done(null)),
    ];
    try {
      showEditor(uri, {
        maxDuration: VIDEO_MAX_SECONDS * 1000,
        theme: opts.theme,
        trimmerColor: opts.accent,
        headerText: opts.headerText,
        saveButtonText: opts.saveText,
        cancelButtonText: opts.cancelText,
        trimmingText: opts.trimmingText,
        durationFormat: 'mm:ss',
        autoplay: true,
        // من غير شريط أدوات التدوير/القلب — قصّ بس، زي واتساب.
        enableEditTools: false,
        // من غير حوارات تأكيد — حفظ/إلغاء مباشر زي واتساب.
        enableSaveDialog: false,
        enableCancelDialog: false,
        closeWhenFinish: true,
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : 'showEditor failed');
    }
  });
}

/** قص مركزي لنسبة أبعاد معينة — بيرمي خطأ لو فشل (مفيش رجوع صامت للأصل). */
async function cropToAspect(
  uri: string,
  width: number,
  height: number,
  target: number,
): Promise<{ uri: string; width: number; height: number }> {
  if (!(width > 0 && height > 0)) throw new Error('bad image size');
  const ratio = width / height;
  if (Math.abs(ratio - target) <= 0.01) return { uri, width, height };
  let cropW = width;
  let cropH = height;
  let ox = 0;
  let oy = 0;
  if (ratio > target) {
    cropW = Math.round(height * target);
    ox = Math.round((width - cropW) / 2);
  } else {
    cropH = Math.round(width / target);
    oy = Math.round((height - cropH) / 2);
  }
  const cropped = await ImageManipulator.manipulate(uri)
    .crop({ originX: ox, originY: oy, width: cropW, height: cropH })
    .renderAsync();
  const saved = await cropped.saveAsync({ format: SaveFormat.JPEG });
  if (!saved.uri) throw new Error('crop failed');
  return { uri: saved.uri, width: cropW, height: cropH };
}

function VideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = false;
  });
  React.useEffect(() => {
    player.play();
    return () => player.pause();
  }, [player]);
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls
    />
  );
}

/** إنشاء قصة جديدة — الوسائط أولًا، والنص اختيار تالت */
export default function StoryNew() {
  const { colors, resolved } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [imageUri, setImageUri] = useState<string | null>(null);
  /** البند 96: الصورة بتتنشر كاملة من غير قصّ (contain) لما
   *  المستخدم يختار كده في سؤال القصّ — العارض بيعرضها كاملة */
  const [imageFull, setImageFull] = useState(false);
  const [videoUri, setVideoUri] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [showTextEditor, setShowTextEditor] = useState(false);
  const [showTextPreview, setShowTextPreview] = useState(false);
  // بند 10: حالة الرفع — 'preparing' (ضغط/تجهيز، غير محدد) أو
  // 'uploading' مع نسبة مئوية محددة.
  const [uploadPhase, setUploadPhase] = useState<'idle' | 'preparing' | 'uploading'>('idle');
  const [uploadPct, setUploadPct] = useState(0);

  if (!me) return <Screen>{null}</Screen>;

  const screenAspect = winW / winH;

  const postText = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const ok = await createTextStory(me.id, text);
    setBusy(false);
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  const handlePickedAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    if (asset.type === 'video') {
      const durationMs = asset.duration ?? 0;
      // بند 50 (تحديث 2026-12-10): الفيديو لحد 30 دقيقة بيتقصّ لـ 60
      // ثانية في المحرر — مش بيترفض. الأطول من 30 دقيقة بس هو اللي
      // مرفوض عند الاختيار.
      if (durationMs > VIDEO_PICK_MAX_SECONDS * 1000) {
        appAlert(t('common.error'), t('stories.videoTooLongToPick'));
        return;
      }
      try {
        const trimmed = await openVideoTrimmer(asset.uri, {
          theme: resolved,
          accent: colors.primary,
          headerText: t('stories.trimTitle'),
          saveText: t('stories.trimSave'),
          cancelText: t('stories.trimCancel'),
          trimmingText: t('stories.trimming'),
        });
        // null = المستخدم لغى القصّ — بيفضل على شاشة الاختيار.
        if (trimmed) setVideoUri(trimmed);
      } catch {
        // المحرر الأصلي فشل — احتياط: قصّ أول 60 ثانية من غير واجهة،
        // ولو الفيديو أصلًا ≤60 ثانية ارفعه زي ما هو.
        // البند 96: الرجوع ده مبيحصلش بصمت — المستخدم بيعرف إن
        // اللي اتنشر أول 60 ثانية مش المقطع اللي اختاره.
        try {
          if (durationMs <= VIDEO_MAX_SECONDS * 1000) {
            setVideoUri(asset.uri);
          } else {
            const { outputPath } = await trim(asset.uri, {
              startTime: 0,
              endTime: VIDEO_MAX_SECONDS * 1000,
            });
            setVideoUri(toFileUri(outputPath));
            appAlert(t('common.error'), t('stories.trimFallbackUsed'));
          }
        } catch {
          appAlert(t('common.error'), t('stories.trimFailed'));
        }
      }
      return;
    }
    // البند 96: الصورة كانت بتتقصّ مركزياً بلا معاينة/اختيار —
    // دلوقتي المستخدم بيختار: قصّ واملا الشاشة، أو انشرها كاملة
    // (العارض بيعرضها كاملة بـ contain).
    const ratio = asset.width / asset.height;
    if (Math.abs(ratio - screenAspect) <= 0.01) {
      setImageFull(false);
      setImageUri(asset.uri);
      return;
    }
    appAlert(t('stories.cropAskTitle'), t('stories.cropAskBody'), [
      {
        text: t('stories.postWhole'),
        onPress: () => {
          setImageFull(true);
          setImageUri(asset.uri);
        },
      },
      {
        text: t('stories.cropFill'),
        onPress: async () => {
          try {
            const cropped = await cropToAspect(asset.uri, asset.width, asset.height, screenAspect);
            setImageFull(false);
            setImageUri(cropped.uri);
          } catch {
            appAlert(t('common.error'), t('stories.cropFailed'));
          }
        },
      },
    ]);
  };

  /** البند 96: رفض الإذن مبيعدّيش بصمت — تنبيه مع زر «افتح
   *  الإعدادات» (نفس الشيء في complete-profile لمنتقي الصورة). */
  const permissionAlert = () => {
    appAlert(t('stories.mediaPermissionTitle'), t('stories.mediaPermissionBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('stories.openSettings'),
        onPress: () => void Linking.openSettings(),
      },
    ]);
  };

  const pickFromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      permissionAlert();
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      // سقف الاختيار 30 دقيقة — القصّ لـ 60 ثانية بيحصل في المحرر.
      videoMaxDuration: VIDEO_PICK_MAX_SECONDS,
      allowsEditing: false,
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    await handlePickedAsset(res.assets[0]);
  };

  const takeWithCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      permissionAlert();
      return;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images', 'videos'],
      // سقف التسجيل 30 دقيقة — القصّ لـ 60 ثانية بيحصل في المحرر.
      videoMaxDuration: VIDEO_PICK_MAX_SECONDS,
      allowsEditing: false,
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    await handlePickedAsset(res.assets[0]);
  };

  const postImage = async () => {
    if (!imageUri) return;
    setBusy(true);
    setUploadPhase('preparing');
    // ضغط قبل الرفع: أطول ضلع 1080 @ 80% — مع الحفاظ على نسبة الأبعاد.
    const uri = await compressImage(imageUri, { maxSide: 1080, quality: 0.8 });
    setUploadPhase('uploading');
    setUploadPct(0);
    const ok = await createImageStory(me.id, uri, caption, (f) =>
      setUploadPct(Math.round(f * 100)),
    );
    setBusy(false);
    setUploadPhase('idle');
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  const postVideo = async () => {
    if (!videoUri) return;
    setBusy(true);
    setUploadPhase('uploading');
    setUploadPct(0);
    const ok = await createVideoStory(me.id, videoUri, caption, (f) =>
      setUploadPct(Math.round(f * 100)),
    );
    setBusy(false);
    setUploadPhase('idle');
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  const cancelMedia = () => {
    setImageUri(null);
    setImageFull(false);
    setVideoUri(null);
    setCaption('');
    setUploadPhase('idle');
  };

  const uploadStatus =
    uploadPhase === 'preparing' ? (
      <View style={styles.progressRow}>
        <ActivityIndicator color={colors.white} size="small" />
        <Text style={styles.progressText}>{t('stories.preparing')}</Text>
      </View>
    ) : uploadPhase === 'uploading' ? (
      <View style={styles.progressRow}>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${uploadPct}%` }]} />
        </View>
        <Text style={styles.progressText}>
          {t('stories.uploading', { pct: uploadPct })}
        </Text>
      </View>
    ) : null;

  // محرر الوسائط — ملء الشاشة: اللي شايفه هو اللي هيتنشر بالظبط.
  if (imageUri || videoUri) {
    const isVideo = !!videoUri;
    return (
      <View style={styles.editorRoot}>
        {isVideo ? (
          <VideoPreview uri={videoUri as string} />
        ) : (
          <Image
            source={{ uri: imageUri as string }}
            style={StyleSheet.absoluteFill}
            resizeMode={imageFull ? 'contain' : 'cover'}
          />
        )}
        <View style={[styles.editorTop, { paddingTop: insets.top + spacing.sm }]}>
          <TouchableOpacity onPress={cancelMedia} hitSlop={10} style={styles.editorClose}>
            <Text style={styles.editorCloseText}>✕</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.editorBottom, { paddingBottom: insets.bottom + spacing.md }]}>
          {uploadStatus}
          <TextInput
            value={caption}
            onChangeText={(v) => setCaption(v.slice(0, 200))}
            placeholder="اكتب تعليقًا على القصة…"
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={styles.editorCaption}
            multiline
            maxLength={200}
            editable={!busy}
          />
          {/* البند 97: عدّاد أحرف التعليق — القصّ عند 200 مبقاش صامت */}
          <Text
            style={[
              styles.charCount,
              caption.length >= 190 && { color: colors.danger },
            ]}>
            {caption.length}/200
          </Text>
          <NeonButton
            title={t('stories.post')}
            onPress={() => void (isVideo ? postVideo() : postImage())}
            loading={busy}
          />
        </View>
      </View>
    );
  }

  // معاينة القصة النصية قبل النشر — نفس شكل العارض (مسطّح)
  if (showTextPreview) {
    return (
      <View style={styles.editorRoot}>
        <View style={[styles.textPreviewBox, { backgroundColor: colors.primaryCalm }]}>
          <Text style={styles.textPreviewText}>{text.trim()}</Text>
        </View>
        <View style={[styles.editorTop, { paddingTop: insets.top + spacing.sm }]}>
          <TouchableOpacity
            onPress={() => setShowTextPreview(false)}
            hitSlop={10}
            style={styles.editorClose}>
            <Text style={styles.editorCloseText}>✕</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.editorBottom, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text style={styles.previewHint}>{t('stories.textPreview')}</Text>
          <NeonButton title={t('stories.post')} onPress={() => void postText()} loading={busy} />
        </View>
      </View>
    );
  }

  // محرر القصة النصية
  if (showTextEditor) {
    return (
      <Screen>
        <View style={styles.header}>
          {/* ع5: زر رجوع موحّد بدل نص «‹» الصغير */}
          <BackButton onPress={() => setShowTextEditor(false)} />
          <Text style={styles.title}>{t('stories.textStory')}</Text>
          <View style={{ width: 22 }} />
        </View>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('stories.newText')}
          placeholderTextColor={colors.faint}
          style={styles.input}
          multiline
          maxLength={200}
        />
        {/* البند 97: عدّاد أحرف النص — القصّ عند 200 مبقاش صامت */}
        <Text
          style={[
            styles.charCountDark,
            text.length >= 190 && { color: colors.danger },
          ]}>
          {text.length}/200
        </Text>
        {/* البند 97: النشر مباشرة من المحرر — المعاينة اختيارية
            (رابط نصي ثانوي)، مش خطوة إجبارية */}
        <NeonButton
          title={t('stories.post')}
          onPress={() => void postText()}
          loading={busy}
          disabled={!text.trim()}
        />
        <TouchableOpacity
          onPress={() => text.trim() && setShowTextPreview(true)}
          disabled={!text.trim()}
          style={styles.backBtn}>
          <Text style={{ color: colors.muted, fontWeight: '700' }}>
            {t('stories.textPreview')}
          </Text>
        </TouchableOpacity>
      </Screen>
    );
  }

  // الاختيار أولًا: وسائط أولًا، والنص تالت اختيار — صفوف بسيطة مش كروت
  const rows: {
    key: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    onPress: () => void;
  }[] = [
    { key: 'camera', icon: 'camera-outline', label: t('stories.camera'), onPress: () => void takeWithCamera() },
    { key: 'gallery', icon: 'images-outline', label: t('stories.gallery'), onPress: () => void pickFromGallery() },
    { key: 'text', icon: 'text-outline', label: t('stories.textStory'), onPress: () => setShowTextEditor(true) },
  ];
  return (
    <Screen>
      <View style={styles.header}>
        {/* ع5: زر رجوع موحّد بدل نص «‹» الصغير */}
        <BackButton />
        <Text style={styles.title}>{t('home.addStory')}</Text>
        <View style={{ width: 22 }} />
      </View>
      <Text style={styles.chooseHint}>{t('stories.chooseMedia')}</Text>
      {rows.map((r) => (
        <TouchableOpacity key={r.key} style={styles.row} onPress={r.onPress}>
          <Ionicons name={r.icon} size={24} color={colors.primaryBright} />
          <Text style={styles.rowLabel}>{r.label}</Text>
          <Ionicons name="chevron-back" size={18} color={colors.muted} />
        </TouchableOpacity>
      ))}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  chooseHint: { color: colors.muted, fontSize: fonts.sizes.md, marginBottom: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  rowLabel: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  /** البند 94 (ع6): مدخل نص الستوري بلا حدود زي NeonInput —
   *  من غير خلفية مملوءة ولا تدوير (الصندوق المملوء اتشال) */
  input: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    paddingVertical: spacing.md,
    minHeight: 110,
    textAlignVertical: 'top',
    textAlign: I18nManager.isRTL ? 'right' : 'left',
    marginBottom: spacing.sm,
  },
  /** البند 97: عدّاد الأحرف (فوق صورة/فيديو) */
  charCount: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: fonts.sizes.sm,
    textAlign: 'left',
  },
  /** البند 97: عدّاد الأحرف (محرر النص) */
  charCountDark: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'left',
    marginBottom: spacing.md,
  },
  backBtn: { alignItems: 'center', paddingVertical: spacing.md },
  editorRoot: { flex: 1, backgroundColor: '#000' },
  editorTop: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
  },
  editorClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorCloseText: { color: colors.white, fontSize: 18, fontWeight: fonts.weights.bold },
  editorBottom: {
    position: 'absolute',
    start: 0,
    end: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  editorCaption: {
    color: colors.white,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 48,
    textAlignVertical: 'top',
    textAlign: I18nManager.isRTL ? 'right' : 'left',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.white } as unknown as object ),
  },
  progressRow: { gap: spacing.xs, alignItems: 'center' },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: colors.white },
  progressText: {
    color: colors.white,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  textPreviewBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  textPreviewText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    lineHeight: 34,
  },
  previewHint: {
    color: colors.white,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
  },
});
