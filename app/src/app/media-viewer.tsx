import React, { useMemo, useState } from 'react';
import { Dimensions, Platform, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { GlassIconButton } from '../components/GlassIconButton';
import { fonts, spacing } from '../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { downloadMedia, fileNameFromPath } from '../lib/mediaDownload';
import { readMediaViewer } from '../lib/mediaViewerHandoff';
import { VideoErrorOverlay } from '../components/VideoErrorOverlay';
import { recordLastVideoError } from '../lib/videoProcess';
import * as ScreenCapture from 'expo-screen-capture';
import { appAlert } from '../lib/dialog';

type ViewerItem = { url: string; type: string };

/** بارامترات: photos (JSON لقائمة {url,type}) + index للبوستات،
 *  أو url + type للاستدعاءات القديمة (صورة/فيديو واحدة). */
function parseItems(params: { url?: string; type?: string; photos?: string }): ViewerItem[] {
  if (params.photos) {
    try {
      const arr: unknown = JSON.parse(params.photos);
      if (Array.isArray(arr)) {
        const items = (arr as unknown[])
          .filter(
            (it): it is ViewerItem =>
              !!it &&
              typeof it === 'object' &&
              typeof (it as ViewerItem).url === 'string' &&
              (it as ViewerItem).url.length > 0,
          )
          .map((it) => ({
            url: it.url,
            type: it.type === 'video' ? 'video' : 'image',
          }));
        if (items.length > 0) return items;
      }
    } catch {
      // نرجع للصورة الواحدة
    }
  }
  if (params.url) {
    return [{ url: params.url, type: params.type === 'video' ? 'video' : 'image' }];
  }
  return [];
}

/** صمت المشغل النشط من غير readyToPlay أطول من كده = خطأ باين
 *  (نفس حارس ReelVideo) بدل شاشة سودا صامتة. */
const PLAYER_STALL_MS = 12_000;

/** فيديو داخل العارض — بيتشغل لما يبقى الصورة النشطة بس.
 *  خطأ المشغل ما بيعديش صامت: حالة خطأ + حاول تاني (إعادة تحميل
 *  نفس المصدر) + تسجيل، من غير ما الرابط يتحط في التسجيل. */
function ViewerVideo({ url, active }: { url: string; active: boolean }) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = true; // شاشة كاملة: يعيد نفسه زي الريلز
  });
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const fail = React.useCallback((message: string) => {
    setFailed((prev) => {
      if (!prev) {
        recordLastVideoError(new Error(`media_viewer_playback_error: ${message}`), 'playback');
      }
      return true;
    });
    setReady(false);
  }, []);
  useEventListener(player, 'statusChange', ({ status, error }) => {
    if (status === 'readyToPlay') setReady(true);
    else if (status === 'error') fail(error?.message ?? 'unknown_player_error');
  });
  React.useEffect(() => {
    if (!active || ready || failed) return;
    const id = setTimeout(() => fail('player_stalled_no_ready'), PLAYER_STALL_MS);
    return () => clearTimeout(id);
  }, [active, ready, failed, url, retryNonce, fail]);
  React.useEffect(() => {
    try {
      if (active && !failed) player.play();
      else player.pause();
    } catch {
      // المشغل اتفك — تجاهل
    }
  }, [active, failed, player]);
  const retry = React.useCallback(() => {
    // حالة الخطأ بتفضل باينة لحد ما المصدر يتبدل فعلًا — مسحها قبل
    // كده بيشغّل المصدر الفاشل نفسه ويرجع الخطأ فورًا
    setReady(false);
    setRetryNonce((n) => n + 1);
    player
      .replaceAsync(url)
      .then(() => {
        setFailed(false);
        try {
          player.loop = true;
          if (active) player.play();
        } catch {
          // المشغل اتفك — تجاهل
        }
      })
      .catch((e: unknown) => {
        recordLastVideoError(
          new Error(
            `media_viewer_playback_error: retry_failed ${e instanceof Error ? e.message : ''}`,
          ),
          'playback',
        );
        setFailed(true);
      });
  }, [active, player, url]);
  return (
    <View style={styles.media}>
      <VideoView player={player} style={styles.media} contentFit="contain" nativeControls />
      {failed ? <VideoErrorOverlay onRetry={retry} /> : null}
    </View>
  );
}

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const SWIPE_THRESHOLD = 80;
const MAX_ZOOM = 4;

/**
 * مرحلة العرض لصورة واحدة: قرصة للزوم + سحب للتنقل بين الصور.
 * مكون مستقل وبيتركّب من الأول (key) مع كل صورة، فالزوم بيرجع
 * لوضعه الطبيعي تلقائيًا لما الصورة تتغير — من غير useEffect
 * يلمس القيم المشتركة.
 */
