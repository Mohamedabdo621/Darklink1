import React, { useEffect, useRef, useState, useMemo } from 'react';
import { I18nManager, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  AudioModule,
  RecordingPresets,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { Skeleton } from '../components/Skeleton';
import { appAlert } from '../lib/dialog';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, uploadMedia } from '../lib/mediaStorage';
import { useAuth } from '../contexts/AuthContext';
import { createPost, fetchPost, postMediaUrl } from '../services/timeline';
import type { Post } from '../lib/types';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

const MAX_POST_PHOTOS = 10;
const POST_BODY_LIMIT = 5000;

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** رفع صور متعددة لباكت post-media — نفس نمط createPost (ضغط أطول ضلع
 *  1080 @ 80% + مسار uid/timestamp). بيرجع المسارات، أو null لو فشل أي
 *  رفع (وبيمسح اللي اترفع عشان ميبقاش يتيم). */
async function uploadPostImages(uid: string, uris: string[]): Promise<string[] | null> {
  const paths: string[] = [];
  try {
    for (let i = 0; i < uris.length; i++) {
      const uploadUri = await compressImage(uris[i], { maxSide: 1080, quality: 0.8 });
      // بايتات حقيقية من الملف — fetch().blob() بيرجع الملف المحلي
      // كنص (text/plain) فالرفع كان بيحفظ نص بدل صورة JPEG.
      const bytes = await readLocalFileBytes(uploadUri);
      const ext = uploadUri.split('.').pop()?.split('?')[0] ?? 'jpg';
      const rawPath = `${uid}/${Date.now()}_${i}.${ext}`;
      // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
      const stored = await uploadMedia('post-media', rawPath, bytes, 'image/jpeg');
      if (!stored) throw new Error('upload_failed');
      paths.push(stored);
    }
    return paths;
  } catch {
    if (paths.length) {
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
    }
    return null;
  }
}

