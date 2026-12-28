import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  cancelPendingVoice,
  registerVoiceSource,
  registerVoiceUri,
  setVoiceRate,
  toggleVoice,
  useVoicePlayback,
} from '../lib/voicePlayback';
import { resolveVoiceUri } from '../lib/voiceUri';
import { fonts, radius } from '../theme';
import { Avatar } from './Avatar';

import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const SPEEDS = [1, 1.5, 2];

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * موجة الفويس بتملأ عرض البوكس كله دايمًا — حتى فويس ثانية واحدة:
 * عدد الأعمدة بيتحسب من العرض المقاس فعليًا، والعينات الحقيقية
 * بتتعاد معاينتها (استيفاء خطي) على العدد ده، والاصطناعية بتتولد
 * بنفس العدد. الأعمدة جوه حاوية بعرض الجسم بس (flex:1 بين الأفاتار
 * وزر التشغيل الثابتين) فعمرها ما تتداخل معاهم ولا تفيض بره.
 */
export function VoiceWaveform({
  waveform,
  durationSec,
  progress,
  mine,
}: {
  waveform?: number[] | null;
  durationSec: number | null;
  /** تقدم التشغيل 0..1 — اللي اتسمع بلون accent */
  progress: number;
  mine: boolean;
}) {
  const { colors, resolved } = useTheme();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 0 && w !== width) setWidth(w);
  };
  const bars = useMemo(() => {
    // عمود 3 + فجوة 2.5 — العدد اللي يملأ العرض المقاس بالظبط
    const count = Math.max(8, Math.min(64, Math.floor((width + 2.5) / 5.5)));
    if (waveform && waveform.length > 0) {
      return Array.from({ length: count }, (_, i) => {
        const pos = count === 1 ? 0 : (i / (count - 1)) * (waveform.length - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(waveform.length - 1, lo + 1);
        const v =
          waveform[lo] + (waveform[hi] - waveform[lo]) * (pos - lo);
        return 6 + Math.min(1, Math.max(0, v)) * 20;
      });
    }
    const seed = (durationSec ?? 7) * 13;
    return Array.from(
      { length: count },
      (_, i) => Math.abs(Math.sin(seed + i * 1.7)) * 20 + 6,
    );
  }, [waveform, durationSec, width]);
  return (
    <View style={waveStyles.bars} onLayout={onLayout}>
      {width > 0
        ? bars.map((h, i) => (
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
          ))
        : null}
    </View>
  );
}

const waveStyles = StyleSheet.create({
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 30,
    width: '100%',
    overflow: 'hidden',
  },
});

/** فقاعة رسالة صوتية: تشغيل/إيقاف + تقدم + سرعة 1x/1.5x/2x + موجة
 *  صوتية بتملأ البوكس كله (bucket افتراضي voice-notes — لبوستات
 *  المجتمع بيتبعت post-media). التشغيل من المشغّل المشترك
 *  (src/lib/voicePlayback): فويس واحد بس في التطبيق كله، والسلسلة
 *  المتصلة بس بتكمّل تلقائيًا (nextVoiceId = الفويس اللي بعده
 *  مباشرة أو null لو أي رسالة بينهما). دوسة على فويس لسه بيتحمل
 *  بتستناه يجهز فيشتغل، وأي دوسة أخرى بتلغي الانتظار. */
