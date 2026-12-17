import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { mediaSignedUrl } from '../services/chat';
import { registerVoiceUri, setVoiceRate, toggleVoice, useVoicePlayback } from '../lib/voicePlayback';
import { fonts, radius } from '../theme';
import { Avatar } from './Avatar';

import { useTheme } from '../contexts/ThemeContext';
import { useTranslation } from 'react-i18next';
import { appAlert } from '../lib/dialog';
import type { ThemeColors } from '../theme';
const SPEEDS = [1, 1.5, 2];

const BAR_WIDTH = 3;
const BAR_GAP = 2.5;
const MAX_BARS = 40;

/** موجة فويس بعرض متاح فعلي: عدد الأعمدة بيتحسب من عرض جسم
 *  الفقاعة نفسه (onLayout) والعينات بتتجمّع على العدد ده، فالموجة
 *  عمرها ما تزحف على زر التشغيل أو الصورة مهما ضاقت الفقاعة
 *  (مشكلة Alex 2026-12-17: ٤٠ عمود ثابت كانوا بيفيضوا بره الجسم).
 *  الأعمدة موزعة space-between على العرض كله فالموجة تملأ البوكس
 *  حتى لو الفويس ثانية واحدة، زي واتساب — المدة مبتقصرش الموجة. */
export function VoiceWaveform({
  waveform,
  durationSec,
  progress,
  mine,
  idleColor,
}: {
  waveform?: number[] | null;
  durationSec?: number | null;
  progress: number;
  mine: boolean;
  idleColor?: string;
}) {
  const { colors, resolved } = useTheme();
  const [width, setWidth] = useState(0);
  const count =
    width > 0
      ? Math.max(8, Math.min(MAX_BARS, Math.floor((width + BAR_GAP) / (BAR_WIDTH + BAR_GAP))))
      : 20;
  const bars = useMemo(() => {
    if (waveform && waveform.length > 0) {
      // تجميع بالمتوسط: كل عمود يمثل شريحة من العينات الأصلية
      return Array.from({ length: count }, (_, i) => {
        const start = Math.floor((i / count) * waveform.length);
        const end = Math.max(start + 1, Math.floor(((i + 1) / count) * waveform.length));
        let sum = 0;
        for (let j = start; j < end; j += 1) sum += Math.min(1, Math.max(0, waveform[j] ?? 0));
        return 6 + (sum / (end - start)) * 20;
      });
    }
    const seed = (durationSec ?? 7) * 13;
    return Array.from({ length: count }, (_, i) => Math.abs(Math.sin(seed + i * 1.7)) * 20 + 6);
  }, [waveform, durationSec, count]);
  return (
    <View
      style={waveStyles.bars}
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width);
        if (w !== width) setWidth(w);
      }}>
      {bars.map((h, i) => (
        <View
          key={i}
          style={{
            width: BAR_WIDTH,
            height: h,
            borderRadius: 2,
            backgroundColor:
              i / bars.length <= progress
                ? mine
                  ? colors.onPrimary
                  : colors.accent
                : (idleColor ??
                  (mine
                    ? 'rgba(255,255,255,0.35)'
                    : resolved === 'light'
                      ? 'rgba(23,20,31,0.25)'
                      : 'rgba(255,255,255,0.28)')),
          }}
        />
      ))}
    </View>
  );
}

const waveStyles = StyleSheet.create({
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: BAR_GAP,
    justifyContent: 'space-between',
    height: 30,
    width: '100%',
    overflow: 'hidden',
  },
});

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** اسم ملف الكاش لرسالة صوتية — مفتاحه الـ bucket + مسار التخزين
 *  (مش الرابط الموقّع، لأنه بينتهي). مثال:
 *  voice-notes/conv/u1/123.m4a ← voice-voice-notes-conv-u1-123.m4a */
function cacheFileFor(bucket: string, mediaPath: string): File {
  const safe = `${bucket}/${mediaPath}`
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  return new File(Paths.cache, `voice-${safe}`);
}

/** فقاعة رسالة صوتية: تشغيل/إيقاف + تقدم + سرعة 1x/1.5x/2x + موجة صوتية
 *  (bucket افتراضي voice-notes — لبوستات المجتمع بيتبعت post-media).
 *  التشغيل من المشغّل المشترك (src/lib/voicePlayback): رسالة واحدة بس
 *  بتشتغل في التطبيق كله، ودوسة على رسالة تانية بتوقف الحالية.
 *  queue = ترتيب الرسايل الصوتية في الشات (للتشغيل التلقائي المتتابع) —
 *  بوستات المجتمع ملهاش قايمة فمبتتقدّمش تلقائيًا. */
