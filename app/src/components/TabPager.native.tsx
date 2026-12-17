import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Dimensions, Keyboard, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { TabPagerHandle, TabPagerProps } from './TabPager';
import { TabPageActiveProvider } from '../lib/tabPager';
import { closeOpenRows, tabSwipeLockedShared } from '../lib/tabSwipeLock';

// DARKLINK — pager التبويبات الأربعة بقفل اتجاه مبكر
// (قرار Alex 2026-12-17، نموذج darklink-scroll-vs-tabswipe):
// التمرير العمودي بميلة بسيطة ما يبدّلش تبويب أبدًا.
//
// ليه مش react-native-pager-view؟ الـ pager الناتيف بيقرر
// الاتجاه بمعاييره الداخلية (touch slop) فالميلة البسيطة أثناء
// التمرير كانت بتخطف السحبة وتبدّل التبويب. هنا القرار بإيدنا:
// - أفقي بس لو |dx| عدّت 24 و|dx| أكبر من 1.73×|dy|
//   (زاوية أقل من ٣٠° من الأفقي) — قبلها لا تمرير صفحة ولا تبديل.
// - لو |dy| عدّت 14 وهي الغالبة، الإيماءة بتفشل وتتقفل عمودي
//   لآخرها والتمرير العمودي ياخدها.
// - بعد القفل الأفقي الصفحة بتتبع الإصبع ١:١ بعد خصم مسافة
//   التفعيل (مفيش نطة)، والإفلات بيبدّل عند 70 أو سرعة،
//   ومقاومة عند الطرفين. الكبسولة مربوطة بنفس التقدّم المستمر.
//
// الصفحات كلها مرسومة (زي قبل كده) ومواضعها فيزيائية صريحة:
// في العربي الصفحة صفر على اليمين والتالية على شمالها، وفي
// الإنجليزي العكس — بلا اعتماد على انعكاس RTL في التخطيط.
const H_ACTIVATE = 24;
const V_LOCK = 14;
const H_RATIO = 1.73;
const SETTLE_DISTANCE = 70;
const SETTLE_VELOCITY = 600; // px/s — نموذج المعاينة 0.6px/ms
const EDGE_RESISTANCE = 0.35;
const SETTLE_MS = 280;

// ثابت على مستوى الموديول: runOnJS بياخد نفس المرجع كل مرة،
// بدل تمرير Keyboard.dismiss (مرجع ميثود) من جوه الإيماءة.
const dismissKeyboard = () => Keyboard.dismiss();

