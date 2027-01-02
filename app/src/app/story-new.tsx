import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import { clearDraft, loadDraft, saveDraft } from '../lib/chat/drafts';
import { PhotoPermissionNotice } from '../components/PhotoPermissionNotice';
import { LazyImageEditor as ImageEditor } from '../components/image-editor/LazyImageEditor';
import {
  type EditedImage,
  type ImageEditorSource,
} from '../components/image-editor/types';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { compressImage } from '../lib/media/compressImage';
import { IMAGE_SIZES } from '../lib/media/imageSizes';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/media/localFile';
import { deleteMedia, uploadMediaWithProgress } from '../lib/media/mediaStorage';
import { fonts, spacing } from '../theme';
import { LinearGradient } from 'expo-linear-gradient';
import {
  DEFAULT_STORY_BACKGROUND_ID,
  STORY_BG_CAPTION_PREFIX,
  STORY_SHARE_BACKGROUNDS,
  loadStoryBackground,
  saveStoryBackground,
  storyShareBackground,
} from '../services/stories';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

/** قص المنطقة الظاهرة بس لما المستخدم كبّر/حرّك الصورة بنفسه.
 *  لو الصورة كلها ظاهرة بترجع الأصل كامل من غير أي قص. */
async function cropVisibleRect(
  uri: string,
  imgW: number,
  imgH: number,
  winW: number,
  winH: number,
  scale: number,
  tx: number,
  ty: number,
): Promise<string> {
  const fit = Math.min(winW / imgW, winH / imgH);
  const eff = fit * scale;
  const visW = winW / eff;
  const visH = winH / eff;
  if (visW >= imgW - 1 && visH >= imgH - 1) return uri;
  const cropW = Math.min(imgW, Math.round(visW));
  const cropH = Math.min(imgH, Math.round(visH));
  const ox = Math.max(0, Math.min(imgW - cropW, Math.round(imgW / 2 - visW / 2 - tx / eff)));
  const oy = Math.max(0, Math.min(imgH - cropH, Math.round(imgH / 2 - visH / 2 - ty / eff)));
  const cropped = await ImageManipulator.manipulate(uri)
    .crop({ originX: ox, originY: oy, width: cropW, height: cropH })
    .renderAsync();
  const saved = await cropped.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
  if (!saved.uri) throw new Error('crop failed');
  return saved.uri;
}