export default function ComposePost() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const { activeIdentityId } = useAuth();
  // إعادة نشر بتعليق: رقم البوست الأصلي من الـ route (بييجي من زرار
  // إعادة النشر في PostCard). من غيره دي شاشة كتابة بوست عادية.
  const { repostOf, pick } = useLocalSearchParams<{ repostOf?: string; pick?: string }>();
  const repostId =
    typeof repostOf === 'string' && repostOf.length > 0 ? repostOf : undefined;
  const [original, setOriginal] = useState<Post | null>(null);
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [originalImg, setOriginalImg] = useState<string | null>(null);

  useEffect(() => {
    if (!repostId) return;
    let cancelled = false;
    (async () => {
      const found = await fetchPost(repostId);
      if (cancelled) return;
      setOriginal(found);
      setOriginalLoaded(true);
      if (found?.media_path && found.media_type === 'image') {
        setOriginalImg(await postMediaUrl(found.media_path));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [repostId]);
  const [body, setBody] = useState('');
  // صور البوست: لحد 10 صور (صورة واحدة بتفضل على المسار القديم بالظبط،
  // وأكتر من صورة بيترفعوا لـ post-media + صفوف post_media).
  const [imageUris, setImageUris] = useState<string[]>([]);
  // الفويس: مرفق واحد بس في البوست — الصور والفويس بيلغوا بعض.
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'voice' | null>(null);
  const [voiceDuration, setVoiceDuration] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // الاستطلاع: سؤال اختياري + خيارين لحد 4
  const [pollOn, setPollOn] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  // الفويس: تسجيل سريع من نفس الشاشة
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: false,
  });
  const recState = useAudioRecorderState(recorder, 500);
  const [recording, setRecording] = useState(false);

  const clearMedia = () => {
    setImageUris([]);
    setMediaUri(null);
    setMediaType(null);
    setVoiceDuration(null);
  };

  // البند 37: تأكيد قبل التخلص من مسودة — الرجوع بمسودة مكتوبة
  // أو مرفقات بيسأل الأول، والرجوع من غير مسودة بيخرج على طول.
  const hasDraft =
    body.trim().length > 0 || imageUris.length > 0 || mediaUri !== null || pollOn;
  const isAr = i18n.language?.startsWith('ar');
  const onBack = () => {
    if (!hasDraft) {
      router.back();
      return;
    }
    appAlert(
      isAr ? 'تجاهل البوست؟' : 'Discard post?',
      isAr ? 'المسودة والمرفقات هتتمسح' : 'Your draft and attachments will be discarded',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: isAr ? 'تجاهل' : 'Discard',
          style: 'destructive',
          onPress: () => router.back(),
        },
      ],
    );
  };
  // تأكيد قبل حذف مرفق (البند 37): الصوت بالذات مكلف إعادة تسجيله.
  const confirmDiscardMedia = (label: string, onConfirm: () => void) => {
    appAlert(
      isAr ? `حذف ${label}؟` : `Remove ${label}?`,
      undefined,
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: isAr ? 'حذف' : 'Remove', style: 'destructive', onPress: onConfirm },
      ],
    );
  };

  /** اختيار صور (لحد 10 إجمالي) — اختيار متعدد من مكتبة الصور */
  const pickPhotos = async () => {
    if (imageUris.length >= MAX_POST_PHOTOS) {
      appAlert(t('common.error'), `الحد الأقصى ${MAX_POST_PHOTOS} صور في البوست`);
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_POST_PHOTOS - imageUris.length,
      quality: 0.7,
    });
    if (res.canceled) return;
    const uris = res.assets.map((a) => a.uri).filter((u) => u.length > 0);
    if (uris.length) {
      // الصور بتلغي الفويس
      setMediaUri(null);
      setMediaType(null);
      setVoiceDuration(null);
      setImageUris((prev) => [...prev, ...uris].slice(0, MAX_POST_PHOTOS));
    }
  };

  // البند 43: فتح من أيقونة الصورة في الرئيسية — منتقي الصور
  // بيتفتح لوحده أول ما الشاشة تتحمل (بارامتر pick=photo).
  const pickOpenedRef = useRef(false);
  useEffect(() => {
    if (pick === 'photo' && !pickOpenedRef.current) {
      pickOpenedRef.current = true;
      void pickPhotos();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  const startVoice = async () => {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      appAlert(t('common.error'), t('timeline.voicePermission'));
      return;
    }
    try {
      // الفويس بيلغي الصور
      setImageUris([]);
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  const stopVoice = async () => {
    try {
      await recorder.stop();
    } catch {
      // المسجل واقف أصلًا
    }
    const uri = recorder.uri;
    const dur = Math.max(1, Math.round(recState.durationMillis / 1000));
    setRecording(false);
    if (uri) {
      setMediaUri(uri);
      setMediaType('voice');
      setVoiceDuration(dur);
    }
  };

  /** نشر بوست متعدد الصور: رفع الكل الأول، وبعدين إنشاء البوست من غير
   *  media_path، وبعدين صف post_media لكل صورة (position 0..n). لو إنشاء
   *  البوست فشل، الملفات المرفوعة بتتمسح. */
  const submitMulti = async (
    poll: { question: string; options: string[] } | null,
  ): Promise<{ ok: boolean; reason?: string }> => {
    const { data: session } = await supabase.auth.getSession();
    const uid = session.session?.user.id;
    if (!uid) return { ok: false, reason: 'not_authenticated' };
    const paths = await uploadPostImages(activeIdentityId, imageUris);
    if (!paths) return { ok: false, reason: 'upload_failed' };
    const res = await createPost(body.trim(), null, null, null, poll, repostId, activeIdentityId);
    if (!res.ok || !res.id) {
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: res.reason ?? 'error' };
    }
    const { error: mediaErr } = await supabase.from('post_media').insert(
      paths.map((p, i) => ({
        post_id: res.id,
        media_path: p,
        media_type: 'image',
        position: i,
      })),
    );
    if (mediaErr) {
      // البوست اتنشر من غير صور — امسح الملفات وبلّغ المستخدم
      await Promise.all(paths.map((p) => deleteMedia('post-media', p)));
      return { ok: false, reason: 'media_rows_failed' };
    }
    return { ok: true };
  };

  const submit = async () => {
    // البوست الأصلي اتحذف بعد ما اتفتحت الشاشة — النشر ممنوع.
    if (repostId && originalLoaded && !original) {
      appAlert(t('common.error'), t('timeline.postDeleted'));
      return;
    }
    if (body.trim().length < 1) {
      appAlert(t('common.error'), t('timeline.empty'));
      return;
    }
    const options = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0);
    if (pollOn && options.length < 2) {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
      return;
    }
    const poll = pollOn ? { question: pollQuestion.trim(), options } : null;
    setBusy(true);
    const res =
      imageUris.length > 1
        ? await submitMulti(poll)
        : await createPost(
            body.trim(),
            imageUris[0] ?? mediaUri,
            imageUris.length === 1 ? 'image' : mediaType,
            voiceDuration,
            poll,
            repostId,
            activeIdentityId,
          );
    setBusy(false);
    if (res.ok) {
      // البند 36: النشر الناجح بيرجع على طول من غير تنبيه
      router.back();
      return;
    }
    if (res.reason === 'daily_limit') {
      appAlert(t('common.error'), t('timeline.dailyLimit'));
    } else if (res.reason === 'bad_poll') {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
    } else if (res.reason === 'upload_failed') {
      appAlert(t('common.error'), 'تعذّر رفع الملف — اتأكد من النت وحاول تاني');
    } else if (res.reason === 'not_authenticated') {
      appAlert(t('common.error'), 'انتهت جلستك — سجّل دخولك من جديد وحاول تاني');
    } else if (res.reason === 'media_rows_failed') {
      appAlert(t('common.error'), 'تم نشر البوست بس الصور متحفظتش — حاول تاني', [
        { text: t('common.ok'), onPress: () => router.back() },
      ]);
    } else {
      appAlert(t('common.error'), 'حصل خطأ غير متوقع — حاول تاني');
    }
  };

  return (
    <Screen>
      <KeyboardAwareScrollView showsVerticalScrollIndicator={false}>
        <TouchableOpacity
          onPress={onBack}
          style={styles.backBtn}
          hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
          <Text style={styles.backText}>{t('common.back')}</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{repostId ? t('timeline.quoteRepost') : t('timeline.compose')}</Text>
        <View style={styles.flatCard}>
          {repostId ? (
            originalLoaded && original ? (
              <View style={styles.quoteCard}>
                <Text style={styles.quoteName}>{original.shown_name}</Text>
                {original.body ? (
                  <Text style={styles.quoteBody} numberOfLines={4}>{original.body}</Text>
                ) : null}
                {original.repost_body ? (
                  <Text style={styles.quoteBody} numberOfLines={4}>{original.repost_body}</Text>
                ) : null}
                {originalImg ? (
                  <Image source={{ uri: originalImg }} style={styles.quoteImg} />
                ) : null}
                {original.media_type === 'video' ? (
                  <Text style={styles.quoteMeta}>{t('timeline.video')}</Text>
                ) : null}
                {original.media_type === 'voice' ? (
                  <Text style={styles.quoteMeta}>{t('timeline.voice')}</Text>
                ) : null}
              </View>
            ) : originalLoaded ? (
              <View style={styles.quoteCard}>
                <Text style={styles.quoteDeleted}>{t('timeline.postDeleted')}</Text>
              </View>
            ) : (
              // البند 48: هيكل تحميل لحد ما البوست الأصلي يوصل
              <Skeleton width="100%" height={140} borderRadius={radius.lg} />
            )
          ) : null}
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={(v) => setBody(v.slice(0, POST_BODY_LIMIT))}
            placeholder={t('timeline.placeholder')}
            placeholderTextColor={colors.faint}
            multiline
            autoFocus
          />
          <Text style={styles.counter}>{body.length}/{POST_BODY_LIMIT}</Text>

          {imageUris.length === 1 ? (
            <View>
              <Image source={{ uri: imageUris[0] }} style={styles.preview} />
              <TouchableOpacity
                onPress={() =>
                  confirmDiscardMedia(isAr ? 'الصورة' : 'photo', () => setImageUris([]))
                }>
                <Text style={styles.remove}>{t('timeline.removePhoto')}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {imageUris.length > 1 ? (
            <View style={styles.thumbsRow}>
              {imageUris.map((uri, i) => (
                <View key={`${uri}-${i}`} style={styles.thumbWrap}>
                  <Image source={{ uri }} style={styles.thumb} />
                  <TouchableOpacity
                    style={styles.thumbX}
                    onPress={() =>
                      confirmDiscardMedia(isAr ? 'الصورة' : 'photo', () =>
                        setImageUris(imageUris.filter((_, j) => j !== i)),
                      )
                    }>
                    <Ionicons name="close-circle" size={22} color={colors.danger} />
                  </TouchableOpacity>
                  <Text style={styles.thumbCount}>
                    {i + 1}/{imageUris.length}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {mediaUri && mediaType === 'voice' ? (
            <View style={styles.voiceRow}>
              <Ionicons name="mic" size={22} color={colors.primaryBright} />
              <Text style={styles.voiceText}>
                🎙️ {fmt(voiceDuration ?? 0)}
              </Text>
              <TouchableOpacity
                onPress={() =>
                  confirmDiscardMedia(isAr ? 'التسجيل الصوتي' : 'voice recording', clearMedia)
                }>
                <Text style={styles.remove}>{t('timeline.removeVoice')}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.attachRow}>
            <TouchableOpacity style={styles.attachBtn} onPress={() => void pickPhotos()}>
              <Ionicons name="image-outline" size={22} color={colors.primaryBright} />
              <Text style={styles.attachText}>
                {t('timeline.photo')}
                {imageUris.length > 0 ? ` (${imageUris.length}/${MAX_POST_PHOTOS})` : ''}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={() => void (recording ? stopVoice() : startVoice())}>
              <Ionicons
                name={recording ? 'stop-circle' : 'mic-outline'}
                size={22}
                color={recording ? colors.danger : colors.primaryBright}
              />
              <Text style={[styles.attachText, recording && { color: colors.danger }]}>
                {recording ? `${t('timeline.recording')} ${fmt(recState.durationMillis / 1000)}` : t('timeline.voice')}
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.pollToggle}
            onPress={() => setPollOn((v) => !v)}>
            <Ionicons
              name={pollOn ? 'stats-chart' : 'stats-chart-outline'}
              size={22}
              color={colors.primaryBright}
            />
            <Text style={styles.attachText}>{t('timeline.addPoll')}</Text>
          </TouchableOpacity>
          {pollOn ? (
            <View style={styles.pollBox}>
              <TextInput
                style={styles.pollInput}
                value={pollQuestion}
                onChangeText={(v) => setPollQuestion(v.slice(0, 100))}
                placeholder={t('timeline.pollQuestion')}
                placeholderTextColor={colors.faint}
              />
              {pollOptions.map((opt, i) => (
                <View key={i} style={styles.pollOptRow}>
                  <TextInput
                    style={[styles.pollInput, { flex: 1 }]}
                    value={opt}
                    onChangeText={(v) => {
                      const next = [...pollOptions];
                      next[i] = v.slice(0, 50);
                      setPollOptions(next);
                    }}
                    placeholder={`${t('timeline.pollOption')} ${i + 1}`}
                    placeholderTextColor={colors.faint}
                  />
                  {pollOptions.length > 2 ? (
                    <TouchableOpacity
                      onPress={() => setPollOptions(pollOptions.filter((_, j) => j !== i))}>
                      <Ionicons name="close-circle" size={22} color={colors.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
              {pollOptions.length < 4 ? (
                <TouchableOpacity
                  onPress={() => setPollOptions([...pollOptions, ''])}
                  style={styles.addOpt}>
                  <Ionicons name="add-circle-outline" size={20} color={colors.primaryBright} />
                  <Text style={styles.attachText}>{t('timeline.addOption')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
        <View style={{ marginTop: spacing.lg }}>
          <NeonButton
            title={t('timeline.post')}
            onPress={submit}
            loading={busy}
            disabled={body.trim().length < 1}
          />
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  flatCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: spacing.sm,
    marginTop: spacing.sm,
  },
  backText: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  /** حقل الكتابة الرئيسي: من غير أي صندوق أو إطار — النص على الكارت
   *  الزجاجي مباشرة وبس خط المؤشر | زي واتساب. نفس نمط كومبوزر الشات:
   *  outlineWidth: 0 لوحده ما شالوش، فلازم outlineStyle: 'none'
   *  (والـ cast عشان 'none' مش في اتحاد أنواع RN). */
  input: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 120,
    textAlignVertical: 'top',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    // caretColor مش في أنواع RN — بس React Native Web بيمررها لـ CSS،
    // والـ cast ده عشان tsc يعدّيها.
    ...( { caretColor: colors.text } as unknown as object ),
  },
  counter: { color: colors.faint, fontSize: fonts.sizes.xs, textAlign: I18nManager.isRTL ? 'left' : 'right', marginTop: 4 },
  /** بطاقة البوست الأصلي المضمّنة في إعادة النشر بتعليق — للعرض فقط. */
  quoteCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  quoteName: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  quoteBody: { color: colors.muted, fontSize: fonts.sizes.md, lineHeight: 22, marginTop: 4 },
  quoteImg: {
    width: '100%',
    height: 180,
    borderRadius: radius.md,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  quoteMeta: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: spacing.sm },
  quoteDeleted: { color: colors.danger, fontSize: fonts.sizes.md, fontWeight: '700' },
  preview: {
    width: '100%',
    height: 220,
    borderRadius: radius.lg,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceLight,
  },
  thumbsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  thumbWrap: { width: 104, height: 104, position: 'relative' },
  thumb: {
    width: 104,
    height: 104,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceLight,
  },
  thumbX: { position: 'absolute', top: -8, end: -8 },
  thumbCount: {
    position: 'absolute',
    bottom: 4,
    start: 6,
    color: colors.white,
    fontSize: fonts.sizes.xs,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  remove: { color: colors.danger, fontSize: fonts.sizes.sm, marginTop: spacing.sm },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
  },
  voiceText: { color: colors.text, fontWeight: '700', flex: 1 },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, marginTop: spacing.md },
  attachBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  attachText: { color: colors.primaryBright, fontWeight: '700' },
  pollToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  pollBox: { gap: spacing.sm, marginTop: spacing.sm },
  /** حقول الاستطلاع الصغيرة (ع6): شفافة من غير خلفية ولا حدود —
   *  زي NeonInput بالظبط — النص على الكارت مباشرة والمؤشر | بس،
   *  مع إلغاء إطار التركيز المستطيل بتاع المتصفح. */
  pollInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.text } as unknown as object ),
  },
  pollOptRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  addOpt: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
