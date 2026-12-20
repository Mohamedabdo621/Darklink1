import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { useFocusEffect } from 'expo-router';
import { formatClock } from '../lib/videoProcess';
import { useTheme } from '../contexts/ThemeContext';
import { useVideoPreviewsHeld } from '../lib/videoPreviewHold';
import { VIDEO_ENABLED } from '../lib/featureFlags';
import { VideoPlaceholder } from './VideoPlaceholder';
import {
  registerFeedVideoPause,
  useFeedVideoGateOpen,
  useTabPageIndex,
} from '../lib/tabPager';

/**
 * فيديو التغذية (بندا 2 و7 — قرار Alex 2026-12-20):
 * - إطار طولي 4:5 والمحتوى cover يملأ الإطار من غير فراغات،
 *   وبلا شارة «ريلز».
 * - ضغطتين = قلب فقط (onDoubleTap من البطاقة) — لا دخول لعارض
 *   بضغطة واحدة نهائيًا، والضغطة الواحدة لا تعمل شيئًا.
 * - ضغطة طويلة 350ms = سرعة 2x أثناء الضغط فقط، وتعود 1x عند
 *   الرفع/الإلغاء، مع كبسولة «2x» فقط أثناء التسريع. أي حركة
 *   أكبر من 10px تلغي الإيماءة (لا قلب ولا تسريع).
 * - زر الكتم مستقل تمامًا عن إيماءة الفيديو (طبقة منفصلة فوقها).
 * - التشغيل مربوط ببوابة مشتركة تعرف التبويب النشط وحالة
 *   التطبيق (lib/tabPager): يقف فورًا عند مغادرة التبويب أو
 *   الخلفية، ويكمل من نفس الموضع عند الرجوع، حالة الكتم
 *   محفوظة والسرعة تتصفر مع كل قفل للبوابة.
 */
const LONG_PRESS_MS = 350;
const DOUBLE_TAP_MS = 300;
const MOVE_CANCEL_PX = 10;

export function ReelVideo(props: {
  url: string;
  onDoubleTap?: () => void;
}) {
  // الفيديو متوقف مؤقتًا (featureFlags): عنصر نائب هادئ بنفس إطار
  // 4:5، والمشغّل نفسه لا يُركّب أصلًا فلا تحميل ولا تشغيل.
  if (!VIDEO_ENABLED) {
    return (
      <VideoPlaceholder style={{ width: '100%', aspectRatio: 4 / 5 }} />
    );
  }
  return <ReelVideoPlayer {...props} />;
}