/** إنشاء قصة جديدة (نصية أو صورة) — تختفي بعد ٢٤ ساعة */
export default function StoryNew() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { profile: me } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  // إلغاء نشر الستوري أثناء الرفع: يوقف الرفع فعلًا وما يطردش
  // الشاشة الحالية بتنبيه/رجوع متأخر (نفس إصلاح نشر المنشور).
  const publishControlRef = useRef<{
    cancelled: boolean;
    controller: AbortController;
    abortUpload: (() => void) | null;
  } | null>(null);
  useEffect(
    () => () => {
      const c = publishControlRef.current;
      if (c) {
        c.cancelled = true;
        c.abortUpload?.();
        c.controller.abort();
      }
    },
    [],
  );
  const onCancel = () => {
    const c = publishControlRef.current;
    if (busy && c) {
      c.cancelled = true;
      c.abortUpload?.();
      c.controller.abort();
    }
    router.back();
  };
  /** جمهور الستوري: الكل أو المقربون بس */
  const [audience, setAudience] = useState<'all' | 'close_friends'>('all');
  // خلفية الستوري النصية: الافتراضي رمادي وبيفتكر آخر اختيار
  const [bgId, setBgId] = useState(DEFAULT_STORY_BACKGROUND_ID);
  const bg = storyShareBackground(bgId);
  // قصة صورة: الصورة المختارة + التعليق (caption) قبل النشر
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  // الصورة المختارة بتعدي على المحرر الأول؛ الإلغاء ما يدخلهاش الستوري.
  const [editorSource, setEditorSource] = useState<ImageEditorSource | null>(null);
  // تحويل الصورة في المحرر: تكبير وتحريك بالإصبعين، الافتراضي كاملة
  const imgScale = useSharedValue(1);
  const imgTx = useSharedValue(0);
  const imgTy = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      imgScale.value = Math.max(1, Math.min(4, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = imgScale.value;
      if (imgScale.value <= 1.01) {
        imgScale.set(1);
        savedScale.set(1);
        imgTx.set(0);
        imgTy.set(0);
        savedTx.set(0);
        savedTy.set(0);
      }
    });
  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (imgScale.value <= 1.01) return;
      imgTx.value = savedTx.value + e.translationX;
      imgTy.value = savedTy.value + e.translationY;
    })
    .onEnd(() => {
      savedTx.value = imgTx.value;
      savedTy.value = imgTy.value;
    });
  const imgGesture = Gesture.Simultaneous(pinch, pan);
  const imgAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: imgTx.value },
      { translateY: imgTy.value },
      { scale: imgScale.value },
    ],
  }));
  const [caption, setCaption] = useState('');
  const [photoPermDenied, setPhotoPermDenied] = useState(false);
  // مسودتا نص القصة وتعليق صورتها (نفس نمط مسودات الشات في
  // lib/drafts): محفوظتان محليًا ومعزولتان بالحساب، كل واحدة في
  // خانة لوحدها، وبيرجعوا لما تفتح الشاشة تاني، وكل واحدة بتتمسح
  // بعد نشر قصتها. الصورة نفسها مش جزء من المسودة.
  const accountId = me?.id ?? '';
  const textRef = useRef('');
  const captionRef = useRef('');
  const draftTimersRef = useRef<Record<string, ReturnType<typeof setTimeout> | null>>({});
  const pendingDraftsRef = useRef<Record<string, { accountId: string; text: string }>>({});
  const draftLoadedForRef = useRef<string | null>(null);
  const publishedRef = useRef<Record<string, boolean>>({});

  // استرجاع المسودتين عند فتح الشاشة (أو تبديل الحساب): نص حساب
  // سابق ما يفضلش ظاهر، والاسترجاع ما يكتبش فوق كتابة بدأت.
  useEffect(() => {
    if (!accountId) return;
    if (draftLoadedForRef.current === accountId) return;
    const switching = draftLoadedForRef.current !== null;
    draftLoadedForRef.current = accountId;
    if (switching) {
      textRef.current = '';
      captionRef.current = '';
      setText('');
      setCaption('');
    }
    void loadDraft(accountId, 'story-text')
      .then((d) => {
        if (draftLoadedForRef.current === accountId && textRef.current === '' && d) {
          const v = d.slice(0, 200);
          textRef.current = v;
          setText(v);
        }
      })
      .catch(() => {});
    void loadDraft(accountId, 'story-caption')
      .then((d) => {
        if (draftLoadedForRef.current === accountId && captionRef.current === '' && d) {
          const v = d.slice(0, 200);
          captionRef.current = v;
          setCaption(v);
        }
      })
      .catch(() => {});
  }, [accountId]);

  // خروج من الشاشة: احفظ أي مسودة مؤجلة فورًا (إلا اللي اتنشرت).
  useEffect(
    () => () => {
      for (const slot of Object.keys(draftTimersRef.current)) {
        const timer = draftTimersRef.current[slot];
        if (timer) clearTimeout(timer);
      }
      draftTimersRef.current = {};
      const pending = pendingDraftsRef.current;
      pendingDraftsRef.current = {};
      for (const [slot, entry] of Object.entries(pending)) {
        if (!publishedRef.current[slot]) {
          void saveDraft(entry.accountId, slot, entry.text);
        }
      }
    },
    [],
  );

  /** حفظ مسودة مؤجل 500ms زي الشات — الحساب والخانة والنص ملتقطين
   *  وقت الكتابة، فتبديل حساب ما يخلطش المسودات. */
  const scheduleDraftSave = (slot: string, value: string) => {
    publishedRef.current[slot] = false;
    if (!accountId) return;
    const pending = { accountId, text: value };
    pendingDraftsRef.current[slot] = pending;
    const timer = draftTimersRef.current[slot];
    if (timer) clearTimeout(timer);
    draftTimersRef.current[slot] = setTimeout(() => {
      draftTimersRef.current[slot] = null;
      if (pendingDraftsRef.current[slot] === pending) {
        delete pendingDraftsRef.current[slot];
      }
      void saveDraft(pending.accountId, slot, pending.text);
    }, 500);
  };

  /** القصة اتنشرت: مسودتها تتمسح وما ترجعش بحفظ مؤجل أو عند الخروج. */
  const clearPublishedDraft = (slot: string) => {
    publishedRef.current[slot] = true;
    const timer = draftTimersRef.current[slot];
    if (timer) {
      clearTimeout(timer);
      draftTimersRef.current[slot] = null;
    }
    delete pendingDraftsRef.current[slot];
    if (accountId) void clearDraft(accountId, slot);
  };

  // جمهور الستوري بيفتكر آخر اختيار لكل حساب (نفس خانات المسودات
  // المعزولة بالحساب): اختيار «مقربون» مرة يفضل هو الافتراضي
  // لحد ما يغيّره بنفسه. لمسة قبل ما الاسترجاع يخلص ما تتغطاش.
  const audienceLoadedForRef = useRef<string | null>(null);
  const audienceTouchedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!accountId) return;
    if (audienceLoadedForRef.current === accountId) return;
    const switching = audienceLoadedForRef.current !== null;
    audienceLoadedForRef.current = accountId;
    if (switching) setAudience('all');
    void loadDraft(accountId, 'story-audience')
      .then((d) => {
        if (audienceLoadedForRef.current !== accountId) return;
        if (audienceTouchedForRef.current === accountId) return;
        if (d === 'all' || d === 'close_friends') setAudience(d);
      })
      .catch(() => {});
  }, [accountId]);

  const bgTouchedForRef = useRef<string | null>(null);
  // حساب جديد: الافتراضي رمادي لحد ما اختياره هو يحمّل،
  // وخلفية حساب سابق ما تتسربش.
  const [bgAccountId, setBgAccountId] = useState(accountId);
  if (accountId !== bgAccountId) {
    setBgAccountId(accountId);
    setBgId(DEFAULT_STORY_BACKGROUND_ID);
  }
  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    // لمسة اختيار قبل ما التحميل يخلص ما تتغطاش بالمحفوظ
    void loadStoryBackground(accountId).then((id) => {
      if (alive && bgTouchedForRef.current !== accountId) setBgId(id);
    });
    return () => { alive = false; };
  }, [accountId]);

  const onChangeBackground = (id: string) => {
    bgTouchedForRef.current = accountId || null;
    setBgId(id);
    saveStoryBackground(accountId, id);
  };

  const onChangeAudience = (a: 'all' | 'close_friends') => {
    setAudience(a);
    audienceTouchedForRef.current = accountId || null;
    if (accountId) void saveDraft(accountId, 'story-audience', a);
  };

  const onChangeStoryText = (v: string) => {
    const value = v.slice(0, 200);
    setText(value);
    textRef.current = value;
    scheduleDraftSave('story-text', value);
  };

  const onChangeCaption = (v: string) => {
    const value = v.slice(0, 200);
    setCaption(value);
    captionRef.current = value;
    scheduleDraftSave('story-caption', value);
  };

  if (!me) return <Screen>{null}</Screen>;


  const postText = async () => {
    if (!text.trim()) {
      appAlert(t('common.error'), t('timeline.empty'));
      return;
    }
    if (busy) return;
    const control = { cancelled: false, controller: new AbortController(), abortUpload: null as (() => void) | null };
    publishControlRef.current = control;
    setBusy(true);
    const { data, error } = await supabase
      .from('stories')
      .insert({
        user_id: me.id,
        type: 'text',
        body: text.trim(),
        caption: `${STORY_BG_CAPTION_PREFIX}${bg.id}`,
        audience,
        shown_name: null,
        author_avatar_url: null,
      })
      .select('id')
      .abortSignal(control.controller.signal);
    if (publishControlRef.current === control) {
      publishControlRef.current = null;
      setBusy(false);
    }
    if (control.cancelled) {
      if (!error && data?.[0]?.id) {
        await supabase.from('stories').delete().eq('id', data[0].id);
      }
      return;
    }
    if (!error) {
      clearPublishedDraft('story-text');
      router.back();
    } else appAlert(t('common.error'), t('misc.storyPublishFailed'));
  };

  const pickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      // شرح هادي جوّه الشاشة + زر إعدادات الهاتف، مش رجوع صامت
      setPhotoPermDenied(true);
      return;
    }
    setPhotoPermDenied(false);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      // بلا قص إجباري: الصورة بتتاخد كاملة، والمحرر عندنا بيظبطها
      quality: 1,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    if (asset.width <= 0 || asset.height <= 0) return;
    setEditorSource({ uri: asset.uri, width: asset.width, height: asset.height });
  };

  const onEditorConfirm = (images: EditedImage[]) => {
    const image = images[0];
    setEditorSource(null);
    if (!image) return;
    imgScale.set(1);
    savedScale.set(1);
    imgTx.set(0);
    imgTy.set(0);
    savedTx.set(0);
    savedTy.set(0);
    setImageSize({ width: image.width, height: image.height });
    setImageUri(image.uri);
  };

  const postImage = async () => {
    if (!imageUri || busy) return;
    const control = { cancelled: false, controller: new AbortController(), abortUpload: null as (() => void) | null };
    publishControlRef.current = control;
    setBusy(true);
    setUploadPct(5);
    try {
    // لو كبّر/حرّك: نقص المنطقة الظاهرة بس؛ غير كده الأصل كامل.
    const framed = imageSize
      ? await cropVisibleRect(
          imageUri,
          imageSize.width,
          imageSize.height,
          winW,
          winH,
          imgScale.value,
          imgTx.value,
          imgTy.value,
        )
      : imageUri;
    // ضغط قبل الرفع: أطول ضلع 2048 @ 92% — مع الحفاظ على نسبة الأبعاد.
    const uri = await compressImage(framed, IMAGE_SIZES.story);
    if (control.cancelled) return;
    const bytes = await readLocalFileBytes(uri);
    setUploadPct(15);
    const stored = await uploadMediaWithProgress('stories', `${me.id}/${Date.now()}.${imageExtensionFromUri(uri)}`, bytes, imageContentTypeFromUri(uri), {
      onProgress: (r) => setUploadPct(15 + Math.round(r * 80)),
      registerAbort: (abort) => {
        control.abortUpload = abort;
      },
    });
    if (control.cancelled) {
      if (stored) await deleteMedia('stories', stored);
      return;
    }
    let ok = false;
    if (stored) {
      const { data, error } = await supabase
        .from('stories')
        .insert({
          user_id: me.id,
          type: 'image',
          media_path: stored,
          caption: caption.trim() ? caption.trim() : null,
          audience,
          shown_name: null,
          author_avatar_url: null,
        })
        .select('id')
        .abortSignal(control.controller.signal);
      setUploadPct(98);
      ok = !error;
      if (control.cancelled) {
        if (ok && data?.[0]?.id) {
          await supabase.from('stories').delete().eq('id', data[0].id);
        }
        await deleteMedia('stories', stored);
        return;
      }
      if (!ok) await deleteMedia('stories', stored);
    }
    if (ok) {
      clearPublishedDraft('story-caption');
      router.back();
    } else appAlert(t('common.error'), t('misc.storyPublishFailed'));
    } catch {
      if (!control.cancelled) appAlert(t('common.error'), t('misc.storyPublishFailed'));
    } finally {
      // عملية ملغاة خلصت بعد ما بدأت عملية جديدة (X ثم صورة
      // تانية بسرعة): ما تطفّيش busy/النسبة بتاعة الجديدة
      if (publishControlRef.current === control) {
        publishControlRef.current = null;
        setUploadPct(null);
        setBusy(false);
      }
    }
  };

  const cancelImage = () => {
    // X أثناء الرفع بيلغي النشر فعلًا (مش بس يقفل المحرر والقصة
    // تتنشر وراه): نفس إلغاء onCancel — الرفع بيقف، ولو الصورة
    // أو الصف وصلوا قبل الإلغاء بيتمسحوا في postImage.
    const c = publishControlRef.current;
    if (busy && c) {
      c.cancelled = true;
      c.abortUpload?.();
      c.controller.abort();
    }
    setImageUri(null);
    setImageSize(null);
    // التعليق مسودة محفوظة — إلغاء الصورة ما يمسحهوش، بيتمسح
    // بعد النشر بس
  };

  /** اختيار جمهور الستوري: الكل / مقربون — شرائح نصية، النشطة بنفسجية */
  const audienceRow = (onImage: boolean) => (
    <View style={styles.audienceRow}>
      {(['all', 'close_friends'] as const).map((a) => (
        <TouchableOpacity
          key={a}
          hitSlop={6}
          onPress={() => onChangeAudience(a)}
          style={[
            styles.audienceChip,
            onImage && styles.audienceChipOnImage,
            audience === a && styles.audienceChipOn,
          ]}>
          <Ionicons
            name={a === 'all' ? 'globe-outline' : 'people-outline'}
            size={15}
            color={audience === a ? colors.white : onImage ? colors.white : colors.muted}
          />
          <Text
            style={[
              styles.audienceText,
              onImage && { color: colors.white },
              audience === a && { color: colors.white },
            ]}>
            {a === 'all'
              ? L('privacy.audienceAll', 'الكل', 'Everyone')
              : L('privacy.audienceClose', 'مقربون', 'Close friends')}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  if (editorSource) {
    return (
      <ImageEditor
        sources={[editorSource]}
        defaultRatio="9:16"
        onCancel={() => setEditorSource(null)}
        onConfirm={onEditorConfirm}
      />
    );
  }

  // محرر صورة الستوري — ملء الشاشة زي إنستجرام: الصورة النهائية
  // (مقصوصة على مقاس الشاشة) بتملا الشاشة، والتعليق وزرار النشر
  // فوقها — اللي شايفه هنا هو اللي هيتنشر بالظبط.
  if (imageUri) {
    return (
      <View style={styles.editorRoot}>
        {/* خلفية مموهة تملا الشاشة والصورة كاملة فوقها — بلا قص وبلا فراغ.
            كبّر وحرّك بإصبعين لو عايز تقرّب جزء معين. */}
        <Image
          source={{ uri: imageUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          blurRadius={40}
        />
        <View style={styles.editorDim} />
        <GestureDetector gesture={imgGesture}>
          <Animated.Image
            source={{ uri: imageUri }}
            style={[StyleSheet.absoluteFill, imgAnimStyle]}
            resizeMode="contain"
          />
        </GestureDetector>
        <View style={[styles.editorTop, { paddingTop: insets.top + spacing.sm }]}>
          <TouchableOpacity onPress={cancelImage} hitSlop={10} style={styles.editorClose} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <Ionicons name="close" size={20} color={colors.white} />
          </TouchableOpacity>
        </View>
        <KeyboardAvoidingView automaticOffset behavior="padding" style={styles.editorBottomWrap}>
        <View style={[styles.editorBottom, { paddingBottom: insets.bottom + spacing.md }]}>
          {/* تعليق قصة الصورة: من غير أي صندوق أو إطار — بس خط المؤشر | زي واتساب */}
          <TextInput
            value={caption}
            onChangeText={onChangeCaption}
            placeholder={t('misc.storyCaptionPlaceholder')}
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={styles.editorCaption}
            multiline
            maxLength={200}
          />
          {audienceRow(true)}
          <NeonButton title={busy && uploadPct !== null ? `${uploadPct}%` : t('stories.post')} onPress={postImage} loading={busy && uploadPct === null} />
        </View>
        </KeyboardAvoidingView>
      </View>
    );
  }

  return (
    <Screen>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onCancel} hitSlop={10}>
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('home.addStory')}</Text>
        <View style={{ width: 22 }} />
      </View>

      {/* نص القصة في الوسط بلا إطار */}
      <LinearGradient colors={[bg.from, bg.to]} style={styles.textStage}>
        <TextInput
          value={text}
          onChangeText={onChangeStoryText}
          placeholder={t('stories.newText')}
          placeholderTextColor={bg.muted}
          cursorColor={bg.accent}
          selectionColor={bg.accent}
          style={[styles.input, { color: bg.text }]}
          multiline
          maxLength={200}
        />
      </LinearGradient>

      <View style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
        {/* صف واحد بيتمرر أفقيًا: التسع خلفيات ما ياخدوش صفين
            من ارتفاع الشاشة والكيبورد مفتوح */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.swatchRow}>
          {STORY_SHARE_BACKGROUNDS.map((b) => (
            <TouchableOpacity
              key={b.id}
              activeOpacity={0.8}
              onPress={() => onChangeBackground(b.id)}
              accessibilityLabel={t(`timeline.storyBg${b.id[0].toUpperCase()}${b.id.slice(1)}`)}
              accessibilityState={{ selected: bgId === b.id }}
              style={[styles.swatch, bgId === b.id && styles.swatchOn]}>
              <LinearGradient colors={[b.from, b.to]} style={styles.swatchFill} />
            </TouchableOpacity>
          ))}
        </ScrollView>
        {photoPermDenied ? (
          <PhotoPermissionNotice onDismiss={() => setPhotoPermDenied(false)} />
        ) : null}
        {audienceRow(false)}
        <NeonButton title={t('stories.post')} onPress={postText} loading={busy} />
        <NeonButton
          title={t('stories.imageStory')}
          icon="image-outline"
          onPress={pickImage}
          loading={busy}
          variant="ghost"
        />
      </View>
      </KeyboardAvoidingView>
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
  audienceRow: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'center' },
  audienceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    // هدف لمس ≥44 ارتفاعًا فعليًا، مش 35 + hitSlop
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  audienceChipOnImage: { backgroundColor: 'rgba(0,0,0,0.45)' },
  audienceChipOn: { backgroundColor: colors.primary },
  audienceText: { color: colors.muted, fontWeight: '700', fontSize: fonts.sizes.sm + 1 },
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  editorBottomWrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  textStage: {
    flex: 1, justifyContent: 'center', paddingHorizontal: spacing.md,
    borderRadius: 28, marginBottom: spacing.md, overflow: 'hidden',
  },
  swatchRow: {
    flexDirection: 'row', justifyContent: 'center', gap: 8,
    paddingHorizontal: spacing.xs, flexGrow: 1,
  },
  swatch: {
    width: 44, height: 44, borderRadius: 22, padding: 3,
    borderWidth: 2.5, borderColor: 'transparent',
  },
  swatchOn: { borderColor: colors.primary },
  swatchFill: { flex: 1, borderRadius: 19 },
  input: {
    backgroundColor: 'transparent',
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    lineHeight: 34,
    minHeight: 140,
    textAlignVertical: 'center',
    textAlign: 'center',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...({ caretColor: colors.text } as unknown as object),
  },
  /** محرر صورة الستوري — ملء الشاشة */
  editorRoot: { flex: 1, backgroundColor: '#000' },
  editorDim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
  editorTop: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
  },
  editorClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorBottom: {
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  /** تعليق قصة الصورة فوق الصورة: من غير أي صندوق أو إطار — النص
   *  على الصورة مباشرة وبس خط المؤشر | زي واتساب (نفس نمط كومبوزر البوست). */
  editorCaption: {
    color: colors.white,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 48,
    textAlignVertical: 'top',
    textAlign: isAppRTL() ? 'right' : 'left',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.white } as unknown as object ),
  },
});