export default function VoiceBubble({
  messageId,
  mediaPath,
  durationSec,
  waveform,
  mine,
  bucket = 'voice-notes',
  queue,
  decryptedUri,
  encrypted = false,
  avatarUri,
  avatarName,
  subLabel,
  loadFailed = false,
  onRetryLoad,
  onLongPress,
}: {
  messageId: string;
  mediaPath: string | null;
  durationSec: number | null;
  /** موجة حقيقية من وقت التسجيل (عينات 0..1) — لو غايبة (رسايل
   *  قديمة) بنرجع للموجة الاصطناعية من المدة */
  waveform?: number[] | null;
  mine: boolean;
  bucket?: 'voice-notes' | 'post-media';
  queue?: string[];
  /** رابط ملف مفكوك (E2EE) — لو موجود بيتشغل هو، والرابط الموقّع
   *  مبيتندهش أصلًا (البايتات المشفرة مبتتشغلش أبدًا). */
  decryptedUri?: string | null;
  /** true لو الرسالة مشفرة — من غير decryptedUri بتفضل في حالة
   *  تحميل بدل ما تشغّل بايتات مشفرة */
  encrypted?: boolean;
  /** صورة صاحب الفويس + شارة ميك على طرفها (النموذج المعتمد) */
  avatarUri?: string | null;
  avatarName?: string | null;
  /** وصف تحت الموجة جنب المدة (رسالة صوتية / مرة واحدة / تم الفتح) */
  subLabel?: string;
  /** فك التشفير/التنزيل فشل بعد المحاولات — زر إعادة واضح بدل تعطيل صامت */
  loadFailed?: boolean;
  onRetryLoad?: () => void;
  /** ضغطة طويلة على أي جزء (تشغيل/سرعة) — قائمة التفاعلات في الشات */
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  /** الموجة اللي لسه متسمعتش في الرسايل المستلمة كانت باهتة في الفاتح
   *  (بنفسجي 30% على خلفية فاتحة) — في الفاتح أغمق وأقوى، وفي الغامق
   *  زي ما هي. الموجة اللي اتسمعت بتفضل بلون الـ accent. */
  const [uri, setUri] = useState<string | null>(null);
  /** true لحد ما يتجهز مصدر الصوت (ملف كاش أو رابط موقّع) — زرار
   *  التشغيل بيعرض ActivityIndicator في الفترة دي */
  const [preparing, setPreparing] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  /** حالة التشغيل من المشغّل المشترك — التقدم/الوقت للفقاعة النشطة بس */
  const playback = useVoicePlayback(messageId);

  /** لما الـ uri يجهز سجّله في المشغّل المشترك — عشان التشغيل
   *  التلقائي المتتابع يقدر يشغّل الرسالة دي حتى لو فقاعتها
   *  مش معروضة على الشاشة دلوقتي */
  useEffect(() => {
    if (uri) registerVoiceUri(messageId, uri);
  }, [uri, messageId]);

  // مصدر الصوت: ملف محلي في كاش التطبيق لو موجود، وإلا نزّل الرابط
  // الموقّع مرة واحدة لـ Paths.cache وأعد استخدامه بعدها. الرابط نفسه
  // بينتهي (ساعة) فمش بيتخزن — اللي بيتخزن بايتات الملف بس.
  // لو التنزيل فشل (رابط منتهي/انقطاع نت) بنرجع للبث من الرابط مباشرة.
  // E2EE: الرسالة المشفرة بتشغّل decryptedUri بس — من غيره بتفضل
  // في حالة تحميل (ممنوع تشغيل البايتات المشفرة أو الكاش القديم).
  useEffect(() => {
    let live = true;
    (async () => {
      // إعادة التهيئة هنا (داخل الكولباك مش في جسم الـ effect مباشرة)
      // عشان تغيير الرسالة يرجّع زرار التشغيل لحالة التحميل
      setUri(null);
      setFailed(false);
      setPreparing(true);
      if (!mediaPath) {
        setPreparing(false);
        setFailed(true);
        return;
      }
      if (encrypted) {
        if (decryptedUri) {
          if (live) {
            setUri(decryptedUri);
            setPreparing(false);
          }
        }
        if (loadFailed) {
          setPreparing(false);
          setFailed(true);
        } else if (!decryptedUri) {
          // مهلة واضحة: لو الفك/التنزيل علّق، الزر يتحول لإعادة بدل
          // ما يفضل يلف للأبد. لو الرابط وصل بعدها هيشتغل عادي.
          setTimeout(() => {
            if (live) {
              setPreparing(false);
              setFailed(true);
            }
          }, 12000);
        }
        return;
      }
      try {
        if (Platform.OS !== 'web') {
          const cached = cacheFileFor(bucket, mediaPath);
          if (cached.exists && cached.size > 0) {
            if (live) {
              setUri(cached.uri);
              setPreparing(false);
            }
            return;
          }
        }
        const signed = await mediaSignedUrl(bucket, mediaPath);
        if (!live) return;
        if (!signed) {
          setPreparing(false);
          setFailed(true);
          return;
        }
        if (Platform.OS === 'web') {
          // الويب: مفيش كاش ملفات دائم — بث من الرابط زي قبل كده
          setUri(signed);
          setPreparing(false);
          return;
        }
        try {
          const dest = cacheFileFor(bucket, mediaPath);
          const downloaded = await File.downloadFileAsync(signed, dest, {
            idempotent: true,
          });
          if (live) setUri(downloaded.uri);
        } catch {
          // تنزيل جزئي/تالف على أندرويد ممكن يفضل في مكانه — امسحه
          // عشان المحاولة الجاية تنزّل من جديد بدل ما تشغّل ملف بايظ
          try {
            cacheFileFor(bucket, mediaPath).delete();
          } catch {
            // التجاهل آمن — البث من الرابط هو البديل
          }
          if (live) setUri(signed);
        }
        if (live) setPreparing(false);
      } catch {
        if (live) {
          setPreparing(false);
          setFailed(true);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [mediaPath, bucket, decryptedUri, encrypted, loadFailed, reloadNonce]);

  useEffect(() => {
    if (playback.error) appAlert(t('common.error'), t('chat.voiceLoadFailed'));
  }, [playback.error, t]);

  const duration = playback.duration || durationSec || 0;
  const progress = duration > 0 ? Math.min(1, playback.currentTime / duration) : 0;


  const toggle = () => {
    if (failed || playback.error) {
      setFailed(false);
      setPreparing(true);
      if (encrypted) onRetryLoad?.();
      else setReloadNonce((n) => n + 1);
      return;
    }
    if (!uri || preparing) return;
    // المشغّل المشترك: دوسة على اللي شغالة بتوقفها، ودوسة على تانية
    // بتوقف الحالية وتشغّل الجديدة — وبتضبط قايمة الشات للتقدم التلقائي
    toggleVoice(messageId, uri, { rate: SPEEDS[speedIdx], queue });
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    setVoiceRate(messageId, SPEEDS[next]);
  };

  return (
    <View style={styles.row}>
      {avatarName !== undefined ? (
        <View style={styles.avatarWrap}>
          <Avatar uri={avatarUri} name={avatarName} size={46} />
          <View style={[styles.micBadge, { backgroundColor: colors.bg }]}>
            <Ionicons name="mic" size={11} color="#38BDF8" />
          </View>
        </View>
      ) : null}
      <View style={styles.body}>
        <VoiceWaveform waveform={waveform} durationSec={durationSec} progress={progress} mine={mine} />
        <View style={styles.subRow}>
          <Text style={[styles.time, mine && { color: '#ffffff' }]}>
            {fmt(playback.playing || playback.currentTime > 0 ? playback.currentTime : duration)}
          </Text>
          {failed || playback.error ? (
            <Text style={[styles.subLabel, mine && { color: '#ffffff' }]} numberOfLines={1}>
              {t('chat.voiceLoadFailed')}
            </Text>
          ) : subLabel ? (
            <Text
              style={[styles.subLabel, mine && { color: '#ffffff' }]}
              numberOfLines={1}>
              {subLabel}
            </Text>
          ) : null}
          <TouchableOpacity onPress={cycleSpeed} onLongPress={onLongPress} style={styles.speedBtn} hitSlop={6}>
            <Text style={[styles.speedText, mine && { color: '#ffffff' }]}>
              {SPEEDS[speedIdx]}x
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      <TouchableOpacity
        onPress={toggle}
        onLongPress={onLongPress}
        style={[styles.playBtn, mine && styles.playBtnMine]}>
        {preparing ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Ionicons
            name={failed || playback.error ? 'refresh' : playback.playing ? 'pause' : 'play'}
            size={17}
            color={colors.onPrimary}
          />
        )}
      </TouchableOpacity>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 272,
    maxWidth: '100%',
    paddingVertical: 2,
  },
  avatarWrap: { width: 46, height: 46, flexShrink: 0 },
  micBadge: {
    position: 'absolute',
    bottom: -2,
    end: -2,
    width: 19,
    height: 19,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, minWidth: 0 },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 1,
  },
  subLabel: { color: colors.muted, fontSize: 11.5, flexShrink: 1 },
  /** زر تشغيل بنفسجي دائري (زي المعاينة) — على فقاعتي بيبقى أفتح سنة */
  playBtn: {
    flexShrink: 0,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnMine: { backgroundColor: 'rgba(255,255,255,0.22)' },
  time: {
    color: colors.muted,
    fontSize: 12,
    minWidth: 30,
    fontVariant: ['tabular-nums'],
  },
  speedBtn: {
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  speedText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: '700' },
});
