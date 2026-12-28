import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { GlassIconButton } from '../components/GlassIconButton';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing } from '../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { downloadMedia, fileNameFromPath } from '../lib/mediaDownload';
import * as ScreenCapture from 'expo-screen-capture';
import { appAlert } from '../lib/dialog';
import { VIDEO_ENABLED } from '../lib/featureFlags';
import { VideoPlaceholder } from '../components/VideoPlaceholder';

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

/** فيديو داخل العارض — بيتشغل لما يبقى الصورة النشطة بس */
function ViewerVideo(props: { url: string; active: boolean }) {
  // الفيديو متوقف مؤقتًا: عنصر نائب بملء العارض، بلا مشغّل.
  if (!VIDEO_ENABLED) {
    return <VideoPlaceholder style={styles.media} />;
  }
  return <ViewerVideoPlayer {...props} />;
}

function ViewerVideoPlayer({ url, active }: { url: string; active: boolean }) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = true; // شاشة كاملة: يعيد نفسه زي الريلز
  });
  React.useEffect(() => {
    if (active) player.play();
    else player.pause();
  }, [active, player]);
  return <VideoView player={player} style={styles.media} contentFit="contain" nativeControls />;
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
  onLoadState,
}: {
  item: ViewerItem;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  viewOnce?: boolean;
  onLoadState?: (state: 'loading' | 'ready' | 'failed') => void;
}) {
  const { t } = useTranslation();
  // حالة تحميل الصورة: رابط منتهٍ/شبكة فاشلة = placeholder بزر إعادة، مش سواد
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>(
    item.type === 'video' ? 'ready' : 'loading',
  );
  const [attempt, setAttempt] = useState(0);
  const report = (st: 'loading' | 'ready' | 'failed') => {
    setLoadState(st);
    onLoadState?.(st);
  };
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
        ) : loadState === 'failed' ? (
          <View style={styles.placeholder}>
            <Ionicons name="image-outline" size={44} color="rgba(255,255,255,0.55)" />
            <Text style={styles.placeholderText}>{t('common.mediaLoadFailed')}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              hitSlop={8}
              onPress={() => {
                report('loading');
                setAttempt((n) => n + 1);
              }}>
              <Text style={styles.retryText}>{t('common.retry')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Image
              key={`${item.url}#${attempt}`}
              source={{ uri: item.url }}
              style={styles.media}
              contentFit="contain"
              cachePolicy={viewOnce ? 'memory' : 'memory-disk'}
              onLoad={() => report('ready')}
              onError={() => report('failed')}
            />
            {loadState === 'loading' ? (
              <ActivityIndicator style={styles.spinner} color="#fff" />
            ) : null}
          </>
        )}
      </Animated.View>
    </GestureDetector>
  );
}

/** عارض وسائط بملء الشاشة: سحب للتنقل بين صور البوست + قرصة للزوم */
export default function MediaViewer() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { url, type, photos, index, downloadable, viewOnce } = useLocalSearchParams<{
    url: string;
    type: string;
    photos: string;
    index: string;
    downloadable: string;
    viewOnce: string;
  }>();
  // مرة واحدة: لا تحميل ولا حفظ ولا لقطة شاشة أثناء العرض
  const isViewOnce = viewOnce === '1';
  // صورة بروفايل شخص تاني: العرض مسموح والتحميل ممنوع (downloadable=0)
  const canDownload = downloadable !== '0' && !isViewOnce;
  React.useEffect(() => {
    if (!isViewOnce) return;
    void ScreenCapture.preventScreenCaptureAsync('darklink-view-once').catch(() => {});
    return () => {
      void ScreenCapture.allowScreenCaptureAsync('darklink-view-once').catch(() => {});
    };
  }, [isViewOnce]);
  const items = useMemo(() => parseItems({ url, type, photos }), [url, type, photos]);
  const startIndex = useMemo(() => {
    const parsed = parseInt(index ?? '', 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(items.length - 1, parsed));
  }, [index, items.length]);
  const [activeIndex, setActiveIndex] = useState(startIndex);
  const item = items[activeIndex] ?? null;
  // أثناء تعطيل الفيديو لا زر تحميل لعنصر فيديو قديم
  const [itemFailed, setItemFailed] = useState(false);
  const showDownload =
    canDownload && !!item && !itemFailed && (VIDEO_ENABLED || item.type !== 'video');

  const goNext = () => setActiveIndex((cur) => Math.min(items.length - 1, cur + 1));
  const goPrev = () => setActiveIndex((cur) => Math.max(0, cur - 1));

  /** تنزيل الصورة/الفيديو الحالي إلى المعرض (أو تحميله على الويب) */
  const onDownload = async () => {
    if (!showDownload || !item?.url) return;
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
      {showDownload ? (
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
        <ZoomStage
          key={item.url}
          item={item}
          onSwipeLeft={goNext}
          onSwipeRight={goPrev}
          viewOnce={isViewOnce}
          onLoadState={(st) => setItemFailed(st === 'failed')}
        />
      ) : (
        <View style={styles.placeholder}>
          <Ionicons name="image-outline" size={44} color="rgba(255,255,255,0.55)" />
          <Text style={styles.placeholderText}>{t('common.mediaLoadFailed')}</Text>
        </View>
      )}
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
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  placeholderText: { color: 'rgba(255,255,255,0.75)', fontSize: fonts.sizes.md },
  retryBtn: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  retryText: { color: '#fff', fontWeight: '700', fontSize: fonts.sizes.sm },
  spinner: { position: 'absolute', alignSelf: 'center', top: '48%' },
  download: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 10,
  },
});
