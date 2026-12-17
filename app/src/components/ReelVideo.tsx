import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Dimensions,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { useEventListener } from 'expo';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { mediaRatioCache } from './NaturalImage';
import { formatClock, recordLastVideoError } from '../lib/videoProcess';
import { useTheme } from '../contexts/ThemeContext';
import { useVideoPreviewsHeld } from '../lib/videoPreviewHold';
import { useTabPageActive } from '../lib/tabPager';
import {
  getFeedVideoPosition,
  reportFeedVideoVisibility,
  saveFeedVideoPosition,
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
 * إصلاح إنتاجي 2026-12-17 (فيديو أسود 0:00 صامت):
 * - مشغّل واحد فعليًا: المصدر مربوط بالنشط الشغال بس، وغير
 *   النشط مصدره null (مفككه محرر) وبيعرض poster ثابت. الموضع
 *   بيتحفظ بالرابط فالرجوع يكمل من مكانه.
 * - poster: من posterUrl لو جاي من الخادم، وإلا أول فريم
 *   بيتولد مرة واحدة بالرابط لما الفيديو يقرب من الشاشة
 *   (وممنوع أثناء تحرير المفككات لتجهيز نشر).
 * - خطأ المشغل ما بيعديش صامت: statusChange=error أو صمت
 *   ١٢ ثانية من غير جاهزية = حالة خطأ باينة + زرار حاول تاني
 *   + تسجيل في error_logs، والمفكك بيتحرر لحد إعادة المحاولة.
 *
 * frameRatio مفروضة من كاروسيل الصور (إطار موحّد لكل العناصر)؛
 * من غيرها الإطار 4:5 قصّ زي فوق.
 */
const FEED_FRAME_RATIO = 4 / 5;
const HOLD_MS = 350;
const HOLD_MOVE = 10;
/** صمت المشغل النشط من غير readyToPlay أطول من كده = خطأ باين. */
const STALL_MS = 12_000;

// poster أول فريم بالرابط — مرة واحدة للجلسة، والفشل بيتحفظ
// null عشان ما نعيدش توليد فاشل مع كل تمريرة
const posterCache = new Map<string, string | null>();
const posterInFlight = new Map<string, Promise<string | null>>();

function loadPoster(url: string): Promise<string | null> {
  const cached = posterCache.get(url);
  if (cached !== undefined) return Promise.resolve(cached);
  let pending = posterInFlight.get(url);
  if (!pending) {
    pending = VideoThumbnails.getThumbnailAsync(url, { time: 0, quality: 0.4 })
      .then((r) => r.uri)
      .catch(() => null)
      .then((uri) => {
        posterCache.set(url, uri);
        posterInFlight.delete(url);
        return uri;
      });
    posterInFlight.set(url, pending);
  }
  return pending;
}

export function ReelVideo({
  url,
  posterUrl,
  frameRatio,
  onNaturalRatio,
  onDoubleTap,
}: {
  url: string;
  /** غلاف جاي من الخادم لو موجود — وإلا بيتولد أول فريم محليًا */
  posterUrl?: string | null;
  frameRatio?: number;
  onNaturalRatio?: (ratio: number) => void;
  onDoubleTap?: () => void;
}) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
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
  const [nearVisible, setNearVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [generatedPoster, setGeneratedPoster] = useState<string | null>(
    () => posterCache.get(url) ?? null,
  );
  // النسبة مربوطة بالرابط عشان إعادة الاستخدام برابط جديد متورّثش نسبة اللي قبله
  const [measured, setMeasured] = useState<{ url: string; ratio: number } | undefined>(undefined);
  const naturalRatio = measured?.url === url ? measured.ratio : mediaRatioCache.get(url);
  // 4:5 قصّ للطولي، والطبيعية الأقصر للأعرض — قبل القياس 4:5
  const ratio =
    frameRatio ??
    (naturalRatio && naturalRatio > FEED_FRAME_RATIO ? naturalRatio : FEED_FRAME_RATIO);
  const posterUri = posterUrl ?? generatedPoster;

  // أثناء تجهيز فيديو للنشر المصدر null فالمفكك يتحرر للمحرك
  const held = useVideoPreviewsHeld();
  const canPlay = pageActive && focused && appActive && !held;
  const playing = canPlay && isActiveVideo && !failed;
  // مشغّل نشط واحد: المصدر مربوط بالشغال بس — غيره poster
  // ومفكك محرر، والفاشل مفككه محرر لحد ما المستخدم يحاول تاني
  const attached = playing;
  const player = useVideoPlayer(attached ? url : null, (p) => {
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

  // رابط جديد على نفس المكوّن (إعادة استخدام القائمة): صفّر
  // حالة الخطأ/الجاهزية/المدة وposter المولّد للرابط القديم
  const [prevUrl, setPrevUrl] = useState(url);
  if (prevUrl !== url) {
    setPrevUrl(url);
    setFailed(false);
    setReady(false);
    setDuration(0);
    setProgress(0);
    setGeneratedPoster(posterCache.get(url) ?? null);
  }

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
        const fraction = (overlapW * overlapH) / (w * h);
        reportFeedVideoVisibility(videoId, fraction);
        setNearVisible(fraction > 0.05);
      });
    };
    check();
    const id = setInterval(check, 300);
    return () => clearInterval(id);
  }, [canPlay, videoId]);

  useEffect(() => () => unregisterFeedVideo(videoId), [videoId]);

  // poster أول فريم لما الفيديو يقرب — مرة واحدة بالرابط،
  // وممنوع أثناء تحرير المفككات (تجهيز نشر شغال)
  useEffect(() => {
    if (!nearVisible || !canPlay || held || posterUrl || posterCache.has(url)) return;
    let alive = true;
    void loadPoster(url).then((uri) => {
      if (alive && uri) setGeneratedPoster(uri);
    });
    return () => {
      alive = false;
    };
  }, [nearVisible, canPlay, held, posterUrl, url]);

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

  // فصل المصدر (تمرير بعيد/تبويب/خلفية/خطأ) يحفظ الموضع
  // والجاهزية بتتصفر عشان الـ poster يغطي لحد ما يرجع يجهز
  const wasAttachedRef = useRef(false);
  useEffect(() => {
    if (attached) {
      wasAttachedRef.current = true;
      return;
    }
    if (!wasAttachedRef.current) return;
    wasAttachedRef.current = false;
    setReady(false);
    try {
      saveFeedVideoPosition(url, player.currentTime || 0);
    } catch {
      // المشغل اتفك — الموضع المحفوظ من timeUpdate كفاية
    }
  }, [attached, player, url]);

  const failPlayback = useCallback(
    (message: string) => {
      setFailed((prev) => {
        if (!prev) {
          // تسجيل مرة واحدة لكل فشل — error_logs + آخر خطأ محلي
          recordLastVideoError(new Error(`reel_playback_error: ${message}`), 'playback');
        }
        return true;
      });
      setReady(false);
    },
    [],
  );

  // خطأ المشغل صريحًا — قبل كده كان بيعدي صامت والفيديو أسود
  useEventListener(player, 'statusChange', ({ status, error }) => {
    if (status === 'readyToPlay') {
      setReady(true);
    } else if (status === 'error') {
      failPlayback(error?.message ?? 'unknown_player_error');
    }
  });

  // حارس الصمت: نشط وشغال بس ما وصلش readyToPlay (كودك مش
  // مدعوم/رابط ميت بيعلق من غير حدث خطأ) — بعد المهلة حالة
  // خطأ باينة بدل أسود 0:00 للأبد
  useEffect(() => {
    if (!playing || ready) return;
    const id = setTimeout(() => failPlayback('player_stalled_no_ready'), STALL_MS);
    return () => clearTimeout(id);
  }, [playing, ready, url, retryNonce, failPlayback]);

  const retry = useCallback(() => {
    setFailed(false);
    setReady(false);
    setRetryNonce((n) => n + 1);
  }, []);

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
  // videoTrackChange ما ضربش — منه النسبة والمدة، ونكمل من
  // الموضع المحفوظ لو الرجوع ده بعد فصل مصدر
  useEventListener(player, 'sourceLoad', ({ duration: d, availableVideoTracks }) => {
    if (d > 0) {
      setDuration(d);
      const saved = getFeedVideoPosition(url);
      if (saved > 1 && saved < d - 1) {
        try {
          // eslint-disable-next-line react-hooks/immutability
          player.currentTime = saved;
        } catch {
          // لسه بيجهز — هيبدأ من الأول، مش كارثة
        }
      }
    }
    applySize(availableVideoTracks[0]?.size);
  });
  const lastSaveRef = useRef(0);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const d = player.duration || 0;
    if (d > 0) {
      setDuration(d);
      setProgress(Math.min(1, currentTime / d));
      const now = Date.now();
      if (now - lastSaveRef.current > 1000) {
        lastSaveRef.current = now;
        saveFeedVideoPosition(url, currentTime);
      }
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

  const showPoster = !ready || failed || held;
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
      {showPoster && posterUri ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image
            source={{ uri: posterUri }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
        </View>
      ) : null}
      {failed && !held ? (
        <View style={styles.errorOverlay}>
          <Ionicons name="videocam-off-outline" size={30} color="#fff" />
          <Text style={styles.errorText}>
            {ar ? 'الفيديو مش بيشتغل دلوقتي' : "This video can't play right now"}
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            hitSlop={8}
            onPress={retry}
            accessibilityLabel={t('common.retry')}>
            <Ionicons name="refresh" size={16} color="#fff" />
            <Text style={styles.retryText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {speedingNow ? (
        <View style={styles.speedBadge} pointerEvents="none">
          <Text style={styles.speedText}>2x</Text>
        </View>
      ) : null}
      <View style={styles.bottomRow} pointerEvents="box-none">
        {duration > 0 ? (
          <Text style={styles.clock}>
            {formatClock(progress * duration)} / {formatClock(duration)}
          </Text>
        ) : (
          <View />
        )}
        <TouchableOpacity
          hitSlop={10}
          style={styles.muteBtn}
          onPress={() => setFeedVideoMuted(!muted)}
          accessibilityLabel={muted ? (ar ? 'تشغيل الصوت' : 'Unmute') : ar ? 'كتم الصوت' : 'Mute'}>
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
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 24,
  },
  errorText: { color: '#fff', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minHeight: 40,
  },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '800' },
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
