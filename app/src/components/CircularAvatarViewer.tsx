// DARKLINK — عارض صورة الملف المدورة
//
// دوسة صورة البروفايل المدورة في أي ملف (ملفك وملف غيرك)
// تفتحها دائرة كاملة في نص الشاشة. السحب لتحت بيحرّك
// الصورة مع الصباع والخلفية السودا بتخف تدريجيًا فالبروفايل
// اللي وراها يبان؛ لو السحبة عدّت الحد العارض يقفل، ولو
// أقل الصورة ترجع مكانها بنابض. القرصة والدوسة المزدوجة
// للزوم، وهي مكبّرة السحب بيحرّك الصورة بدل الخروج.
// الإغلاق كمان بالدوس بره الدائرة أو ✕ أو زر الرجوع.
// صورة الغير بلا زر تحميل وبلا قائمة حفظ على الويب؛
// صورتك انت زر التحميل بتاعها باقي تحت الدائرة.
import React, { useState } from 'react';
import {
  Modal,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { AvatarInitial } from './Avatar';
import { GlassIconButton } from './GlassIconButton';
import { appAlert } from '../lib/dialog';
import { downloadMedia, fileNameFromPath } from '../lib/media/mediaDownload';
import { spacing } from '../theme';

/** سحب لتحت للخروج: مسافة أو سرعة كافية تقفل العارض */
const DISMISS_THRESHOLD = 110;
const DISMISS_VELOCITY = 800;
const MAX_ZOOM = 4;

type ViewerProps = {
  uri: string;
  name?: string | null;
  downloadable?: boolean;
  onClose: () => void;
};

/**
 * محتوى العارض نفسه — بيتركّب من الأول مع كل فتح (المودال
 * الشفاف بيخلي البروفايل وراه باين لما الخلفية تخف)، فحالة
 * الزوم والسحب بترجع لوضعها الطبيعي تلقائيًا.
 */
function CircularAvatarViewerContent({
  uri,
  name,
  downloadable = false,
  onClose,
}: ViewerProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // دائرة كاملة بأكبر مقاس يسيب هامش دوس بره حوالينها
  const circleSize = Math.max(
    0,
    Math.min(Math.min(width, height) - 32, 520),
  );
  // رابط موقّع منتهي: دائرة الحرف الأول بدل دائرة فاضية
  const [imgError, setImgError] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);

  const backdrop = useSharedValue(1);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const dragScale = useSharedValue(1);
  const closing = useSharedValue(false);

  const clampPan = (x: number, y: number, sc: number) => {
    'worklet';
    const max = Math.max(0, ((sc - 1) * circleSize) / 2);
    return {
      x: Math.max(-max, Math.min(max, x)),
      y: Math.max(-max, Math.min(max, y)),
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

  const closeAnimated = () => {
    'worklet';
    if (closing.value) return;
    closing.value = true;
    backdrop.value = withTiming(0, { duration: 200 });
    ty.value = withTiming(Math.max(ty.value, 0) + height * 0.45, { duration: 220 }, (done) => {
      if (done) runOnJS(onClose)();
    });
  };

  const springBack = () => {
    'worklet';
    tx.value = withSpring(0, { damping: 22, stiffness: 260 });
    ty.value = withSpring(0, { damping: 22, stiffness: 260 });
    dragScale.value = withSpring(1, { damping: 22, stiffness: 260 });
    backdrop.value = withTiming(1, { duration: 200 });
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      if (closing.value) return;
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

  const pan = Gesture.Pan()
    // مسافة صغيرة قبل البدء عشان الدوسة المزدوجة والقرصة ما يتخانقوش
    .minDistance(10)
    .onUpdate((e) => {
      if (closing.value) return;
      // صباعين = قرصة زوم، السحب يقف
      if (e.numberOfPointers > 1) return;
      if (scale.value > 1) {
        // الصورة مكبّرة — السحب بيحرّكها جوه حدودها، ومفيش خروج
        const c = clampPan(
          savedTx.value + e.translationX,
          savedTy.value + e.translationY,
          scale.value,
        );
        tx.value = c.x;
        ty.value = c.y;
        return;
      }
      // الحجم الطبيعي: الصورة بتتبع الصباع لتحت والخلفية بتخف
      // فالبروفايل وراها يبان، وبتصغر سنة كل ما تنزل
      const dy = e.translationY;
      tx.value = e.translationX * 0.35;
      if (dy > 0) {
        ty.value = dy;
        const progress = Math.min(1, dy / 320);
        backdrop.value = 1 - progress * 0.85;
        dragScale.value = 1 - progress * 0.08;
      } else {
        // لفوق مقاومة ويرجع مكانه
        ty.value = Math.max(-56, dy * 0.18);
        backdrop.value = 1;
        dragScale.value = 1;
      }
    })
    .onEnd((e) => {
      if (closing.value) return;
      if (scale.value > 1) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        return;
      }
      const dy = e.translationY;
      if (dy > DISMISS_THRESHOLD || (dy > 40 && e.velocityY > DISMISS_VELOCITY)) {
        closeAnimated();
      } else {
        springBack();
      }
    })
    .onFinalize(() => {
      // إلغاء الإيماءة (مكالمة/تنقل) ما يسيبش الصورة معلّقة
      if (!closing.value && scale.value <= 1 && (tx.value !== 0 || ty.value !== 0)) {
        springBack();
      }
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(300)
    .maxDelay(250)
    .onEnd((e) => {
      if (closing.value) return;
      if (scale.value > 1) {
        resetZoom();
      } else {
        const target = 2.5;
        const c = clampPan(
          (width / 2 - e.x) * (target - 1),
          (height / 2 - e.y) * (target - 1),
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

  // دوسة بره الدائرة تقفل، والدوسة عليها نفسها لأ
  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .maxDuration(300)
    .onEnd((e) => {
      if (closing.value || scale.value > 1) return;
      const dx = e.x - width / 2;
      const dy = e.y - height / 2;
      if (Math.sqrt(dx * dx + dy * dy) > circleSize / 2) closeAnimated();
    });

  const backdropStyle = useAnimatedStyle(() => ({
    backgroundColor: `rgba(0,0,0,${backdrop.value})`,
  }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));
  const imageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value * dragScale.value },
    ],
  }));

  const onDownload = async () => {
    if (!downloadable) return;
    const clean = uri.split('?')[0];
    setDownloadPct(0);
    const result = await downloadMedia(uri, fileNameFromPath(clean), (r) =>
      setDownloadPct(Math.round(r * 100)),
    );
    setDownloadPct(null);
    if (result === 'ok') appAlert(t('common.success'), t('chat.downloaded'));
    else appAlert(t('common.error'), t('chat.downloadFailed'));
  };

  return (
    <GestureHandlerRootView style={styles.flex}>
      <Animated.View
        style={[styles.root, backdropStyle]}
        // على الويب: منع قائمة «حفظ الصورة» لصورة بروفايل الغير
        {...(!downloadable && Platform.OS === 'web'
          ? {
              onContextMenu: (e: { preventDefault: () => void }) =>
                e.preventDefault(),
            }
          : {})}>
        <GestureDetector
          gesture={Gesture.Simultaneous(
            pinch,
            pan,
            Gesture.Exclusive(doubleTap, singleTap),
          )}>
          <Animated.View style={styles.stage} accessibilityRole="image">
            <Animated.View style={imageStyle}>
              {!imgError ? (
                <Image
                  source={{ uri }}
                  style={{
                    width: circleSize,
                    height: circleSize,
                    borderRadius: circleSize / 2,
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.18)',
                  }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  recyclingKey={uri}
                  onError={() => setImgError(true)}
                />
              ) : (
                <AvatarInitial name={name} size={circleSize} />
              )}
            </Animated.View>
          </Animated.View>
        </GestureDetector>
        <Animated.View style={[styles.chrome, chromeStyle]} pointerEvents="box-none">
          <View
            style={[
              styles.close,
              { top: insets.top + spacing.sm, end: spacing.md },
            ]}>
            <GlassIconButton
              name="close"
              size={20}
              inverse
              circular
              // نفس خروج السحب: الخلفية تخف والصورة تنزل
              onPress={() => runOnUI(closeAnimated)()}
              accessibilityLabel={t('common.close')}
            />
          </View>
          {downloadable ? (
            <View
              style={[
                styles.download,
                { bottom: insets.bottom + spacing.lg },
              ]}>
              <GlassIconButton
                name="download-outline"
                size={22}
                inverse
                circular
                onPress={() => void onDownload()}
                accessibilityLabel={t('misc.a11yDownload')}
              />
              {downloadPct !== null ? (
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4, textAlign: 'center' }}>{downloadPct}%</Text>
              ) : null}
            </View>
          ) : null}
        </Animated.View>
      </Animated.View>
    </GestureHandlerRootView>
  );
}

export function CircularAvatarViewer({
  uri,
  name,
  visible,
  downloadable = false,
  onClose,
}: {
  uri: string | null;
  name?: string | null;
  visible: boolean;
  /** صورتك انت بس — صورة الغير ممنوع تحميلها */
  downloadable?: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible && !!uri}
      // شفاف عشان البروفايل وراه يبان لما الخلفية تخف مع السحب
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}>
      {visible && uri ? (
        <CircularAvatarViewerContent
          key={uri}
          uri={uri}
          name={name}
          downloadable={downloadable}
          onClose={onClose}
        />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1 },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  close: { position: 'absolute', zIndex: 10 },
  download: { position: 'absolute', alignSelf: 'center', zIndex: 10 },
});
