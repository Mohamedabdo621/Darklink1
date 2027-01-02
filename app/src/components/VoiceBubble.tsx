import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  PanResponder,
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
  seekVoice,
  setVoiceRate,
  toggleVoice,
  useVoicePlayback,
} from '../lib/voice/voicePlayback';
import { resolveVoiceUri } from '../lib/voice/voiceUri';
import { markVoiceListened, useVoiceListened } from '../lib/voice/voiceListened';
import { markVoicePlayed } from '../services/chat';
import { isAppRTL } from '../lib/direction';
import { fonts, radius } from '../theme';
import { Avatar } from './Avatar';
import i18n from '../i18n';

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
  onScrub,
}: {
  waveform?: number[] | null;
  durationSec: number | null;
  /** تقدم التشغيل 0..1 — اللي اتسمع بلون accent */
  progress: number;
  mine: boolean;
  /** سحب/دوس على الموجة للتنقل لنقطة (نسبة 0..1) */
  onScrub?: (ratio: number) => void;
}) {
  const { colors, resolved } = useTheme();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 0 && w !== width) setWidth(w);
  };
  const bars = useMemo(() => {
    // عمود 3 + فجوة 3 — العدد اللي يملأ العرض المقاس بالظبط،
    // والأعمدة طويلة وواضحة (6–27) مش نقط صغيرة متشابهة.
    const count = Math.max(8, Math.min(72, Math.floor((width + 3) / 6)));
    if (waveform && waveform.length > 0) {
      const raw = Array.from({ length: count }, (_, i) => {
        const pos = count === 1 ? 0 : (i / (count - 1)) * (waveform.length - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(waveform.length - 1, lo + 1);
        return Math.min(
          1,
          Math.max(0, waveform[lo] + (waveform[hi] - waveform[lo]) * (pos - lo)),
        );
      });
      // تطبيع على أعلى عينة + جذر تربيعي: أعلى صوت يوصل لآخر
      // الارتفاع، والهادي يفضل باين — تباين واضح بين الأعمدة.
      const peak = Math.max(0.15, ...raw);
      return raw.map((v) => 7 + Math.sqrt(v / peak) * 25);
    }
    // موجة اصطناعية للرسائل القديمة: ارتفاعات متنوعة فعلًا
    // (هاش ثابت من المدة والمكان) مش موجة منتظمة الشكل.
    const seed = Math.round((durationSec ?? 7) * 13);
    return Array.from({ length: count }, (_, i) => {
      const h = Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1;
      const wave = 0.55 + 0.45 * Math.sin(i * 0.55 + seed);
      return 8 + h * wave * 24;
    });
  }, [waveform, durationSec, width]);
  const scrub = (x: number) => {
    if (!onScrub || width <= 0) return;
    const r = x / width;
    onScrub(Math.min(1, Math.max(0, isAppRTL() ? 1 - r : r)));
  };
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !!onScrub,
        onMoveShouldSetPanResponder: () => !!onScrub,
        onPanResponderGrant: (e) => scrub(e.nativeEvent.locationX),
        onPanResponderMove: (e) => scrub(e.nativeEvent.locationX),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scrub بيقرأ أحدث width/onScrub من الإغلاق
    [width, onScrub],
  );
  return (
    <View
      style={[waveStyles.bars, { minHeight: 34 }]}
      onLayout={onLayout}
      {...(onScrub ? pan.panHandlers : {})}>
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
                      ? 'rgba(255,255,255,0.45)'
                      : resolved === 'light'
                        ? 'rgba(23,20,31,0.38)'
                        : 'rgba(255,255,255,0.45)',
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
    height: 34,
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
  encryptedClientId,
  durationSec,
  waveform,
  mine,
  bucket = 'voice-notes',
  nextVoiceId,
  avatarUri,
  avatarName,
  subLabel,
  listened,
  onLongPress,
  fillWidth,
  localUri,
}: {
  messageId: string;
  mediaPath: string | null;
  /** فويس مشفر سيجنال: client_id بتاعه عشان الفك المحلي */
  encryptedClientId?: string | null;
  durationSec: number | null;
  /** موجة حقيقية من وقت التسجيل (عينات 0..1) — لو غايبة (رسايل
   *  قديمة) بنرجع للموجة الاصطناعية من المدة */
  waveform?: number[] | null;
  mine: boolean;
  bucket?: 'voice-notes' | 'post-media';
  /** الفويس اللي بعده مباشرة في سلسلة متصلة — null لو أي رسالة
   *  بينهما أو مفيش بعده (مفيش تشغيل تلقائي). بوستات المجتمع null. */
  nextVoiceId?: string | null;
  /** صورة صاحب الفويس + شارة ميك على طرفها (النموذج المعتمد) */
  avatarUri?: string | null;
  avatarName?: string | null;
  /** وصف تحت الموجة جنب المدة (رسالة صوتية / مرة واحدة / تم الفتح) */
  subLabel?: string;
  /** علامة المايك الزرقاء (اتسمع فعلًا): لفويسي المرسل بييجي من
   *  بره (played_at الخادمي + إيصالات القراءة)، ولفويس الطرف
   *  التاني بيتحسب محليًا أول ما أشغّله على الجهاز ده */
  listened?: boolean;
  /** ضغطة طويلة على أي جزء (تشغيل/سرعة) — قائمة التفاعلات في الشات */
  onLongPress?: () => void;
  /** يملأ عرض الحاوية كله (بوست التايم لاين) بدل عرض على قد المدة */
  fillWidth?: boolean;
  /** ملف محلي جاهز للتشغيل (معاينة فويس المنشور قبل النشر) —
   *  من غير حل رابط موقّع ولا مصدر خادمي. */
  localUri?: string | null;
}) {
  const { colors } = useTheme();
  const { activeIdentityId } = useAuth();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [uri, setUri] = useState<string | null>(localUri ?? null);
  /** true لحد ما يتجهز مصدر الصوت (ملف كاش أو رابط موقّع) — زرار
   *  التشغيل بيعرض ActivityIndicator في الفترة دي، والدوسة عليه
   *  بتسجّل انتظار بدل ما تتجاهل */
  const [preparing, setPreparing] = useState(!localUri);
  const [speedIdx, setSpeedIdx] = useState(0);
  /** حالة التشغيل من المشغّل المشترك — التقدم/الوقت للفقاعة النشطة بس */
  const playback = useVoicePlayback(messageId);
  const listenedLocally = useVoiceListened(activeIdentityId, messageId);
  // فويس الطرف التاني: أول ما يشتغل عندي يبقى «اتسمع» والمايك
  // يزرق ويتحفظ على الجهاز، ويتعلّم على السيرفر (played_at) عشان
  // مايك المرسل يزرق عنده — مرة واحدة خادميًا وباحترام إيصالات
  // القراءة. فويسي أنا ما بيتلونش بتشغيلي أنا. فويس بوستات
  // المجتمع (post-media) مش رسالة شات فما بيتبعتش للسيرفر.
  useEffect(() => {
    if (!mine && playback.playing) {
      markVoiceListened(activeIdentityId, messageId);
      if (bucket === 'voice-notes') void markVoicePlayed(messageId);
    }
  }, [mine, playback.playing, activeIdentityId, messageId, bucket]);
  const micListened = mine ? !!listened : !!listened || listenedLocally;

  /** سجّل المصدر والـ uri المحلول في المشغّل المشترك — عشان
   *  التشغيل التلقائي في السلسلة والانتظار يلاقوا الفويس ده حتى
   *  لو فقاعته مش معروضة على الشاشة دلوقتي */
  useEffect(() => {
    registerVoiceSource(
      messageId,
      bucket,
      mediaPath,
      encryptedClientId && activeIdentityId
        ? { accountId: activeIdentityId, clientId: encryptedClientId }
        : null,
    );
  }, [messageId, bucket, mediaPath, encryptedClientId, activeIdentityId]);
  useEffect(() => {
    if (uri) registerVoiceUri(messageId, uri);
  }, [uri, messageId]);

  // مصدر الصوت من الكاش/الرابط الموقّع (lib/voiceUri). تغيّر الحساب
  // والفقاعة مركّبة يعيد الحل: ملف الحساب السابق اتمسح في تنظيف
  // الخروج/التبديل، فما يفضلش uri بتاعه معروض/قابل للتشغيل.
  useEffect(() => {
    let live = true;
    (async () => {
      if (localUri) {
        setUri(localUri);
        setPreparing(false);
        return;
      }
      setUri(null);
      setPreparing(true);
      if (!mediaPath) {
        setPreparing(false);
        return;
      }
      const resolved = await resolveVoiceUri(
        bucket,
        mediaPath,
        encryptedClientId && activeIdentityId
          ? { accountId: activeIdentityId, clientId: encryptedClientId }
          : null,
      );
      if (!live) return;
      setUri(resolved);
      setPreparing(false);
    })();
    return () => {
      live = false;
    };
  }, [mediaPath, bucket, activeIdentityId, encryptedClientId, localUri]);

  const duration = playback.duration || durationSec || 0;
  const progress = duration > 0 ? Math.min(1, playback.currentTime / duration) : 0;

  const toggle = () => {
    if (!uri && !mediaPath && !localUri) return; // مفيش ملف أصلًا — مفيش انتظار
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
  // الحجم المريح السابق: الفويس القصير يبدأ من 224 (طول مريح،
  // لا قصير ولا طويل)، ويكبر تدريجيًا مع المدة لحد 268 — والموجة المرنة
  // بتملأ العرض والارتفاع المتاحين كلهم.
  const durForWidth = durationSec ?? duration ?? 0;
  const rowWidth = Math.round(
    224 + Math.min(1, Math.max(0, (durForWidth - 2) / 58)) * 44,
  );
  return (
    <View style={[styles.row, { width: fillWidth ? '100%' : rowWidth }]}>
      {avatarName !== undefined ? (
        <View style={styles.avatarWrap}>
          <Avatar uri={avatarUri} name={avatarName} size={46} />
          <View style={[styles.micBadge, { backgroundColor: colors.bg }]}>
            <Ionicons
              name="mic-outline"
              size={12}
              color={micListened ? '#38BDF8' : colors.muted}
            />
          </View>
        </View>
      ) : null}
      <View style={styles.body}>
        <VoiceWaveform
          waveform={waveform}
          durationSec={durationSec}
          progress={progress}
          mine={mine}
          onScrub={(ratio) =>
            seekVoice(messageId, ratio, uri, {
              rate: SPEEDS[speedIdx],
              nextId: nextVoiceId ?? null,
              durationSec,
            })
          }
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
          <TouchableOpacity onPress={cycleSpeed} onLongPress={onLongPress} style={styles.speedBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel={i18n.t('misc.a11yVoiceSpeed')}>
            <Text style={[styles.speedText, mine && { color: '#ffffff' }]}>
              {SPEEDS[speedIdx]}x
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      <TouchableOpacity
        onPress={toggle}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={i18n.t(playback.playing ? 'misc.a11yPauseVoice' : 'misc.a11yPlayVoice')}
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
    maxWidth: '100%',
    minHeight: 58,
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
