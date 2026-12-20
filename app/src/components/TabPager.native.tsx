import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { Keyboard, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import type { TabPagerHandle, TabPagerProps } from './TabPager';
import {
  PAGER_DIRECTION_LOCK_DISTANCE,
  PAGER_DIRECTION_LOCK_RATIO,
  PAGER_EDGE_RESISTANCE,
  PAGER_FLING_VELOCITY,
} from '../lib/tabPagerDirection';

// DARKLINK — pager التبويبات الأربعة على الناتيف (بند 2026-12-20/1)
//
// ليه مخصص مش react-native-pager-view: الـ pager الناتيف ما
// بيتيحش قفل اتجاه اللمسة بالعتبة المعتمدة، فالتمرير العمودي
// بميلة جانبية كان بيبدّل التبويب. هنا الإيماءة بتتفعّل يدويًا
// (manualActivation) بس لما الاتجاه يتقفل أفقيًا مبكرًا:
//   |dx| ≥ 24 و |dx| > 1.73 × |dy|
// غير كده الإيماءة بتفشل لباقي اللمسة: الضغطة العادية والتمرير
// العمودي ما يتلمسوش خالص (الصفحات ما بتتحركش مليمتر).
//
// تحذيرات تاريخية ملتزم بيها حرفيًا:
// - ممنوع استدعاء أي دالة JS عادية من جوه worklet (كراش أي
//   ضغطة سابقًا). كل حسابات الـ worklets inline تحت، والعبور
//   لخيط JS بس بـ runOnJS لدوال ثابتة معرّفة بره الإيماءة.
//   نفس المنطق نقي ومختبَر في lib/tabPagerDirection.ts — أي
//   تعديل هناك ينعكس هنا والعكس.
// - ممنوع إزاحة الصفحات بـ left/right: في RTL بتتبدّل فالصفحات
//   بتطلع سوداء/بره الشاشة. كل صفحة مثبّتة ملء الحاوية
//   (start: 0 + عرض 100%) وإزاحتها transform فيزيائي بس:
//   translateX = اتجاه × (رقم الصفحة − التقدّم) × العرض،
//   الاتجاه ‎-1 في العربي (الصفحة التالية على الشمال، السحب
//   يمين يجيبها) و ‎+1 في الإنجليزي.

function PagerPage({
  index,
  progress,
  pageWidth,
  rtl,
  isCurrent,
  children,
}: {
  index: number;
  progress: SharedValue<number>;
  pageWidth: SharedValue<number>;
  rtl: boolean;
  isCurrent: boolean;
  children: React.ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          (rtl ? -1 : 1) * (index - progress.value) * pageWidth.value,
      },
    ],
  }));
  return (
    <Reanimated.View
      // الصفحة الحالية بس تستقبل لمس وقارئ شاشة؛ الجيران باينين
      // أثناء السحبة بس ما يسرقوش ضغطة ولا تمرير.
      pointerEvents={isCurrent ? 'auto' : 'none'}
      accessibilityElementsHidden={!isCurrent}
      importantForAccessibility={
        isCurrent ? 'auto' : 'no-hide-descendants'
      }
      style={[
        {
          position: 'absolute',
          top: 0,
          bottom: 0,
          start: 0,
          width: '100%',
          zIndex: isCurrent ? 1 : 0,
        },
        animatedStyle,
      ]}>
      {children}
    </Reanimated.View>
  );
}