function ReelVideoPlayer({
  url,
  onDoubleTap,
}: {
  url: string;
  onDoubleTap?: () => void;
}) {
  const { colors } = useTheme();
  const wrapRef = useRef<React.ElementRef<typeof View>>(null);
  const [muted, setMuted] = useState(true);
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(true);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed2x, setSpeed2x] = useState(false);

  // أثناء تجهيز فيديو للنشر المصدر null فالمفكك يتحرر للمحرك
  const held = useVideoPreviewsHeld();
  const player = useVideoPlayer(held ? null : url, (p) => {
    p.loop = true;
    p.muted = true;
    p.timeUpdateEventInterval = 0.25;
  });

  // بوابة التشغيل: الصفحات الأربع حية في pager وuseFocusEffect
  // قد لا يblur بينهم، فالقرار للبوابة اللي تعرف التبويب النشط.
  const pageIndex = useTabPageIndex();
  const gateOpen = useFeedVideoGateOpen(pageIndex);

  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // ظهور فعلي على الشاشة: قياس دوري لموضع الإطار أفقيًا ورأسيًا
  // — صفحة جارة في الـ pager بره الشاشة أفقيًا فمش ظاهرة.
  // القياس بيشتغل بس لما التشغيل ممكن أصلًا (بوابة مفتوحة
  // وشاشة مركّزة ومفيش حجز معاينة): فيديوهات تبويب تاني أو تحت
  // شاشة فوق التبويبات ما بتقيسش كل 450ms على الفاضي — وده كان
  // بيحصل لكل فيديو مركّب في القائمة مهما كان مكانه. أول ما
  // التشغيل يبقى ممكن قياس فوري عشان يكمل من نفس الموضع على
  // طول بدل انتظار الدورة الجاية.
  const visibleRef = useRef(false);
  const checkVisible = useCallback(() => {
    wrapRef.current?.measureInWindow((x, y, w, h) => {
      const win = Dimensions.get('window');
      const next =
        y + h > 80 && y < win.height - 80 && x + w > 80 && x < win.width - 80;
      // نفس القيمة = مفيش setState ولا ريندر
      if (next !== visibleRef.current) {
        visibleRef.current = next;
        setVisible(next);
      }
    });
  }, []);
  const mayPlay = gateOpen && focused && !held;
  useEffect(() => {
    if (!mayPlay) return;
    checkVisible();
    const id = setInterval(checkVisible, 450);
    return () => clearInterval(id);
  }, [mayPlay, checkVisible]);

  const canPlay = visible && focused && gateOpen && !held;
  // السرعة الفعلية: 2x بس أثناء الضغط والتشغيل — قفل البوابة
  // بيصفّر حالة الضغط نفسها من دالة الإيقاف تحت، فالرجوع ما
  // يرجّعش سرعة من غير ضغطة جديدة.
  const effectiveSpeed2x = speed2x && canPlay;

  const longPressActive = useRef(false);

  // إيقاف فوري متزامن من البوابة لحظة مغادرة التبويب/الخلفية،
  // مع تصفير السرعة — الكتم والموضع ما بيتمسوش.
  useEffect(
    () =>
      registerFeedVideoPause(pageIndex, () => {
        // قفل البوابة بينده كل المشغلات المسجلة — مفيش setState
        // للي سرعته أصلًا 1x
        if (longPressActive.current) {
          longPressActive.current = false;
          setSpeed2x(false);
        }
        try {
          player.playbackRate = 1;
          player.pause();
        } catch {
          // المشغل اتفك — تجاهل
        }
      }),
    [pageIndex, player],
  );

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.muted = muted;
      if (canPlay) {
        player.playbackRate = effectiveSpeed2x ? 2 : 1;
        player.play();
      } else {
        player.playbackRate = 1;
        player.pause();
      }
    } catch {
      // المشغل اتفك — تجاهل
    }
  }, [player, canPlay, muted, effectiveSpeed2x]);

  const durationRef = useRef(0);
  useEventListener(player, 'sourceLoad', ({ duration: d }) => {
    if (d > 0 && d !== durationRef.current) {
      durationRef.current = d;
      setDuration(d);
    }
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const d = player.duration || 0;
    if (d > 0) {
      // المدة ثابتة: ما نبعتهاش setState مع كل تحديث تقدّم
      if (d !== durationRef.current) {
        durationRef.current = d;
        setDuration(d);
      }
      setProgress(Math.min(1, currentTime / d));
    }
  });

  // ── الإيماءات ──────────────────────────────────────────────────
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const gestureCancelled = useRef(false);
  // onPressOut بييجي قبل onPress، فعلامة كتم الضغطة بعد الطويلة
  // لازم تعيش لحد onPress نفسه ما يستهلكها.
  const suppressNextPress = useRef(false);
  const lastTapAt = useRef(0);

  const endSpeed = useCallback(() => {
    longPressActive.current = false;
    setSpeed2x(false);
  }, []);

  const onTouchStart = useCallback((e: GestureResponderEvent) => {
    touchStart.current = {
      x: e.nativeEvent.pageX,
      y: e.nativeEvent.pageY,
    };
    gestureCancelled.current = false;
    suppressNextPress.current = false;
  }, []);

  const onTouchMove = useCallback(
    (e: GestureResponderEvent) => {
      const start = touchStart.current;
      if (!start || gestureCancelled.current) return;
      const dx = e.nativeEvent.pageX - start.x;
      const dy = e.nativeEvent.pageY - start.y;
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        // حركة أكبر من 10px تلغي: لا قلب ولا تسريع، والسرعة
        // لو كانت اشتغلت ترجع 1x فورًا.
        gestureCancelled.current = true;
        endSpeed();
      }
    },
    [endSpeed],
  );

  const onLongPress = useCallback(() => {
    if (gestureCancelled.current) return;
    longPressActive.current = true;
    suppressNextPress.current = true;
    setSpeed2x(true);
  }, []);

  const onPress = useCallback(() => {
    // ضغطة طويلة أو إيماءة ملغية بالحركة مش ضغطة أصلًا.
    if (gestureCancelled.current || suppressNextPress.current) {
      suppressNextPress.current = false;
      return;
    }
    const now = Date.now();
    if (now - lastTapAt.current < DOUBLE_TAP_MS) {
      lastTapAt.current = 0;
      onDoubleTap?.();
    } else {
      // ضغطة واحدة: لا شيء نهائيًا — بس تسجيل وقتها لاحتمال تانية.
      lastTapAt.current = now;
    }
  }, [onDoubleTap]);

  return (
    <View ref={wrapRef} style={{ width: '100%', aspectRatio: 4 / 5, backgroundColor: '#000' }}>
      <Pressable
        style={StyleSheet.absoluteFill}
        delayLongPress={LONG_PRESS_MS}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onLongPress={onLongPress}
        onPress={onPress}
        onPressOut={endSpeed}>
        {held ? null : (
          <VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            nativeControls={false}
          />
        )}
      </Pressable>
      {effectiveSpeed2x ? (
        <View style={styles.speedCapsule} pointerEvents="none">
          <Text style={styles.speedText}>2x</Text>
        </View>
      ) : null}
      <View style={styles.bottomRow} pointerEvents="box-none">
        <Text style={styles.clock} pointerEvents="none">
          {formatClock(progress * duration)} / {formatClock(duration)}
        </Text>
        {/* زر الكتم طبقة مستقلة فوق إيماءة الفيديو — دوسه ما
            بيعديش على الضغطتين ولا الضغطة الطويلة. */}
        <TouchableOpacity
          hitSlop={10}
          style={styles.muteBtn}
          onPress={() => setMuted((m) => !m)}>
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={18} color={colors.white} />
        </TouchableOpacity>
      </View>
      <View style={styles.progressTrack} pointerEvents="none">
        <View style={[styles.progressFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  speedCapsule: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  speedText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  bottomRow: {
    position: 'absolute',
    bottom: 12,
    start: 12,
    end: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clock: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  muteBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  progressFill: { height: 3 },
});