const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  { initialPage, rtl, scrollEnabled, onPageProgress, onPageSelected, children },
  ref,
) {
  const count = children.length;
  const maxPage = Math.max(0, count - 1);
  const clampPage = useCallback(
    (i: number) => Math.min(Math.max(Math.round(i), 0), maxPage),
    [maxPage],
  );
  const [width, setWidth] = useState(() => Dimensions.get('window').width);
  // الصفحة الأقرب دلوقتي — بتتقلب عند نص السحبة أو أول دوسة
  // تبويب، ومنها فيديو الصفحة اللي سبتها يقف فورًا.
  const [activeIndex, setActiveIndex] = useState(() => clampPage(initialPage));

  const progress = useSharedValue(clampPage(initialPage));
  const widthShared = useSharedValue(width);
  const currentPage = useSharedValue(clampPage(initialPage));
  const startProgress = useSharedValue(clampPage(initialPage));
  const touchStart = useSharedValue({ x: 0, y: 0 });
  const touchId = useSharedValue(-1);
  const decided = useSharedValue(false);
  const activated = useSharedValue(false);
  const dragAllowed = useSharedValue(true);
  const endedCleanly = useSharedValue(false);

  const activeRef = useRef(activeIndex);
  const reportActive = useCallback((index: number) => {
    if (activeRef.current === index) return;
    activeRef.current = index;
    setActiveIndex(index);
  }, []);

  // التقدّم المستمر للكبسولة + الصفحة الأقرب لفيديو التبويب
  useAnimatedReaction(
    () => progress.value,
    (value, previous) => {
      if (previous !== null && Math.abs(value - previous) < 0.0001) return;
      runOnJS(onPageProgress)(Math.min(Math.max(value, 0), maxPage));
      // الحساب inline هنا: وسيط runOnJS بيتحسب على خيط UI،
      // فاستدعاء clampPage (دالة JS عادية) كان كراش فوري عند
      // تركيب الـ pager بعد تسجيل الدخول (#53).
      runOnJS(reportActive)(Math.min(Math.max(Math.round(value), 0), maxPage));
    },
    [maxPage, onPageProgress, reportActive],
  );

  // مفيش animateTo worklet منفصلة: منطق الاستقرار مكتوب inline
  // جوه onEnd/onFinalize نفسهم. دالة worklet معرّفة جوه
  // useCallback ومتاخدة closure في الإيماءة مش مضمونة
  // الـ workletization، واستدعاؤها على خيط UI كان بيخرّج
  // التطبيق مع أي لمسة (#55).
  // نسخة JS لدوسة التبويب وفحص بداية السحب:
  const animateToJS = useCallback(
    (index: number) => {
      const target = clampPage(index);
      currentPage.value = target;
      progress.value = withTiming(
        target,
        { duration: SETTLE_MS, easing: Easing.out(Easing.cubic) },
        (finished) => {
          if (finished) runOnJS(onPageSelected)(target);
        },
      );
    },
    [clampPage, onPageSelected, progress, currentPage],
  );

  useImperativeHandle(ref, () => ({
    setPage: (index: number) => {
      // دوسة تبويب: الصفحة المستهدفة تبقى النشطة فورًا ففيديو
      // الصفحة الحالية يقف في نفس اللحظة، والانزلاق يكمل وراه.
      reportActive(clampPage(index));
      Keyboard.dismiss();
      animateToJS(index);
    },
    setPageWithoutAnimation: (index: number) => {
      const target = clampPage(index);
      cancelAnimation(progress);
      currentPage.value = target;
      progress.value = target;
      reportActive(target);
      onPageProgress(target);
      onPageSelected(target);
    },
  }));

  // صف شات مفتوح مستقر: السحبة دي تقفله بس ومتنقلش التبويب
  // (نفس قاعدة TabSwipe القديمة).
  const checkDragStart = useCallback(() => {
    if (closeOpenRows()) {
      dragAllowed.value = false;
      animateToJS(currentPage.value);
    }
  }, [animateToJS, currentPage, dragAllowed]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((e) => {
          // صباع تاني أثناء إيماءة شغالة ما يبوّظهاش
          if (e.allTouches.length > 1) return;
          const touch = e.allTouches[0];
          if (!touch) return;
          touchId.value = touch.id;
          touchStart.value = { x: touch.absoluteX, y: touch.absoluteY };
          decided.value = false;
          activated.value = false;
          endedCleanly.value = false;
        })
        .onTouchesMove((e, stateManager) => {
          if (decided.value) return;
          const touch = e.allTouches.find((t) => t.id === touchId.value);
          if (!touch) return;
          // كاروسيل صور ماسك السحبة الأفقية = مفيش تبديل تبويب
          if (!scrollEnabled || tabSwipeLockedShared.value) {
            decided.value = true;
            stateManager.fail();
            return;
          }
          const dx = touch.absoluteX - touchStart.value.x;
          const dy = touch.absoluteY - touchStart.value.y;
          if (Math.abs(dx) >= H_ACTIVATE && Math.abs(dx) > H_RATIO * Math.abs(dy)) {
            decided.value = true;
            stateManager.activate();
          } else if (
            Math.abs(dy) >= V_LOCK &&
            Math.abs(dy) >= Math.abs(dx) / H_RATIO
          ) {
            // عمودي غالب: تتقفل عمودي لآخر السحبة والتمرير ياخدها
            decided.value = true;
            stateManager.fail();
          }
          // لسه ما اتقررش: لا صفحة بتتحرك ولا تبويب بيتبدّل
        })
        .onStart(() => {
          // onStart بس بعد التفعيل الأفقي فعلًا: الدوسة العادية
          // والتمرير العمودي no-op كامل — لا إلغاء أنيميشن،
          // لا قفل كيبورد، لا فحص صفوف.
          activated.value = true;
          cancelAnimation(progress);
          startProgress.value = currentPage.value;
          dragAllowed.value = true;
          runOnJS(dismissKeyboard)();
          runOnJS(checkDragStart)();
        })
        .onUpdate((e) => {
          if (!dragAllowed.value || widthShared.value <= 0) return;
          // خصم مسافة التفعيل: الصفحة ما تنطش، وبعدها ١:١ مع الإصبع
          const drag = e.translationX - Math.sign(e.translationX) * H_ACTIVATE;
          const delta = (rtl ? drag : -drag) / widthShared.value;
          const raw = startProgress.value + delta;
          progress.value =
            raw < 0
              ? raw * EDGE_RESISTANCE
              : raw > maxPage
                ? maxPage + (raw - maxPage) * EDGE_RESISTANCE
                : raw;
        })
        .onEnd((e) => {
          endedCleanly.value = true;
          if (!activated.value || !dragAllowed.value) return;
          const drag = e.translationX - Math.sign(e.translationX) * H_ACTIVATE;
          // خطوة منطقية: سحب يمين في العربي = التالي، وفي الإنجليزي السابق
          const step = (rtl ? 1 : -1) * (drag > 0 ? 1 : -1);
          const fling =
            Math.abs(e.velocityX) > SETTLE_VELOCITY &&
            Math.sign(e.velocityX) === Math.sign(drag);
          const settle = Math.abs(drag) > SETTLE_DISTANCE || fling;
          // الاستقرار inline هنا (مش دالة worklet خارجية)
          const target = Math.min(
            Math.max(Math.round(currentPage.value + (settle ? step : 0)), 0),
            maxPage,
          );
          currentPage.value = target;
          progress.value = withTiming(
            target,
            { duration: SETTLE_MS, easing: Easing.out(Easing.cubic) },
            (finished) => {
              if (finished) runOnJS(onPageSelected)(target);
            },
          );
        })
        .onFinalize((_e, success) => {
          // دوسة/تمرير عمودي ما اتفعّلش: no-op كامل
          if (!activated.value) return;
          // إلغاء (مكالمة/تنبيه) ما يسيبش الصفحة مزاحة أبدًا
          if (!success && !endedCleanly.value) {
            const target = Math.min(
              Math.max(Math.round(currentPage.value), 0),
              maxPage,
            );
            currentPage.value = target;
            progress.value = withTiming(
              target,
              { duration: SETTLE_MS, easing: Easing.out(Easing.cubic) },
              (finished) => {
                if (finished) runOnJS(onPageSelected)(target);
              },
            );
          }
        }),
    [
      activated,
      checkDragStart,
      currentPage,
      decided,
      dragAllowed,
      endedCleanly,
      maxPage,
      onPageSelected,
      progress,
      rtl,
      scrollEnabled,
      startProgress,
      touchId,
      touchStart,
      widthShared,
    ],
  );

  const stripStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (rtl ? 1 : -1) * progress.value * widthShared.value },
    ],
  }));

  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.root}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && w !== width) {
            setWidth(w);
            widthShared.value = w;
          }
        }}>
        <Animated.View style={[StyleSheet.absoluteFill, stripStyle]}>
          {children.map((page, i) => (
            <View
              key={i}
              collapsable={false}
              pointerEvents={i === activeIndex ? 'auto' : 'none'}
              style={[
                styles.page,
                {
                  width,
                  // موضع فيزيائي بـ translateX مش left: في RTL
                  // React Native بيبدّل left/right تلقائيًا
                  // (swapLeftAndRightInRTL) فـ left:-width كانت
                  // بتبقى right:-width وترمي الصفحات ١-٣ برا
                  // الشاشة عكس اتجاه الشريط — الرئيسية (صفر) بس
                  // اللي كانت ظاهرة وباقي التبويبات سودا (#56).
                  // translateX فيزيائي وما بيتبدّلش أبدًا.
                  transform: [
                    { translateX: rtl ? -i * width : i * width },
                  ],
                },
              ]}>
              <TabPageActiveProvider active={i === activeIndex}>
                {page}
              </TabPageActiveProvider>
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  // left:0 آمنة في الاتجاهين (بتتبدّل right:0 في RTL والعرض
  // مساوي للحاوية فالموضع صفر في الحالتين) — الإزاحة الحقيقية
  // من translateX الفيزيائي فوق.
  page: { position: 'absolute', top: 0, bottom: 0, left: 0 },
});

export default memo(TabPager);
