import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, StyleSheet, Text, View } from 'react-native';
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
import { spacing } from '../theme';
import { downloadMedia, fileNameFromPath } from '../lib/mediaDownload';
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

/** فيديو داخل العارض — بيتشغل لما يبقى الصورة النشطة بس */
function ViewerVideo({ url, active }: { url: string; active: boolean }) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = false;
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
 * مرحلة العرض لصورة واحدة: قرصة للزوم + دبل-تاب للزوم 1×/2× +
 * سحب للتنقل بين الصور + سحبة لتحت بتقفل العارض (البند 44).
 * مكون مستقل وبيتركّب من الأول (key) مع كل صورة، فالزوم بيرجع
 * لوضعه الطبيعي تلقائيًا لما الصورة تتغير — من غير useEffect
 * يلمس القيم المشتركة.
 */
function ZoomStage({
  item,
  onSwipeLeft,
  onSwipeRight,
  onClose,
}: {
  item: ViewerItem;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  onClose: () => void;
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  // البند 44: دبل-تاب بيبدّل الزوم بين 1× و 2×
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1.5) {
        scale.value = withTiming(1);
        savedScale.value = 1;
        tx.value = withTiming(0);
        ty.value = withTiming(0);
        savedTx.value = 0;
        savedTy.value = 0;
      } else {
        scale.value = withTiming(2);
        savedScale.value = 2;
      }
    });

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
        // الصورة بحجمها الطبيعي — السحب بيسحبها لصورة تانية،
        // والسحبة لتحت بتمشي مع الصباع لحد ما تقفل
        tx.value = e.translationX;
        ty.value = Math.max(0, e.translationY);
      }
    })
    .onEnd((e) => {
      if (scale.value > 1) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        return;
      }
      // سحبة لتحت بتقفل العارض (البند 44)
      if (e.translationY > 120 && Math.abs(e.translationY) > Math.abs(e.translationX)) {
        runOnJS(onClose)();
        return;
      }
      if (e.translationX < -SWIPE_THRESHOLD) runOnJS(onSwipeLeft)();
      else if (e.translationX > SWIPE_THRESHOLD) runOnJS(onSwipeRight)();
      else {
        tx.value = withTiming(0);
        ty.value = withTiming(0);
      }
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
      <Animated.View style={[styles.stage, animatedStyle]}>
        {item.type === 'video' ? (
          <ViewerVideo key={item.url} url={item.url} active />
        ) : (
          <Image
            source={{ uri: item.url }}
            style={styles.media}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        )}
      </Animated.View>
    </GestureDetector>
  );
}

/** عارض وسائط بملء الشاشة: سحب للتنقل بين صور البوست + قرصة للزوم */
export default function MediaViewer() {
  const { t } = useTranslation();
  // بند 19: source='profile' (صورة بروفايل) → مفيش زر تنزيل خالص؛
  // أي قيمة تانية (صور الشات) → التنزيل زي ما هو.
  const { url, type, photos, index, source } = useLocalSearchParams<{
    url: string;
    type: string;
    photos: string;
    index: string;
    source: string;
  }>();
  const isProfilePhoto = source === 'profile';
  const items = useMemo(() => parseItems({ url, type, photos }), [url, type, photos]);
  const startIndex = useMemo(() => {
    const parsed = parseInt(index ?? '', 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(items.length - 1, parsed));
  }, [index, items.length]);
  const [activeIndex, setActiveIndex] = useState(startIndex);
  const [downloading, setDownloading] = useState(false);
  const item = items[activeIndex] ?? null;

  const goNext = () => setActiveIndex((cur) => Math.min(items.length - 1, cur + 1));
  const goPrev = () => setActiveIndex((cur) => Math.max(0, cur - 1));

  /** تنزيل الصورة/الفيديو الحالي إلى المعرض (أو تحميله على الويب) —
   *  البند 45: الزرار بيبقى مشغول (سبينر) لحد ما التنزيل يخلص. */
  const onDownload = async () => {
    if (!item?.url || downloading) return;
    setDownloading(true);
    try {
      const clean = item.url.split('?')[0];
      const result = await downloadMedia(item.url, fileNameFromPath(clean));
      if (result === 'ok') appAlert('✓', t('chat.downloaded'));
      else appAlert(t('common.error'), t('chat.downloadFailed'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <View style={styles.root}>
      <GlassIconButton
        name="close"
        size={20}
        inverse
        circular
        onPress={() => router.back()}
        style={styles.close}
      />
      {items.length > 1 ? (
        <View style={styles.counter}>
          <Text style={styles.counterText}>
            {activeIndex + 1} / {items.length}
          </Text>
        </View>
      ) : null}
      {!isProfilePhoto ? (
        downloading ? (
          <View style={[styles.download, styles.downloadBusy]}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : (
          <GlassIconButton
            name="download-outline"
            size={22}
            inverse
            circular
            onPress={onDownload}
            style={styles.download}
          />
        )
      ) : null}
      {item ? (
        <ZoomStage
          key={item.url}
          item={item}
          onSwipeLeft={goNext}
          onSwipeRight={goPrev}
          onClose={() => router.back()}
        />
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
    top: 48,
    end: spacing.md,
    zIndex: 10,
  },
  counter: {
    position: 'absolute',
    top: 56,
    alignSelf: 'center',
    zIndex: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  counterText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  download: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
    zIndex: 10,
  },
  downloadBusy: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