function ZoomStage({
  item,
  onSwipeLeft,
  onSwipeRight,
  viewOnce = false,
}: {
  item: ViewerItem;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  viewOnce?: boolean;
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(MAX_ZOOM, Math.max(1, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value <= 1.02) {
        scale.value = withTiming(1);
        savedScale.value = 1;
        tx.value = withTiming(0);
        ty.value = withTiming(0);
        savedTx.value = 0;
        savedTy.value = 0;
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value > 1) {
        // الصورة مكبّرة — السحب بيحرّك الصورة نفسها
        const maxX = ((scale.value - 1) * SCREEN_W) / 2;
        const maxY = ((scale.value - 1) * SCREEN_H) / 2;
        tx.value = Math.max(-maxX, Math.min(maxX, savedTx.value + e.translationX));
        ty.value = Math.max(-maxY, Math.min(maxY, savedTy.value + e.translationY));
      } else {
        // الصورة بحجمها الطبيعي — السحب بيسحبها لصورة تانية
        tx.value = e.translationX;
      }
    })
    .onEnd((e) => {
      if (scale.value > 1) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        return;
      }
      if (e.translationX < -SWIPE_THRESHOLD) runOnJS(onSwipeLeft)();
      else if (e.translationX > SWIPE_THRESHOLD) runOnJS(onSwipeRight)();
      else tx.value = withTiming(0);
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan)}>
      <Animated.View style={[styles.stage, animatedStyle]}>
        {item.type === 'video' ? (
          <ViewerVideo key={item.url} url={item.url} active />
        ) : (
          <Image
            source={{ uri: item.url }}
            style={styles.media}
            contentFit="contain"
            cachePolicy={viewOnce ? 'memory' : 'memory-disk'}
          />
        )}
      </Animated.View>
    </GestureDetector>
  );
}

/** عارض وسائط بملء الشاشة: سحب للتنقل بين صور البوست + قرصة للزوم */
export default function MediaViewer() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { url, type, photos, index, downloadable, viewOnce, h } = useLocalSearchParams<{
    url: string;
    type: string;
    photos: string;
    index: string;
    downloadable: string;
    viewOnce: string;
    /** رمز تسليم في الذاكرة (lib/mediaViewerHandoff) — الطريق المفضّل:
     *  مفيش روابط موقّعة في باراميترات التنقل. */
    h: string;
  }>();
  const handoff = useMemo(() => readMediaViewer(h), [h]);
  // مرة واحدة: لا تحميل ولا حفظ ولا لقطة شاشة أثناء العرض
  const isViewOnce = handoff ? handoff.viewOnce : viewOnce === '1';
  // صورة بروفايل شخص تاني: العرض مسموح والتحميل ممنوع — القرار بييجي
  // مع التسليم/الباراميتر من المستدعي حسب الخصوصية، والعارض بيحترمه
  // (زر التحميل بيختفي والتنزيل نفسه مقفول). فرضه على الخادم قرار منفصل.
  const canDownload = handoff
    ? handoff.downloadable && !isViewOnce
    : downloadable !== '0' && !isViewOnce;
  React.useEffect(() => {
    if (!isViewOnce) return;
    void ScreenCapture.preventScreenCaptureAsync('darklink-view-once').catch(() => {});
    return () => {
      void ScreenCapture.allowScreenCaptureAsync('darklink-view-once').catch(() => {});
    };
  }, [isViewOnce]);
  const items = useMemo(
    () =>
      handoff
        ? handoff.items.map((it) => ({
            url: it.url,
            type: it.type === 'video' ? 'video' : 'image',
          }))
        : parseItems({ url, type, photos }),
    [handoff, url, type, photos],
  );
  const startIndex = useMemo(() => {
    const parsed = handoff ? handoff.index : parseInt(index ?? '', 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(items.length - 1, parsed));
  }, [handoff, index, items.length]);
  const [activeIndex, setActiveIndex] = useState(startIndex);
  const item = items[activeIndex] ?? null;

  const goNext = () => setActiveIndex((cur) => Math.min(items.length - 1, cur + 1));
  const goPrev = () => setActiveIndex((cur) => Math.max(0, cur - 1));

  /** تنزيل الصورة/الفيديو الحالي إلى المعرض (أو تحميله على الويب) */
  const onDownload = async () => {
    if (!canDownload || !item?.url) return;
    const clean = item.url.split('?')[0];
    const result = await downloadMedia(item.url, fileNameFromPath(clean));
    if (result === 'ok') appAlert(t('common.success'), t('chat.downloaded'));
    else appAlert(t('common.error'), t('chat.downloadFailed'));
  };

  return (
    <View
      style={styles.root}
      // على الويب: منع قائمة «حفظ الصورة» بالزر الأيمن لصورة بروفايل الغير
      {...(!canDownload && Platform.OS === 'web'
        ? { onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault() }
        : {})}>
      <GlassIconButton
        name="close"
        size={20}
        inverse
        circular
        onPress={() => router.back()}
        style={{ ...styles.close, top: insets.top + spacing.sm }}
      />
      {items.length > 1 ? (
        <View style={[styles.counter, { top: insets.top + spacing.md }]}>
          <Text style={styles.counterText}>
            {activeIndex + 1} / {items.length}
          </Text>
        </View>
      ) : null}
      {canDownload ? (
        <GlassIconButton
          name="download-outline"
          size={22}
          inverse
          circular
          onPress={onDownload}
          style={{ ...styles.download, bottom: insets.bottom + spacing.lg }}
        />
      ) : null}
      {item ? (
        <ZoomStage key={item.url} item={item} onSwipeLeft={goNext} onSwipeRight={goPrev} viewOnce={isViewOnce} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  stage: { flex: 1, justifyContent: 'center' },
  media: { width: '100%', height: '100%' },
  close: {
    position: 'absolute',
    end: spacing.md,
    zIndex: 10,
  },
  counter: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  counterText: { color: '#fff', fontSize: fonts.sizes.sm, fontWeight: '700' },
  download: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 10,
  },
});
