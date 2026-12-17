import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { useFocusEffect } from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { mediaRatioCache } from './NaturalImage';
import { formatClock } from '../lib/videoProcess';
import { useTheme } from '../contexts/ThemeContext';
import { useVideoPreviewsHeld } from '../lib/videoPreviewHold';
import { useTabPageActive } from '../lib/tabPager';
import {
  reportFeedVideoVisibility,
  setFeedVideoMuted,
  unregisterFeedVideo,
  useFeedVideoMuted,
  useFeedVolumeButtons,
  useIsActiveFeedVideo,
} from '../lib/feedVideo';

/**
 * فيديو التغذية (قرارات Alex 2026-12-17، نموذج
 * darklink-scroll-vs-tabswipe-preview):
 * - الإطار أقصر من ملء الشاشة: 4:5 بقصّ (cover) للفيديو
 *   الطولي، والفيديو الأعرض من 4:5 يفضل على نسبته الطبيعية
 *   الأقصر من غير قصّ جناب. بلا شارة «ريلز».
 * - ضغطة واحدة: لا شيء (مفيش دخول لعارض). ضغطتين: قلب.
 *   ضغط مستمر 350ms: سرعة 2x طول ما الصباع ضاغط وترجع 1x
 *   عند الإفلات، وأي حركة >10 تلغيها (التمرير يكسب).
 * - الصوت sticky للجلسة كلها: زرار الكتم هنا بيبدّل حالة
 *   مشتركة لكل فيديوهات التغذية (lib/feedVideo).
 * - تشغيل لفيديو واحد بس: الأكثر ظهورًا (≥٥٠٪). يقف فورًا عند
 *   مغادرة التبويب أو خروج التطبيق للخلفية أو فقدان تركيز
 *   الشاشة، ويرجع يكمل من مكانه عند الرجوع.
 *
 * frameRatio مفروضة من كاروسيل الصور (إطار موحّد لكل العناصر)؛
 * من غيرها الإطار 4:5 قصّ زي فوق.
 */
const FEED_FRAME_RATIO = 4 / 5;
const HOLD_MS = 350;
const HOLD_MOVE = 10;

