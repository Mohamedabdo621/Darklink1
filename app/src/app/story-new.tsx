import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Image, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { compressImage } from '../lib/compressImage';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, uploadMediaWithProgress } from '../lib/mediaStorage';
import { fonts, spacing } from '../theme';
import { VIDEO_ENABLED } from '../lib/featureFlags';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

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
  // قصة صورة: الصورة المختارة + التعليق (caption) قبل النشر
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [caption, setCaption] = useState('');

  if (!me) return <Screen>{null}</Screen>;

  /** نسبة أبعاد الشاشة — الصورة بتتقص عليها قبل الرفع عشان تملا
   *  شاشة العارض من الحافة للحافة من غير أي جزء يعدي برّه الشاشة. */
  const screenAspect = winW / winH;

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
        audience,
        shown_name: null,
        author_avatar_url: null,
      })
      .select('id')
      .abortSignal(control.controller.signal);
    if (publishControlRef.current === control) publishControlRef.current = null;
    setBusy(false);
    if (control.cancelled) {
      if (!error && data?.[0]?.id) {
        await supabase.from('stories').delete().eq('id', data[0].id);
      }
      return;
    }
    if (!error) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  const pickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      // إطار القص بنفس نسبة الشاشة — اللي بيتقص هنا هو اللي هيتنشر.
      allowsEditing: true,
      aspect: [9, 16],
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    // قص فوري على مقاس الشاشة — المعاينة بتعرض الصورة النهائية بالظبط
    // زي ما هتتنشر؛ لو القص فشل بنوقف هنا (مفيش رفع للأصل من غير قص).
    try {
      const cropped = await cropToAspect(asset.uri, asset.width, asset.height, screenAspect);
      setImageUri(cropped.uri);
    } catch {
      appAlert(t('common.error'), t('misc.storyCropFailed'));
    }
  };

  const postImage = async () => {
    if (!imageUri || busy) return;
    const control = { cancelled: false, controller: new AbortController(), abortUpload: null as (() => void) | null };
    publishControlRef.current = control;
    setBusy(true);
    try {
    // ضغط قبل الرفع: أطول ضلع 1080 @ 80% — مع الحفاظ على نسبة الأبعاد.
    const uri = await compressImage(imageUri, { maxSide: 1080, quality: 0.8 });
    if (control.cancelled) return;
    const bytes = await readLocalFileBytes(uri);
    const stored = await uploadMediaWithProgress('stories', `${me.id}/${Date.now()}.jpg`, bytes, 'image/jpeg', {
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
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
    } catch {
      if (!control.cancelled) appAlert(t('common.error'), t('common.error'));
    } finally {
      if (publishControlRef.current === control) publishControlRef.current = null;
      setBusy(false);
    }
  };

  const cancelImage = () => {
    setImageUri(null);
    setCaption('');
  };

  /** اختيار جمهور الستوري: الكل / مقربون — شرائح نصية، النشطة بنفسجية */
  const audienceRow = (onImage: boolean) => (
    <View style={styles.audienceRow}>
      {(['all', 'close_friends'] as const).map((a) => (
        <TouchableOpacity
          key={a}
          hitSlop={6}
          onPress={() => setAudience(a)}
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

  // محرر صورة الستوري — ملء الشاشة زي إنستجرام: الصورة النهائية
  // (مقصوصة على مقاس الشاشة) بتملا الشاشة، والتعليق وزرار النشر
  // فوقها — اللي شايفه هنا هو اللي هيتنشر بالظبط.
  if (imageUri) {
    return (
      <View style={styles.editorRoot}>
        <Image source={{ uri: imageUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <View style={[styles.editorTop, { paddingTop: insets.top + spacing.sm }]}>
          <TouchableOpacity onPress={cancelImage} hitSlop={10} style={styles.editorClose}>
            <Ionicons name="close" size={20} color={colors.white} />
          </TouchableOpacity>
        </View>
        <KeyboardAvoidingView automaticOffset behavior="padding" style={styles.editorBottomWrap}>
        <View style={[styles.editorBottom, { paddingBottom: insets.bottom + spacing.md }]}>
          {/* تعليق قصة الصورة: من غير أي صندوق أو إطار — بس خط المؤشر | زي واتساب */}
          <TextInput
            value={caption}
            onChangeText={(v) => setCaption(v.slice(0, 200))}
            placeholder={t('misc.storyCaptionPlaceholder')}
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={styles.editorCaption}
            multiline
            maxLength={200}
          />
          {audienceRow(true)}
          <NeonButton title={t('stories.post')} onPress={postImage} loading={busy} />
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
      <View style={styles.textStage}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('stories.newText')}
          placeholderTextColor={colors.faint}
          style={styles.input}
          multiline
          maxLength={200}
        />
      </View>

      <View style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
        {audienceRow(false)}
        <NeonButton title={t('stories.post')} onPress={postText} loading={busy} />
        {VIDEO_ENABLED ? (
        <NeonButton
          title={t('reels.videoStory')}
          icon="videocam-outline"
          onPress={() =>
            router.push({
              pathname: '/create-media',
              // الجمهور المختار هنا (الكل/مقربون) بيتنقل معانا لشاشة
              // الفيديو — من غيره كانت بترجع «الكل» دايمًا
              params: { destination: 'story', audience },
            })
          }
          loading={busy}
          variant="ghost"
        />
        ) : null}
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
    gap: 6,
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
  textStage: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.md },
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
