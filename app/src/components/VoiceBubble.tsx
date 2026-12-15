import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { mediaSignedUrl } from '../services/chat';
import { registerVoiceUri, setVoiceRate, toggleVoice, useVoicePlayback } from '../lib/voicePlayback';
import { fonts, radius } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const SPEEDS = [1, 1.5, 2];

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
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  /** الموجة اللي لسه متسمعتش في الرسايل المستلمة كانت باهتة في الفاتح
   *  (بنفسجي 30% على خلفية فاتحة) — في الفاتح أغمق وأقوى، وفي الغامق
   *  زي ما هي. الموجة اللي اتسمعت بتفضل بلون الـ accent. */
  const [uri, setUri] = useState<string | null>(null);
  /** true لحد ما يتجهز مصدر الصوت (ملف كاش أو رابط موقّع) — زرار
   *  التشغيل بيعرض ActivityIndicator في الفترة دي */
  const [preparing, setPreparing] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(0);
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
      setPreparing(true);
      if (!mediaPath) {
        setPreparing(false);
        return;
      }
      if (encrypted) {
        if (decryptedUri) {
          if (live) {
            setUri(decryptedUri);
            setPreparing(false);
          }
        }
        // لسه المفكوك مجاش — خلّيها في حالة تحميل (مش فشل صامت).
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
        if (live) setPreparing(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [mediaPath, bucket, decryptedUri, encrypted]);

  const duration = playback.duration || durationSec || 0;
  const progress = duration > 0 ? Math.min(1, playback.currentTime / duration) : 0;

  /** الموجة: حقيقية لو الرسالة شايلة عينات من وقت التسجيل (نفس
   *  مقياس الارتفاع 6..26 بتاع الاصطناعية — زي المعاينة)، وإلا
   *  اصطناعية من المدة */
  const bars = useMemo(() => {
    if (waveform && waveform.length > 0) {
      return waveform.slice(0, 40).map((v) => 6 + Math.min(1, Math.max(0, v)) * 20);
    }
    const seed = (durationSec ?? 7) * 13;
    return Array.from({ length: 20 }, (_, i) => {
      const v = Math.abs(Math.sin(seed + i * 1.7)) * 20 + 6;
      return v;
    });
  }, [waveform, durationSec]);

  const toggle = () => {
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
      <TouchableOpacity
        onPress={toggle}
        disabled={preparing}
        style={[styles.playBtn, mine && styles.playBtnMine]}>
        {preparing ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Ionicons name={playback.playing ? 'pause' : 'play'} size={17} color={colors.onPrimary} />
        )}
      </TouchableOpacity>
      <View style={styles.bars}>
        {bars.map((h, i) => (
          <View
            key={i}
            style={{
              width: 3,
              height: h,
              borderRadius: 2,
              backgroundColor:
                i / bars.length <= progress
                  ? mine
                    ? colors.onPrimary
                    : colors.accent
                  : mine
                    ? 'rgba(255,255,255,0.35)'
                    : resolved === 'light'
                      ? 'rgba(23,20,31,0.25)'
                      : 'rgba(255,255,255,0.28)',
            }}
          />
        ))}
      </View>
      <Text style={[styles.time, mine && { color: colors.onPrimary, opacity: 0.85 }]}>
        {fmt(playback.playing || playback.currentTime > 0 ? playback.currentTime : duration)}
      </Text>
      <TouchableOpacity onPress={cycleSpeed} style={styles.speedBtn}>
        <Text style={[styles.speedText, mine && { color: colors.onPrimary }]}>
          {SPEEDS[speedIdx]}x
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 205,
    paddingVertical: 2,
  },
  /** زر تشغيل بنفسجي دائري (زي المعاينة) — على فقاعتي بيبقى أفتح سنة */
  playBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnMine: { backgroundColor: 'rgba(255,255,255,0.22)' },
  bars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 30,
  },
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