export function ReelVideo({
  url,
  frameRatio,
  onNaturalRatio,
  onDoubleTap,
}: {
  url: string;
  frameRatio?: number;
  onNaturalRatio?: (ratio: number) => void;
  onDoubleTap?: () => void;
}) {
  const { colors } = useTheme();
  const wrapRef = useRef<React.ElementRef<typeof View>>(null);
  const videoId = useId();
  const muted = useFeedVideoMuted();
  const isActiveVideo = useIsActiveFeedVideo(videoId);
  const pageActive = useTabPageActive();
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [speeding, setSpeeding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  // النسبة مربوطة بالرابط عشان إعادة الاستخدام برابط جديد متورّثش نسبة اللي قبله
  const [measured, setMeasured] = useState<{ url: string; ratio: number } | undefined>(undefined);
  const naturalRatio = measured?.url === url ? measured.ratio : mediaRatioCache.get(url);
  // 4:5 قصّ للطولي، والطبيعية الأقصر للأعرض — قبل القياس 4:5
  const ratio =
    frameRatio ??
    (naturalRatio && naturalRatio > FEED_FRAME_RATIO ? naturalRatio : FEED_FRAME_RATIO);

  // أثناء تجهيز فيديو للنشر المصدر null فالمفكك يتحرر للمحرك
  const held = useVideoPreviewsHeld();
  const player = useVideoPlayer(held ? null : url, (p) => {
    p.loop = true;
    p.muted = true;
    p.staysActiveInBackground = false;
    p.timeUpdateEventInterval = 0.25;
  });

  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // الخلفية = وقف فوري (صوت وصورة)، والرجوع يكمل من مكانه
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  const canPlay = pageActive && focused && appActive && !held;

  // نسبة الظهور الفعلية (رأسي وأفقي — صفحة تبويب مجاورة بره
  // الشاشة نسبتها صفر) بتتبلّغ للتحكيم: الأعلى ≥٥٠٪ هو اللي
  // يشتغل. قياس دوري خفيف زي قبل كده.
  useEffect(() => {
    if (!canPlay) {
      reportFeedVideoVisibility(videoId, 0);
      return;
    }
    const check = () => {
      wrapRef.current?.measureInWindow((x, y, w, h) => {
        if (w <= 0 || h <= 0) return;
        const win = Dimensions.get('window');
        const overlapW = Math.max(0, Math.min(x + w, win.width) - Math.max(x, 0));
        const overlapH = Math.max(0, Math.min(y + h, win.height) - Math.max(y, 0));
        reportFeedVideoVisibility(videoId, (overlapW * overlapH) / (w * h));
      });
    };
    check();
    const id = setInterval(check, 300);
    return () => clearInterval(id);
  }, [canPlay, videoId]);

  useEffect(() => () => unregisterFeedVideo(videoId), [videoId]);

  const playing = canPlay && isActiveVideo;
  // زرار رفع صوت الموبايل يفك كتم الجلسة طول ما الفيديو ده شغال
  useFeedVolumeButtons(playing);
  // الوقف لأي سبب يلغي 2x بصريًا وفعليًا — الرجوع بسرعة طبيعية
  const speedingNow = speeding && playing;
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.muted = muted;
      player.playbackRate = speedingNow ? 2 : 1;
      if (playing) player.play();
      else player.pause();
    } catch {
      // المشغل اتفك — تجاهل
    }
  }, [player, playing, muted, speedingNow]);

  // نسبة متخزنة من ظهور سابق: بلّغ الكاروسيل بيها من غير انتظار حدث
  useEffect(() => {
    const cached = mediaRatioCache.get(url);
    if (cached) onNaturalRatio?.(cached);
    // onNaturalRatio من الكاروسيل ثابتة بالتصميم — مش تبعية
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const applySize = (size: { width: number; height: number } | undefined) => {
    if (size && size.width > 0 && size.height > 0) {
      const r = size.width / size.height;
      mediaRatioCache.set(url, r);
      setMeasured({ url, ratio: r });
      onNaturalRatio?.(r);
    }
  };
  useEventListener(player, 'videoTrackChange', ({ videoTrack }) => {
    applySize(videoTrack?.size);
  });
  // sourceLoad بييجي مع بيانات المصدر (المدة + التراكات) حتى لو
  // videoTrackChange ما ضربش — منه النسبة والمدة على طول
  useEventListener(player, 'sourceLoad', ({ duration: d, availableVideoTracks }) => {
    if (d > 0) setDuration(d);
    applySize(availableVideoTracks[0]?.size);
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const d = player.duration || 0;
    if (d > 0) {
      setDuration(d);
      setProgress(Math.min(1, currentTime / d));
    }
  });

  // إيماءات الفيديو نفسه: ضغطتين قلب، وضغط مستمر 2x. سباق
  // (Race) بينهم: دوسة تانية ممسوكة تعمل 2x مش قلب، وضغطتين
  // سريعتين قلب ومفيش 2x. ضغطة واحدة ما بتعملش حاجة أصلًا
  // فمفيش انتظار ولا دخول لعارض. الحركة تلغي الاتنين فالتمرير
  // وسحب التبويب يكسبوا دايمًا.
  const doubleTapRef = useRef(onDoubleTap);
  useEffect(() => {
    doubleTapRef.current = onDoubleTap;
  }, [onDoubleTap]);
  const fireDoubleTap = useCallback(() => doubleTapRef.current?.(), []);
  const gesture = useMemo(() => {
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDelay(300)
      .maxDistance(HOLD_MOVE)
      // eslint-disable-next-line react-hooks/refs -- كولباك إيماءة بيتنفذ عند الحدث مش أثناء الرندر
      .onEnd((_e, success) => {
        if (success) runOnJS(fireDoubleTap)();
      });
    const hold = Gesture.LongPress()
      .minDuration(HOLD_MS)
      .maxDistance(HOLD_MOVE)
      .onStart(() => {
        runOnJS(setSpeeding)(true);
      })
      .onFinalize(() => {
        runOnJS(setSpeeding)(false);
      });
    return Gesture.Race(doubleTap, hold);
  }, [fireDoubleTap]);

  return (
    <View
      ref={wrapRef}
      style={{ width: '100%', aspectRatio: ratio, backgroundColor: '#000' }}>
      {held ? null : (
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill}>
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              nativeControls={false}
            />
          </View>
        </GestureDetector>
      )}
      {speedingNow ? (
        <View style={styles.speedBadge} pointerEvents="none">
          <Text style={styles.speedText}>2x</Text>
        </View>
      ) : null}
      <View style={styles.bottomRow} pointerEvents="box-none">
        <Text style={styles.clock}>
          {formatClock(progress * duration)} / {formatClock(duration)}
        </Text>
        <TouchableOpacity
          hitSlop={10}
          style={styles.muteBtn}
          onPress={() => setFeedVideoMuted(!muted)}>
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
  speedBadge: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  speedText: { color: '#fff', fontSize: 13, fontWeight: '800' },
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
