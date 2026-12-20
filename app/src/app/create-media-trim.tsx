import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import { appAlert } from '../lib/dialog';
import { compressImage } from '../lib/compressImage';
import {
  clampTrim,
  maxClipSec,
  processVideo,
  recordLastVideoError,
  type ProcessStage,
  type VideoDestination,
} from '../lib/videoProcess';
import { createPost } from '../services/timeline';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, uploadMediaWithProgress } from '../lib/mediaStorage';
import { PreviewVideo, TrimBar } from '../components/VideoTrim';
import { VIDEO_ENABLED } from '../lib/featureFlags';
import { VideoPlaceholder } from '../components/VideoPlaceholder';

/**
 * نشر — الصفحة التانية: قص + تعليق + نشر.
 * بتستلم العنصر المختار من صفحة الاختيار (create-media)، والرجوع
 * بيرجع لها، والنشر الناجح بيقفل الصفحتين ويرجع لمكان ما بدأ.
 * أثناء الرفع بيظهر الرقم بس (٪) بتصميم التطبيق — زي فقاعة فيديو
 * الشات — من غير سبينر ولا نص إضافي.
 */
export default function CreateMediaTrim() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{
    uri?: string;
    mediaType?: string;
    duration?: string;
    width?: string;
    height?: string;
    destination?: string;
    audience?: string;
  }>();
  const { profile: me, activeIdentityId } = useAuth();
  const dest: VideoDestination = params.destination === 'story' ? 'story' : 'reel';
  const audience: 'all' | 'close_friends' =
    params.audience === 'close_friends' ? 'close_friends' : 'all';
  const localUri = params.uri ?? null;
  const isVideo = params.mediaType === 'video';
  const duration = Number(params.duration) || 0;
  const width = Number(params.width) || 0;
  const height = Number(params.height) || 0;
  const photoAsPost = dest === 'reel' && !isVideo;

  const [trimRange, setTrimRange] = useState(() =>
    isVideo
      ? clampTrim(0, Math.min(duration, maxClipSec(dest)), duration, dest)
      : { start: 0, end: 0 },
  );
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState<ProcessStage | 'upload' | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [thumbs, setThumbs] = useState<string[]>([]);

  // شريط إطارات القص — ١٠ لقطات موزعة على مدة المصدر
  useEffect(() => {
    if (!VIDEO_ENABLED || !isVideo || !localUri || duration <= 0) return;
    let live = true;
    const times = Array.from({ length: 10 }, (_, i) =>
      Math.max(0, Math.floor(((duration * 1000) / 10) * i)),
    );
    Promise.all(
      times.map((time) =>
        VideoThumbnails.getThumbnailAsync(localUri, { time, quality: 0.4 })
          .then((r) => r.uri)
          .catch(() => ''),
      ),
    ).then((r) => {
      if (live) setThumbs(r);
    });
    return () => {
      live = false;
    };
  }, [isVideo, localUri, duration]);

  const onUploadProgress = (ratio: number) =>
    setUploadPct(Math.min(100, Math.max(0, Math.round(ratio * 100))));

  /** إنشاء ستوري صورة/فيديو مع الجمهور المختار عند الإنشاء نفسه */
  const createStory = async (
    uri: string,
    kind: 'image' | 'video',
    durationSec?: number,
  ): Promise<boolean> => {
    if (!me) return false;
    if (!VIDEO_ENABLED && kind === 'video') return false;
    const bytes = await readLocalFileBytes(uri);
    const stored = await uploadMediaWithProgress(
      'stories',
      `${me.id}/${Date.now()}.${kind === 'image' ? 'jpg' : 'mp4'}`,
      bytes,
      kind === 'image' ? 'image/jpeg' : 'video/mp4',
      { onProgress: onUploadProgress },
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
    if (!localUri || !me || busy) return;
    // الفيديو متوقف مؤقتًا: لا نشر فيديو/ريلز/ستوري فيديو من هنا
    if (!VIDEO_ENABLED && isVideo) return;
    // مرحلة التجهيز (قص/ضغط) منفصلة عن مرحلة الرفع في رسالة الخطأ
    let phase: 'prepare' | 'upload' = isVideo ? 'prepare' : 'upload';
    try {
      if (!isVideo) {
        setBusy('upload');
        setUploadPct(0);
        if (dest === 'story') {
          const uri = await compressImage(localUri, { maxSide: 1080, quality: 0.8 });
          const ok = await createStory(uri, 'image');
          if (!ok) throw new Error('story_failed');
        } else {
          const res = await createPost(
            caption.trim(),
            localUri,
            'image',
            null,
            null,
            null,
            activeIdentityId,
            onUploadProgress,
          );
          if (!res.ok) throw new Error('post_failed');
        }
        router.dismiss(2);
        return;
      }
      const processed = await processVideo(
        localUri,
        trimRange.start,
        trimRange.end,
        width,
        height,
        (s) => setBusy(s === 'done' ? 'upload' : s),
        duration,
      );
      phase = 'upload';
      setBusy('upload');
      setUploadPct(0);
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
          onUploadProgress,
        );
        if (!res.ok) throw new Error('post_failed');
      }
      router.dismiss(2);
    } catch (e) {
      setBusy(null);
      recordLastVideoError(e, phase === 'upload' ? 'upload' : 'compress');
      appAlert(
        t('common.error'),
        t(phase === 'upload' ? 'reels.uploadFailed' : 'reels.failed'),
      );
    }
  };

  const previewH = Math.round(winW * 1.05);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* التعليق وزرار النشر فوق الكيبورد بارتفاعه الفعلي */}
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <View style={styles.header}>
        <TouchableOpacity hitSlop={10} onPress={() => router.back()}>
          <Ionicons name="arrow-forward" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('reels.create')}</Text>
        <View style={{ width: 48 }} />
      </View>

      <View style={{ flex: 1 }}>
        <View style={[styles.preview, { height: previewH, flexShrink: 1, minHeight: 160 }]}>
          {localUri ? (
            isVideo && !VIDEO_ENABLED ? (
              <VideoPlaceholder style={StyleSheet.absoluteFill} />
            ) : isVideo ? (
              <PreviewVideo
                uri={localUri}
                start={trimRange.start}
                end={trimRange.end}
                posterUri={thumbs.find(Boolean) ?? null}
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <Image source={{ uri: localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            )
          ) : null}
        </View>
        {isVideo && VIDEO_ENABLED ? (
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
            style={[
              styles.publish,
              (!!busy || (!VIDEO_ENABLED && isVideo)) && styles.publishOff,
            ]}
            disabled={!!busy || !localUri || (!VIDEO_ENABLED && isVideo)}
            onPress={() => void publish()}>
            {busy === 'upload' ? (
              // نسبة التحميل بس — الرقم لوحده زي فقاعة فيديو الشات
              <Text style={styles.publishPct}>{`${uploadPct}%`}</Text>
            ) : busy ? (
              <Text style={styles.publishText}>
                {t(busy === 'trim' || busy === 'copy' ? 'reels.trimming' : 'reels.compressing')}
              </Text>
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
        </View>
      </View>
      </KeyboardAvoidingView>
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
    preview: { width: '100%', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
    hint: { color: colors.danger, textAlign: 'center', paddingVertical: spacing.sm, fontWeight: '600' },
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
    publishPct: { color: colors.white, fontWeight: '800', fontSize: fonts.sizes.lg },
  });
