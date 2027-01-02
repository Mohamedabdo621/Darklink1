import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Image } from 'expo-image';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { GlassIconButton } from '../components/GlassIconButton';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fonts, spacing } from '../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { downloadMedia, fileNameFromPath } from '../lib/media/mediaDownload';
import * as ScreenCapture from 'expo-screen-capture';
import { appAlert } from '../lib/dialog';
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

/** فيديو قديم داخل العارض: عنصر نائب هادئ، بلا مشغّل. */
function ViewerVideo(_props: { url: string; active: boolean }) {
  return <VideoPlaceholder style={styles.media} />;
}

const SWIPE_THRESHOLD = 70;
const SWIPE_VELOCITY = 650;
/** سحب لتحت للخروج: مسافة أو سرعة كافية تقفل العارض */
const DISMISS_THRESHOLD = 110;
const DISMISS_VELOCITY = 800;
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
  onClose,
  onBackdrop,
  canSwipeLeft = false,
  canSwipeRight = false,
  viewOnce = false,
  onLoadState,
}: {
  item: ViewerItem;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  /** قفل العارض بعد سحبة لتحت كافية */
  onClose: () => void;
  /** عتمة الخلفية 0..1 — بتخف مع السحب لتحت */
  onBackdrop: (value: number, duration?: number) => void;
  /** فيه صورة بعدها/قبلها فعلًا — من غيرها السحب بيقاوم ويرجع مكانه
   *  (صورة واحدة في الشات كانت بتتزحلق لجنب وتعلّق على شريط أسود). */
  canSwipeLeft?: boolean;
  canSwipeRight?: boolean;
  viewOnce?: boolean;
  onLoadState?: (state: 'loading' | 'ready' | 'failed') => void;
}) {
  const { t } = useTranslation();
  const { width: SCREEN_W, height: SCREEN_H } = useWindowDimensions();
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

  const paging = useSharedValue(false);
  const closing = useSharedValue(false);
  /** قفل الاتجاه: 0 لسه، 1 أفقي (تنقل)، 2 عمودي (خروج) */
  const axis = useSharedValue(0);
  /** تصغير خفيف أثناء السحب لتحت */
  const dragScale = useSharedValue(1);

  const clampPan = (x: number, y: number, sc: number) => {
    'worklet';
    const maxX = Math.max(0, ((sc - 1) * SCREEN_W) / 2);
    const maxY = Math.max(0, ((sc - 1) * SCREEN_H) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const resetZoom = () => {
    'worklet';
    scale.value = withTiming(1);
    savedScale.value = 1;
    tx.value = withTiming(0);
    ty.value = withTiming(0);
    savedTx.value = 0;
    savedTy.value = 0;
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      const next = Math.min(MAX_ZOOM, Math.max(1, savedScale.value * e.scale));
      scale.value = next;
      const c = clampPan(tx.value, ty.value, next);
      tx.value = c.x;
      ty.value = c.y;
    })
    .onEnd(() => {
      if (scale.value <= 1.02) resetZoom();
      else {
        savedScale.value = scale.value;
        savedTx.value = tx.value;
        savedTy.value = ty.value;
      }
    });

  const springBack = () => {
    'worklet';
    tx.value = withSpring(0, { damping: 22, stiffness: 260 });
    ty.value = withSpring(0, { damping: 22, stiffness: 260 });
    dragScale.value = withSpring(1, { damping: 22, stiffness: 260 });
    onBackdrop(1, 200);
  };

  const pan = Gesture.Pan()
    // مسافة صغيرة قبل البدء عشان الدوسة المزدوجة والقرصة ما يتخانقوش،
    // وبعدين الاتجاه بيتلقفل على أول حركة واضحة (أفقي أو عمودي)
    .minDistance(12)
    .onBegin(() => {
      axis.value = 0;
    })
    .onUpdate((e) => {
      if (paging.value || closing.value) return;
      // صباعين = قرصة زوم، السحب يقف
      if (e.numberOfPointers > 1) return;
      if (scale.value > 1) {
        // الصورة مكبّرة — السحب بيحرّك الصورة نفسها جوه حدودها،
        // ومفيش خروج بالسحب لتحت وهي مكبّرة
        const c = clampPan(savedTx.value + e.translationX, savedTy.value + e.translationY, scale.value);
        tx.value = c.x;
        ty.value = c.y;
        return;
      }
      if (axis.value === 0) {
        if (Math.abs(e.translationX) > Math.abs(e.translationY) * 1.2) axis.value = 1;
        else if (Math.abs(e.translationY) > Math.abs(e.translationX) * 1.2) axis.value = 2;
        else return;
      }
      if (axis.value === 1) {
        // تنقل أفقي بين الصور: ty ثابت صفر. عند الطرف أو صورة واحدة:
        // مقاومة قوية وحد أقصى صغير، فالصورة ما تهربش لفراغ أسود.
        const dx = e.translationX;
        const canMove = dx < 0 ? canSwipeLeft : canSwipeRight;
        tx.value = canMove
          ? Math.max(-SCREEN_W, Math.min(SCREEN_W, dx))
          : Math.max(-56, Math.min(56, dx * 0.18));
        ty.value = 0;
      } else {
        // سحب عمودي: لتحت بيتبع الصباع والخلفية بتخف والصورة
        // بتصغر سنة، ولفوق مقاومة ويرجع مكانه
        const dy = e.translationY;
        tx.value = 0;
        if (dy > 0) {
          ty.value = dy;
          const progress = Math.min(1, dy / 320);
          onBackdrop(1 - progress * 0.8);
          dragScale.value = 1 - progress * 0.08;
        } else {
          ty.value = Math.max(-56, dy * 0.18);
          onBackdrop(1);
          dragScale.value = 1;
        }
      }
    })
    .onEnd((e) => {
      if (paging.value || closing.value) return;
      if (scale.value > 1) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        return;
      }
      if (axis.value === 2) {
        const dy = e.translationY;
        if (dy > DISMISS_THRESHOLD || (dy > 40 && e.velocityY > DISMISS_VELOCITY)) {
          // كمّل النزول والخلفية تختفي وبعدين اقفل
          closing.value = true;
          ty.value = withTiming(SCREEN_H, { duration: 220 }, (done) => {
            if (done) runOnJS(onClose)();
          });
          onBackdrop(0, 220);
        } else {
          springBack();
        }
        return;
      }
      const dx = e.translationX;
      const goLeft =
        canSwipeLeft && (dx < -SWIPE_THRESHOLD || (dx < -24 && e.velocityX < -SWIPE_VELOCITY));
      const goRight =
        canSwipeRight && (dx > SWIPE_THRESHOLD || (dx > 24 && e.velocityX > SWIPE_VELOCITY));
      if (axis.value === 1 && (goLeft || goRight)) {
        // كمّل الخروج بنعومة وبعدين بدّل الصورة (المكون بيتركّب من
        // الأول بمفتاح الصورة الجديدة فالزوم/الموضع بيتصفّروا)
        paging.value = true;
        tx.value = withTiming(goLeft ? -SCREEN_W : SCREEN_W, { duration: 180 }, (done) => {
          if (done) runOnJS(goLeft ? onSwipeLeft : onSwipeRight)();
        });
      } else {
        // ما وصلش للحد أو مفيش صورة في الاتجاه ده: ارجع للنص دايمًا
        springBack();
      }
    })
    .onFinalize(() => {
      // إلغاء الإيماءة (مكالمة/تنقل) ما يسيبش الصورة معلّقة
      if (!paging.value && !closing.value && scale.value <= 1 && (tx.value !== 0 || ty.value !== 0)) {
        springBack();
      }
      axis.value = 0;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(300)
    .onEnd((e) => {
      if (scale.value > 1) {
        resetZoom();
      } else {
        const target = 2.5;
        const c = clampPan(
          (SCREEN_W / 2 - e.x) * (target - 1),
          (SCREEN_H / 2 - e.y) * (target - 1),
          target,
        );
        scale.value = withTiming(target);
        savedScale.value = target;
        tx.value = withTiming(c.x);
        ty.value = withTiming(c.y);
        savedTx.value = c.x;
        savedTy.value = c.y;
      }
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value * dragScale.value },
    ],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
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
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const showDownload =
    canDownload && !!item && !itemFailed && item.type !== 'video';

  const goNext = () => setActiveIndex((cur) => Math.min(items.length - 1, cur + 1));
  const goPrev = () => setActiveIndex((cur) => Math.max(0, cur - 1));
  // عتمة الخلفية والأدوات بتخف مع السحب لتحت للخروج
  const backdrop = useSharedValue(1);
  const rootStyle = useAnimatedStyle(() => ({
    backgroundColor: `rgba(0,0,0,${backdrop.value})`,
  }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));

  /** تنزيل الصورة/الفيديو الحالي إلى المعرض (أو تحميله على الويب) */
  const onDownload = async () => {
    if (!showDownload || !item?.url) return;
    const clean = item.url.split('?')[0];
    setDownloadPct(0);
    const result = await downloadMedia(item.url, fileNameFromPath(clean), (r) =>
      setDownloadPct(Math.round(r * 100)),
    );
    setDownloadPct(null);
    if (result === 'ok') appAlert(t('common.success'), t('chat.downloaded'));
    else appAlert(t('common.error'), t('chat.downloadFailed'));
  };

  return (
    <Animated.View
      style={[styles.root, rootStyle]}
      // على الويب: منع قائمة «حفظ الصورة» بالزر الأيمن لصورة بروفايل الغير
      {...(!canDownload && Platform.OS === 'web'
        ? { onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault() }
        : {})}>
      <Animated.View style={[styles.chrome, chromeStyle]} pointerEvents="box-none">
      <GlassIconButton
        name="close"
        size={20}
        inverse
        circular
        onPress={() => router.back()}
        accessibilityLabel={t('common.close')}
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
        <View style={{ ...styles.download, bottom: insets.bottom + spacing.lg, alignItems: 'center' }}>
          <GlassIconButton
            name="download-outline"
            size={22}
            inverse
            circular
            onPress={onDownload}
            accessibilityLabel={t('misc.a11yDownload')}
          />
          {downloadPct !== null ? (
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 }}>{downloadPct}%</Text>
          ) : null}
        </View>
      ) : null}
      </Animated.View>
      {item ? (
        <ZoomStage
          key={item.url}
          item={item}
          onSwipeLeft={goNext}
          onSwipeRight={goPrev}
          onClose={() => router.back()}
          onBackdrop={(value, duration) => {
            'worklet';
            // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة للإيماءة، الكتابة من الووركلت مقصودة
            backdrop.value = duration ? withTiming(value, { duration }) : value;
          }}
          canSwipeLeft={activeIndex < items.length - 1}
          canSwipeRight={activeIndex > 0}
          viewOnce={isViewOnce}
          onLoadState={(st) => setItemFailed(st === 'failed')}
        />
      ) : (
        <View style={styles.placeholder}>
          <Ionicons name="image-outline" size={44} color="rgba(255,255,255,0.55)" />
          <Text style={styles.placeholderText}>{t('common.mediaLoadFailed')}</Text>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  chrome: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 10 },
  stage: { flex: 1, width: '100%', alignSelf: 'stretch', justifyContent: 'center', alignItems: 'center' },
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
