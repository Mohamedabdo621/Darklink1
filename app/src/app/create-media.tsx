import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import { appAlert } from '../lib/dialog';
import { compressImage } from '../lib/compressImage';
import {
  MAX_SOURCE_SEC,
  clampTrim,
  formatClock,
  maxClipSec,
  minClipSec,
  processVideo,
  type ProcessStage,
  type VideoDestination,
} from '../lib/videoProcess';
import { createPost } from '../services/timeline';
import { logError } from '../services/errorLog';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, uploadMedia } from '../lib/mediaStorage';
import { PreviewVideo, TrimBar } from '../components/VideoTrim';

type Asset = MediaLibrary.Asset;

/**
 * إنشاء ريلز/ستوري زي إنستقرام: معاينة كبيرة فوق + شبكة معرض تحت،
 * الضغطة تكبّر العنصر في المعاينة، و«التالي» للقص بمقبضين رفيعين
 * على حافتي النافذة من بره. حدود Alex: مصدر لحد ٣٠ دقيقة،
 * ريلز ١٥–٣٠ ثانية، ستوري ١٠–٦٠ ثانية.
 */
export default function CreateMedia() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{ destination?: string; audience?: string }>();
  const { profile: me, activeIdentityId } = useAuth();
  const [dest, setDest] = useState<VideoDestination>(
    params.destination === 'story' ? 'story' : 'reel',
  );
  /** جمهور الستوري: الكل أو المقربون بس — بيبدأ بالاختيار اللي جاي
   *  من شاشة الستوري (params.audience) عشان «مقربون» ما تضيعش
   *  عند الانتقال للفيديو وترجع «الكل» */
  const [audience, setAudience] = useState<'all' | 'close_friends'>(
    params.audience === 'close_friends' ? 'close_friends' : 'all',
  );
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState<Asset | null>(null);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [step, setStep] = useState<'gallery' | 'trim'>('gallery');
  const [trimRange, setTrimRange] = useState({ start: 0, end: 0 });
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState<ProcessStage | 'upload' | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const perm = await MediaLibrary.requestPermissionsAsync(false, ['photo', 'video']);
      if (!perm.granted) {
        if (live) setDenied(true);
        return;
      }
      const page = await MediaLibrary.getAssetsAsync({
        first: 120,
        mediaType: ['photo', 'video'],
        sortBy: [['creationTime', false]],
      });
      if (!live) return;
      setAssets(page.assets);
      const firstVideo = page.assets.find((a) => a.mediaType === 'video');
      setSelected(firstVideo ?? page.assets[0] ?? null);
    })().catch(() => {
      if (live) setDenied(true);
    });
    return () => {
      live = false;
    };
  }, []);

  // URI محلي قابل للقراءة/القص (iOS ph:// محتاج localUri)
  useEffect(() => {
    let live = true;
    if (!selected) return;
    MediaLibrary.getAssetInfoAsync(selected)
      .then((info) => {
        if (live) setLocalUri(info.localUri ?? selected.uri);
      })
      .catch(() => {
        if (live) setLocalUri(selected.uri);
      });
    return () => {
      live = false;
    };
  }, [selected]);

  const isVideo = selected?.mediaType === 'video';
  const duration = selected?.duration ?? 0;
  const tooLong = isVideo && duration > MAX_SOURCE_SEC;
  const tooShort = isVideo && duration < minClipSec(dest);
  const canNext = !!selected && !!localUri && !tooLong && !tooShort && !busy;
  // صورة في وجهة ريلز بتتنشر منشوراً عادياً (الريلز فيديو بس) —
  // الزر والتلميح لازم يقولوا كده بصراحة قبل النشر
  const photoAsPost = dest === 'reel' && !!selected && !isVideo;

  const openTrim = useCallback(() => {
    if (!selected || !localUri) return;
    if (!isVideo) {
      setStep('trim');
      return;
    }
    setTrimRange(clampTrim(0, Math.min(duration, maxClipSec(dest)), duration, dest));
    setStep('trim');
    // شريط إطارات القص — ١٠ لقطات موزعة على مدة المصدر
    setThumbs([]);
    const times = Array.from({ length: 10 }, (_, i) =>
      Math.max(0, Math.floor(((duration * 1000) / 10) * i)),
    );
    Promise.all(
      times.map((time) =>
        VideoThumbnails.getThumbnailAsync(localUri, { time, quality: 0.4 })
          .then((r) => r.uri)
          .catch(() => ''),
      ),
    ).then(setThumbs);
  }, [selected, localUri, isVideo, duration, dest]);

  /** إنشاء ستوري صورة/فيديو مع الجمهور المختار عند الإنشاء نفسه */
  const createStory = async (
    localUri: string,
    kind: 'image' | 'video',
    durationSec?: number,
  ): Promise<boolean> => {
    if (!me) return false;
    const bytes = await readLocalFileBytes(localUri);
    const stored = await uploadMedia(
      'stories',
      `${me.id}/${Date.now()}.${kind === 'image' ? 'jpg' : 'mp4'}`,
      bytes,
      kind === 'image' ? 'image/jpeg' : 'video/mp4',
    );
    if (!stored) return false;
    const { error } = await supabase.from('stories').insert({
      user_id: me.id,
      type: kind,
      media_path: stored,
      caption: caption.trim() ? caption.trim() : null,
      ...(kind === 'video' ? { duration_sec: durationSec ?? null } : {}),
      audience,
      shown_name: null,
      author_avatar_url: null,
    });
    if (error) {
      await deleteMedia('stories', stored);
      return false;
    }
    return true;
  };

  const publish = async () => {
    if (!selected || !localUri || !me || busy) return;
    // مرحلة التجهيز (قص/ضغط) منفصلة عن مرحلة الرفع في رسالة الخطأ
    let phase: 'prepare' | 'upload' = isVideo ? 'prepare' : 'upload';
    try {
      if (!isVideo) {
        setBusy('upload');
        if (dest === 'story') {
          const uri = await compressImage(localUri, { maxSide: 1080, quality: 0.8 });
          const ok = await createStory(uri, 'image');
          if (!ok) throw new Error('story_failed');
        } else {
          const res = await createPost(caption.trim(), localUri, 'image', null, null, null, activeIdentityId);
          if (!res.ok) throw new Error('post_failed');
        }
        router.back();
        return;
      }
      const processed = await processVideo(
        localUri,
        trimRange.start,
        trimRange.end,
        selected.width,
        selected.height,
        (s) => setBusy(s === 'done' ? 'upload' : s),
      );
      phase = 'upload';
      setBusy('upload');
      if (dest === 'story') {
        const ok = await createStory(processed.uri, 'video', processed.durationSec);
        if (!ok) throw new Error('story_failed');
      } else {
        const res = await createPost(
          caption.trim(),
          processed.uri,
          'video',
          processed.durationSec,
          null,
          null,
          activeIdentityId,
        );
        if (!res.ok) throw new Error('post_failed');
      }
      router.back();
    } catch (e) {
      setBusy(null);
      void logError(e, `createMedia/${phase}`);
      appAlert(
        t('common.error'),
        t(phase === 'upload' ? 'reels.uploadFailed' : 'reels.failed'),
      );
    }
  };

  const cell = Math.floor((winW - 3) / 4);
  const previewH = Math.round(winW * 1.05);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          hitSlop={10}
          onPress={() => (step === 'trim' ? setStep('gallery') : router.back())}>
          <Ionicons name={step === 'trim' ? 'arrow-forward' : 'close'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('reels.create')}</Text>
        {step === 'gallery' ? (
          <TouchableOpacity hitSlop={10} disabled={!canNext} onPress={openTrim}>
            <Text style={[styles.next, !canNext && styles.nextOff]}>{t('reels.next')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 48 }} />
        )}
      </View>

      {/* اختيار الوجهة */}
      <View style={styles.destRow}>
        {(['reel', 'story'] as VideoDestination[]).map((d) => (
          <TouchableOpacity
            key={d}
            style={[styles.destChip, dest === d && styles.destChipOn]}
            onPress={() => {
              setDest(d);
              if (isVideo && step === 'trim') {
                setTrimRange((r) => clampTrim(r.start, r.end, duration, d));
              }
            }}>
            <Text style={[styles.destText, dest === d && styles.destTextOn]}>
              {t(d === 'reel' ? 'reels.reel' : 'reels.story')}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* جمهور الستوري: الكل / مقربون */}
      {dest === 'story' ? (
        <View style={styles.destRow}>
          {(['all', 'close_friends'] as const).map((a) => (
            <TouchableOpacity
              key={a}
              style={[styles.destChip, audience === a && styles.destChipOn]}
              onPress={() => setAudience(a)}>
              <Text style={[styles.destText, audience === a && styles.destTextOn]}>
                {a === 'all'
                  ? L('privacy.audienceAll', 'الكل', 'Everyone')
                  : L('privacy.audienceClose', 'مقربون', 'Close friends')}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {denied ? (
        <Text style={styles.empty}>{t('reels.galleryPermission')}</Text>
      ) : step === 'gallery' ? (
        <>
          <View style={[styles.preview, { height: previewH }]}>
            {selected && localUri ? (
              isVideo ? (
                <PreviewVideo uri={localUri} style={StyleSheet.absoluteFill} />
              ) : (
                <Image source={{ uri: localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              )
            ) : (
              <ActivityIndicator color={colors.primaryBright} />
            )}
            {isVideo ? (
              <View style={styles.durBadge}>
                <Text style={styles.durText}>{formatClock(duration)}</Text>
              </View>
            ) : null}
          </View>
          {tooLong || tooShort ? (
            <Text style={styles.hint}>{t(tooLong ? 'reels.sourceTooLong' : 'reels.tooShort')}</Text>
          ) : photoAsPost ? (
            <Text style={styles.hint}>{t('reels.photoAsPost')}</Text>
          ) : null}
          <FlatList
            data={assets}
            keyExtractor={(a) => a.id}
            numColumns={4}
            contentContainerStyle={{ paddingBottom: insets.bottom + spacing.md }}
            ListEmptyComponent={<Text style={styles.empty}>{t('reels.emptyGallery')}</Text>}
            renderItem={({ item }) => {
              const on = item.id === selected?.id;
              return (
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setSelected(item)}
                  style={{ width: cell, height: cell, marginEnd: 1, marginBottom: 1 }}>
                  <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                  {item.mediaType === 'video' ? (
                    <View style={styles.cellBadge}>
                      <Ionicons name="play" size={10} color={colors.white} />
                      <Text style={styles.cellDur}>{formatClock(item.duration)}</Text>
                    </View>
                  ) : null}
                  {on ? (
                    <View style={styles.cellOn}>
                      <View style={styles.cellCheck}>
                        <Ionicons name="checkmark" size={14} color={colors.white} />
                      </View>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            }}
          />
        </>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={[styles.preview, { height: previewH }]}>
            {selected && localUri ? (
              isVideo ? (
                <PreviewVideo
                  uri={localUri}
                  start={trimRange.start}
                  end={trimRange.end}
                  style={StyleSheet.absoluteFill}
                />
              ) : (
                <Image source={{ uri: localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              )
            ) : null}
          </View>
          {isVideo ? (
            <TrimBar
              duration={duration}
              range={trimRange}
              thumbs={thumbs}
              onChange={(r) => setTrimRange(clampTrim(r.start, r.end, duration, dest))}
            />
          ) : null}
          <TextInput
            value={caption}
            onChangeText={(v) => setCaption(v.slice(0, 500))}
            placeholder={t('reels.caption')}
            placeholderTextColor={colors.faint}
            style={styles.caption}
            multiline
            maxLength={500}
          />
          <View style={{ padding: spacing.md, paddingBottom: insets.bottom + spacing.md }}>
            {photoAsPost ? <Text style={styles.hint}>{t('reels.photoAsPost')}</Text> : null}
            <TouchableOpacity
              style={[styles.publish, !!busy && styles.publishOff]}
              disabled={!!busy}
              onPress={() => void publish()}>
              {busy ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.publishText}>
                  {t(
                    photoAsPost
                      ? 'reels.publishPost'
                      : dest === 'reel'
                        ? 'reels.publishReel'
                        : 'reels.publishStory',
                  )}
                </Text>
              )}
            </TouchableOpacity>
            {busy ? (
              <Text style={styles.stage}>
                {t(
                  busy === 'trim' || busy === 'copy'
                    ? 'reels.trimming'
                    : busy === 'compress'
                      ? 'reels.compressing'
                      : 'reels.uploading',
                )}
              </Text>
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
    next: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontWeight: '700', minWidth: 48, textAlign: 'center' },
    nextOff: { color: colors.faint },
    destRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    destChip: {
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: colors.surface,
    },
    destChipOn: { backgroundColor: colors.primary },
    destText: { color: colors.muted, fontWeight: '700' },
    destTextOn: { color: colors.white },
    preview: { width: '100%', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
    durBadge: {
      position: 'absolute',
      bottom: 10,
      end: 10,
      backgroundColor: 'rgba(0,0,0,0.55)',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    durText: { color: colors.white, fontSize: 12, fontWeight: '700' },
    hint: { color: colors.danger, textAlign: 'center', paddingVertical: spacing.sm, fontWeight: '600' },
    empty: { color: colors.muted, textAlign: 'center', padding: spacing.xl },
    cellBadge: {
      position: 'absolute',
      bottom: 4,
      end: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      backgroundColor: 'rgba(0,0,0,0.55)',
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    cellDur: { color: colors.white, fontSize: 10, fontWeight: '700' },
    cellOn: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      borderWidth: 2,
      borderColor: colors.white,
      backgroundColor: 'rgba(0,0,0,0.25)',
    },
    cellCheck: {
      position: 'absolute',
      top: 4,
      end: 4,
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    trimMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.sm,
    },
    trimDur: {
      color: colors.white,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 5,
      fontWeight: '700',
      overflow: 'hidden',
    },
    trimRange: { color: colors.muted, fontWeight: '600' },
    trimBar: { height: 56, marginHorizontal: 16 },
    filmstrip: { flexDirection: 'row', height: 56, borderRadius: 8, overflow: 'hidden' },
    filmCell: { flex: 1, height: 56 },
    trimShade: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.62)',
    },
    trimWindow: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      borderTopWidth: 3,
      borderBottomWidth: 3,
      borderColor: colors.accent,
    },
    trimHandle: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: 16,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    trimGrip: { width: 3, height: 22, borderRadius: 2, backgroundColor: colors.white },
    caption: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      minHeight: 52,
      textAlignVertical: 'top',
      outlineWidth: 0,
      outlineStyle: 'none' as 'solid',
    },
    publish: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 14,
      alignItems: 'center',
    },
    publishOff: { opacity: 0.6 },
    publishText: { color: colors.white, fontWeight: '700', fontSize: fonts.sizes.md },
    stage: { color: colors.muted, textAlign: 'center', marginTop: spacing.sm },
  });
