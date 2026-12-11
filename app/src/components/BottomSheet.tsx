// DARKLINK — شيت سفلي (BottomSheet) موحّد (إعادة تصميم 2026-12-11)
// gesture-handler + reanimated — من غير @gorhom/bottom-sheet.
// مقبض سحب فوق، السحب لتحت بيقفله، والضغط على الخلفية بيقفله.
// بيتحرك على خيط الواجهة (worklets) عشان يفضل 60fps.
/* eslint-disable react-hooks/immutability, react-hooks/refs --
   القيمة المشتركة من reanimated (useSharedValue) بتتعدّل بالتصميم من
   الـ worklets؛ قواعد الـ compiler بتعتبرها ref وحالة غير قابلة
   للتعديل، فالتحذيرات دي إيجابيات كاذبة هنا. */
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { radius, spacing } from '../theme';

export function BottomSheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const translateY = useSharedValue(600);
  const heightRef = useRef(0);
  const [mounted, setMounted] = useState(visible);
  // تعديل الحالة أثناء الرسم (نمط ريأكت المعتمد): لما visible يبقى
  // true والشيت مش مركّب، ركّبه فورًا من غير انتظار effect.
  if (visible && !mounted) {
    setMounted(true);
  }

  const animateOut = (done: () => void) => {
    translateY.value = withTiming(heightRef.current || 600, { duration: 220 }, (finished) => {
      if (finished) runOnJS(done)();
    });
  };

  useEffect(() => {
    if (visible) {
      translateY.value = withSpring(0, { damping: 28, stiffness: 320 });
    } else if (mounted) {
      animateOut(() => setMounted(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const close = () => {
    animateOut(() => onClose());
  };

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      translateY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > 120 || e.velocityY > 700) {
        runOnJS(close)();
      } else {
        translateY.value = withSpring(0, { damping: 28, stiffness: 320 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (!mounted) return null;

  return (
    <Modal transparent visible animationType="none" onRequestClose={close}>
      <View style={styles.root}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.backdrop }]}
          onPress={close}
          accessibilityLabel="close"
        />
        <GestureDetector gesture={pan}>
          <Reanimated.View
            style={[
              styles.sheet,
              { backgroundColor: colors.surface, paddingBottom: spacing.lg + insets.bottom },
              sheetStyle,
            ]}
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height;
              if (heightRef.current === 0 && h > 0) {
                heightRef.current = h;
                // أول ظهور: ابدأ من تحت الشاشة واطلع لفوق
                translateY.value = h;
                translateY.value = withSpring(0, { damping: 28, stiffness: 320 });
              } else {
                heightRef.current = h;
              }
            }}>
            <View style={[styles.handle, { backgroundColor: colors.stroke }]} />
            {children}
          </Reanimated.View>
        </GestureDetector>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopStartRadius: radius.xl,
    borderTopEndRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
});