export default function VoiceBubble({
  messageId,
  mediaPath,
  durationSec,
  waveform,
  mine,
  bucket = 'voice-notes',
  nextVoiceId,
  decryptedUri,
  encrypted = false,
  avatarUri,
  avatarName,
  subLabel,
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
  /** الفويس اللي بعده مباشرة في سلسلة متصلة — null لو أي رسالة
   *  بينهما أو مفيش بعده (مفيش تشغيل تلقائي). بوستات المجتمع null. */
  nextVoiceId?: string | null;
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
  /** ضغطة طويلة على أي جزء (تشغيل/سرعة) — قائمة التفاعلات في الشات */
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const { activeIdentityId } = useAuth();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [uri, setUri] = useState<string | null>(null);
  /** true لحد ما يتجهز مصدر الصوت (ملف كاش أو رابط موقّع) — زرار
   *  التشغيل بيعرض ActivityIndicator في الفترة دي، والدوسة عليه
   *  بتسجّل انتظار بدل ما تتجاهل */
  const [preparing, setPreparing] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(0);
  /** حالة التشغيل من المشغّل المشترك — التقدم/الوقت للفقاعة النشطة بس */
  const playback = useVoicePlayback(messageId);

  /** سجّل المصدر والـ uri المحلول في المشغّل المشترك — عشان
   *  التشغيل التلقائي في السلسلة والانتظار يلاقوا الفويس ده حتى
   *  لو فقاعته مش معروضة على الشاشة دلوقتي */
  useEffect(() => {
    if (!encrypted) registerVoiceSource(messageId, bucket, mediaPath);
  }, [messageId, bucket, mediaPath, encrypted]);
  useEffect(() => {
    if (uri) registerVoiceUri(messageId, uri);
  }, [uri, messageId]);

  // مصدر الصوت من الكاش/الرابط الموقّع (lib/voiceUri). E2EE: الرسالة
  // المشفرة بتشغّل decryptedUri بس — من غيره بتفضل في حالة تحميل
  // (ممنوع تشغيل البايتات المشفرة أو الكاش القديم). تغيّر الحساب
  // والفقاعة مركّبة يعيد الحل: ملف الحساب السابق اتمسح في تنظيف
  // الخروج/التبديل، فما يفضلش uri بتاعه معروض/قابل للتشغيل.
  useEffect(() => {
    let live = true;
    (async () => {
      setUri(null);
      setPreparing(true);
      if (!mediaPath) {
        setPreparing(false);
        return;
      }
      if (encrypted) {
        if (decryptedUri && live) {
          setUri(decryptedUri);
          setPreparing(false);
        }
        // لسه المفكوك مجاش — خلّيها في حالة تحميل (مش فشل صامت).
        return;
      }
      const resolved = await resolveVoiceUri(bucket, mediaPath);
      if (!live) return;
      setUri(resolved);
      setPreparing(false);
    })();
    return () => {
      live = false;
    };
  }, [mediaPath, bucket, decryptedUri, encrypted, activeIdentityId]);

  const duration = playback.duration || durationSec || 0;
  const progress = duration > 0 ? Math.min(1, playback.currentTime / duration) : 0;

  const toggle = () => {
    if (encrypted && !uri) return; // مشفر قديم بلا مكتبة — مفيش تشغيل
    if (!uri && !mediaPath) return; // مفيش ملف أصلًا — مفيش انتظار
    // المشغّل المشترك: دوسة على اللي شغالة بتوقفها، ودوسة على تانية
    // بتوقف الحالية وتشغّل الجديدة، ودوسة على اللي لسه بيتحمل
    // بتستناه — وأي دوسة بتلغي انتظار قائم لفويس تاني
    toggleVoice(messageId, uri, {
      rate: SPEEDS[speedIdx],
      nextId: nextVoiceId ?? null,
    });
  };

  const cycleSpeed = () => {
    // أي دوسة أخرى أثناء انتظار فويس بيتحمل بتلغي الانتظار
    cancelPendingVoice();
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    setVoiceRate(messageId, SPEEDS[next]);
  };

  const waiting = playback.pending;
  return (
    <View style={styles.row}>
      {avatarName !== undefined ? (
        <View style={styles.avatarWrap}>
          <Avatar uri={avatarUri} name={avatarName} size={46} />
          <View style={[styles.micBadge, { backgroundColor: colors.bg }]}>
            <Ionicons name="mic" size={11} color={colors.primaryBright} />
          </View>
        </View>
      ) : null}
      <View style={styles.body}>
        <VoiceWaveform
          waveform={waveform}
          durationSec={durationSec}
          progress={progress}
          mine={mine}
        />
        <View style={styles.subRow}>
          <Text style={[styles.time, mine && { color: '#ffffff' }]}>
            {fmt(playback.playing || playback.currentTime > 0 ? playback.currentTime : duration)}
          </Text>
          {subLabel ? (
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
        {preparing || waiting ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Ionicons name={playback.playing ? 'pause' : 'play'} size={17} color={colors.onPrimary} />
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
    minWidth: 232,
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
  /** زر تشغيل بنفسجي دائري (زي المعاينة) — على فقاعتي بيبقى أفتح سنة.
   *  ثابت الحجم ومبيتقلصش، والموجة في الجسم المرن بينه وبين
   *  الأفاتار فعمرها ما تتداخل معاه. */
  playBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