const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  { initialPage, rtl, scrollEnabled, onPageProgress, onPageSelected, children },
  ref,
) {
  const count = children.length;
  const maxPage = Math.max(0, count - 1);
  // initialPage للتركيب الأول بس (زي الـ pager الناتيف): تبديل
  // المسار أثناء التركيب بييجي من setPage في الـ layout.
  const [currentPage, setCurrentPage] = useState(() =>
    Math.min(Math.max(initialPage, 0), maxPage),
  );
  const progress = useSharedValue(
    Math.min(Math.max(initialPage, 0), maxPage),
  );
  const pageWidth = useSharedValue(0);
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const activationDx = useSharedValue(0);
  const dragStartProgress = useSharedValue(0);
  const dragActivated = useSharedValue(false);
  const dragSettled = useSharedValue(false);

  // دوال JS ثابتة — الـ worklets بتناديها بـ runOnJS بس، عمرها
  // ما بتتنادى مباشرة من جوه worklet.
  const reportProgress = useCallback(
    (value: number) => onPageProgress(value),
    [onPageProgress],
  );
  const reportSelected = useCallback(
    (index: number) => {
      setCurrentPage(index);
      onPageSelected(index);
    },
    [onPageSelected],
  );
  const dismissKeyboard = useCallback(() => {
    Keyboard.dismiss();
  }, []);

  // الكبسولة في الشريط مربوطة بالتقدّم المستمر: أي تغيير
  // (سحب/استقرار/setPage) بيتبعت للـ layout مقصوصًا 0..آخر.
  useAnimatedReaction(
    () => progress.value,
    (current, previous) => {
      if (previous === null || Math.abs(current - previous) > 0.0005) {
        runOnJS(reportProgress)(
          Math.min(Math.max(current, 0), maxPage),
        );
      }
    },
    [reportProgress, maxPage],
  );

  // تنقّل برمجي (ضغطة تبويب/رابط خارجي) على خيط JS: صاحب
  // الطلب مسؤول عن المسار، فمفيش onPageSelected من هنا —
  // دي بتتبعت بس لما سحبة تستقر على صفحة.
  const setPageFromJs = useCallback(
    (index: number, animated: boolean) => {
      const target = Math.min(Math.max(Math.round(index), 0), maxPage);
      setCurrentPage(target);
      /* eslint-disable react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها */
      if (animated) {
        progress.value = withTiming(target, { duration: 340 });
      } else {
        cancelAnimation(progress);
        progress.value = target;
      }
      /* eslint-enable react-hooks/immutability */
    },
    [maxPage, progress],
  );
  useImperativeHandle(ref, () => ({
    setPage: (index: number) => setPageFromJs(index, true),
    setPageWithoutAnimation: (index: number) =>
      setPageFromJs(index, false),
  }));

  /* eslint-disable react-hooks/immutability -- قيم مشتركة للإيماءة، الكتابة من الـ worklets مقصودة (نفس نمط TabSwipe) */
  const pan = useMemo(
    () =>
      Gesture.Pan()
        // كاروسيل صور ماسك السحبة = الإيماءة واقفة تمامًا
        // (scrollEnabled من الـ layout)، والضغطات والتمرير جوه
        // الصفحة يعدّوا عادي.
        .enabled(scrollEnabled)
        .manualActivation(true)
        .maxPointers(1)
        .onTouchesDown((e) => {
          if (dragActivated.value || e.numberOfTouches > 1) return;
          const touch = e.allTouches[0];
          if (!touch) return;
          touchStartX.value = touch.absoluteX;
          touchStartY.value = touch.absoluteY;
          activationDx.value = 0;
          dragSettled.value = false;
        })
        .onTouchesMove((e, stateManager) => {
          // قفل الاتجاه المبكر — حساب inline بس (مرآة
          // decidePagerDirection في lib/tabPagerDirection.ts).
          if (dragActivated.value) return;
          if (e.numberOfTouches > 1) {
            stateManager.fail();
            return;
          }
          const touch = e.allTouches[0];
          if (!touch) return;
          const dx = touch.absoluteX - touchStartX.value;
          const dy = touch.absoluteY - touchStartY.value;
          const absX = Math.abs(dx);
          const absY = Math.abs(dy);
          if (absX >= PAGER_DIRECTION_LOCK_DISTANCE) {
            if (absX > PAGER_DIRECTION_LOCK_RATIO * absY) {
              activationDx.value = dx;
              stateManager.activate();
            } else {
              // ميلة جانبية في تمرير عمودي: اللمسة دي عمودية
              // لباقي عمرها، مهما مال الإصبع بعد كده.
              stateManager.fail();
            }
          } else if (absY >= PAGER_DIRECTION_LOCK_DISTANCE) {
            stateManager.fail();
          }
          // غير كده pending: ما لمسناش حاجة لسه.
        })
        .onStart(() => {
          dragActivated.value = true;
          dragSettled.value = false;
          cancelAnimation(progress);
          dragStartProgress.value = progress.value;
          // زي keyboardDismissMode="on-drag" في الـ pager القديم
          runOnJS(dismissKeyboard)();
        })
        .onUpdate((e) => {
          // مرآة dragPagerProgress: خصم إزاحة لحظة القفل عشان
          // الصفحة ما تنطّش، ومقاومة بعد الطرفين.
          const width = pageWidth.value;
          if (width <= 0) return;
          const effectiveDx = e.translationX - activationDx.value;
          const raw = rtl
            ? dragStartProgress.value + effectiveDx / width
            : dragStartProgress.value - effectiveDx / width;
          if (raw < 0) {
            progress.value = raw * PAGER_EDGE_RESISTANCE;
          } else if (raw > maxPage) {
            progress.value =
              maxPage + (raw - maxPage) * PAGER_EDGE_RESISTANCE;
          } else {
            progress.value = raw;
          }
        })
        .onEnd((e) => {
          if (dragSettled.value) return;
          dragSettled.value = true;
          // مرآة settlePagerTarget: فلينج = صفحة في اتجاهه،
          // غير كده أقرب صفحة، وبحد أقصى نقلة واحدة.
          const width = pageWidth.value;
          const base = Math.round(dragStartProgress.value);
          let target = Math.round(progress.value);
          if (width > 0 && Math.abs(e.velocityX) >= PAGER_FLING_VELOCITY) {
            const logicalVelocityX = rtl ? e.velocityX : -e.velocityX;
            target =
              logicalVelocityX > 0
                ? Math.floor(progress.value) + 1
                : Math.ceil(progress.value) - 1;
          }
          target = Math.min(
            Math.max(target, base - 1, 0),
            base + 1,
            maxPage,
          );
          progress.value = withTiming(target, { duration: 280 });
          runOnJS(reportSelected)(target);
        })
        .onFinalize((_e, success) => {
          // إلغاء بعد التفعيل (مكالمة/قفل كاروسيل/إصبع تاني):
          // الصفحة تستقر على الأقرب، ما تتسابش مزاحة أبدًا.
          // فشل قبل التفعيل (ضغطة/عمودي) = ما نعملش أي حاجة.
          if (dragActivated.value && !success && !dragSettled.value) {
            dragSettled.value = true;
            const base = Math.round(dragStartProgress.value);
            const target = Math.min(
              Math.max(Math.round(progress.value), base - 1, 0),
              base + 1,
              maxPage,
            );
            progress.value = withTiming(target, { duration: 280 });
            runOnJS(reportSelected)(target);
          }
          dragActivated.value = false;
        }),
    [
      scrollEnabled,
      rtl,
      maxPage,
      reportSelected,
      dismissKeyboard,
      progress,
      pageWidth,
      touchStartX,
      touchStartY,
      activationDx,
      dragStartProgress,
      dragActivated,
      dragSettled,
    ],
  );
  /* eslint-enable react-hooks/immutability */

  const visiblePage = Math.min(Math.max(currentPage, 0), maxPage);
  return (
    <GestureDetector gesture={pan}>
      <View
        style={{ flex: 1, overflow: 'hidden' }}
        onLayout={(e) => {
          const width = e.nativeEvent.layout.width;
          if (width > 0 && width !== pageWidth.value) {
            // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
            pageWidth.value = width;
          }
        }}>
        {children.map((child, index) => (
          <PagerPage
            key={index}
            index={index}
            progress={progress}
            pageWidth={pageWidth}
            rtl={rtl}
            isCurrent={index === visiblePage}>
            {child}
          </PagerPage>
        ))}
      </View>
    </GestureDetector>
  );
});

export default memo(TabPager);
