import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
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
import { useTheme } from '../contexts/ThemeContext';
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
// - كل صفحة معتمة (colors.bg) ومقصوصة overflow:hidden والحاوية
//   كذلك، فمفيش صفحة تبان من فراغات جارتها أثناء السحبة.
// - تجميد غير الحالية: البعيدة display:none (بره الرسم والتخطيط
//   وحالتها محفوظة)، والجارة بلا لمس/قارئ شاشة وفيديوهاتها
//   مقفولة ببوابة التبويب — لكنها بتفضل مرسومة عشان السحبة
//   تكشفها فورًا، واشتراكاتها الحية شغالة (فورية المحادثات/
//   الشارات). تجميدها كليًا (Activity/react-freeze) كان هيكشف
//   شريط فاضي أول السحبة ويفكّ الاشتراكات ويربطها كل تبديلة.

// memo: عناصر الصفحات ثابتة من الـ layout، فريندر الـ pager
// (تبديل صفحة/قفل كاروسيل) ما يعيدش ريندر الصفحات نفسها.
const PagerPage = memo(function PagerPage({
  index,
  progress,
  pageWidth,
  rtl,
  isCurrent,
  hidden,
  bgColor,
  children,
}: {
  index: number;
  progress: SharedValue<number>;
  pageWidth: SharedValue<number>;
  rtl: boolean;
  isCurrent: boolean;
  /** بعيدة عن المستقرة والقادمة: بره شجرة الرسم، حالتها محفوظة */
  hidden: boolean;
  /** خلفية معتمة بلون خلفية التطبيق نفسه (colors.bg) */
  bgColor: string;
  children: React.ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateX:
            (rtl ? -1 : 1) * (index - progress.value) * pageWidth.value,
        },
      ],
    }),
    [index, rtl],
  );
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
          // تداخل الصفحات (2026-12-20): كل صفحة معتمة ومقصوصة
          // على حدودها. الصفحات كانت شفافة (الخلفية من الـ root)
          // ومتراكبة absolute، فأثناء السحبة الصفحة الجاية كانت
          // بتبان من فراغات الحالية قبل ما توصل مكانها، وأي ظل/
          // عنصر عايم بيفيض بره حدود صفحته كان بيلطّخ الجارة.
          // اللون هو colors.bg نفسه بتاع AppBackground، فالمستقرة
          // شكلها ما يتغيّرش مليمتر، والقصّ بيحبس الفيض جوه
          // الصفحة. الشيتات/الحوارات Modal بره الشجرة دي أصلًا.
          backgroundColor: bgColor,
          overflow: 'hidden',
          // بديل offscreenPageLimit=1 بتاع الـ pager الناتيف قبل
          // #59: الصفحة البعيدة بتخرج من شجرة الرسم والتخطيط
          // (display:none) فما تستهلكش رسم/تركيب كل فريم، لكن
          // مكوّناتها وحالتها وموضع تمريرها في React والناتيف
          // بيفضلوا موجودين ويرجعوا زي ما هما لما تقرب.
          display: hidden ? 'none' : 'flex',
        },
        animatedStyle,
      ]}>
      {children}
    </Reanimated.View>
  );
});

const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  { initialPage, rtl, scrollEnabled, progress, onPageStateChange, onPageSelected, children },
  ref,
) {
  // لون خلفية الصفحات المعتمة — بيتبدّل مع الثيم (داكن/فاتح/ملكي)
  const { colors } = useTheme();
  const count = children.length;
  const maxPage = Math.max(0, count - 1);
  // initialPage للتركيب الأول بس (زي الـ pager الناتيف): تبديل
  // المسار أثناء التركيب بييجي من setPage في الـ layout.
  const mountPageRef = useRef(Math.min(Math.max(initialPage, 0), maxPage));
  const [currentPage, setCurrentPage] = useState(() => mountPageRef.current);
  // نافذة الرسم: الصفحة المستقرة وجيرانها بس اللي في شجرة الرسم
  // (زي offscreenPageLimit=1 قبل #59 — الأربع صفحات مرسومين دايمًا
  // كانوا بيستهلكوا رسم/تركيب كل فريم حتى تحت الشاشات اللي فوق
  // التبويبات، وده التهنيج). أثناء قفزة بعيدة النافذة بتتوسع
  // لجيران القادمة كمان فصفحات العبور بتفضل باينة؛ النقلة
  // المجاورة ما بتوسّعش (شوف expandIncoming تحت).
  const [settledPage, setSettledPage] = useState(() => mountPageRef.current);
  const [incomingPage, setIncomingPage] = useState<number | null>(null);
  const incomingRef = useRef<number | null>(null);
  // التقدّم نفسه قيمة مشتركة من الـ layout (الكبسولة بتقراها على
  // UI thread مباشرة). عند التركيب بس بنثبّتها على صفحة البداية
  // قبل أول رسم — الرجوع من شاشة المجتمع بيركّب الـ pager من
  // جديد، والقيمة القديمة ما ينفعش تظهر ولو فريم واحد. بعد كده
  // الـ pager هو اللي بيحرّكها (سحب/setPage) والـ layout ما
  // بيكتبهاش على الناتيف.
  useLayoutEffect(() => {
    cancelAnimation(progress);
    progress.value = mountPageRef.current;
  }, [progress]);
  const pageWidth = useSharedValue(0);
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const activationDx = useSharedValue(0);
  const dragStartProgress = useSharedValue(0);
  const dragActivated = useSharedValue(false);
  const dragSettled = useSharedValue(false);

  // دوال JS ثابتة — الـ worklets بتناديها بـ runOnJS بس، عمرها
  // ما بتتنادى مباشرة من جوه worklet.
  // settled = ‎-1 يعني لسه بيتحرك (بوابة الفيديو مقفولة).
  const reportState = useCallback(
    (nearestPage: number, settled: number) =>
      onPageStateChange(nearestPage, settled >= 0 ? settled : null),
    [onPageStateChange],
  );
  // بداية سحبة جديدة (ممكن تقاطع استقرار شغال): نافذة الرسم
  // تتمركز على أقرب صفحة عشان جيرانها يكونوا جاهزين لو السحبة
  // كمّلت للي بعدها. لو بنقاطع قفزة بعيدة (النافذة موسّعة
  // لصفحات العبور) ما نضيّقهاش — صفحة في طريق الرجوع ممكن
  // تبقى مخفية وهي داخلة الشاشة.
  const expandWindowForDrag = useCallback((page: number) => {
    setSettledPage((prev) => (Math.abs(page - prev) <= 1 ? page : prev));
  }, []);
  const reportSelected = useCallback(
    (index: number) => {
      setCurrentPage(index);
      incomingRef.current = index;
      setIncomingPage(index);
      onPageSelected(index);
      // الإفلات حصل والتقدّم مستقر بالظبط أصلًا (سحبة رجعت
      // لصفحتها): مفيش حركة جاية تبلّغ الاستقرار، فنبلّغه هنا
      // عشان بوابة الفيديو تفتح. لو لسه بينزلق، التبليغ بييجي
      // من رد فعل التقدّم عند الوصول.
      if (Math.abs(progress.value - index) < 0.001) {
        onPageStateChange(index, index);
      }
    },
    [onPageSelected, onPageStateChange, progress],
  );
  // الانزلاق خلص فعلًا: النافذة تضيق على المستقرة الجديدة.
  // لو انزلاق أحدث بدأ في النص، علامته هو اللي تفضل.
  const markSettled = useCallback((index: number) => {
    if (incomingRef.current !== index) return;
    incomingRef.current = null;
    setIncomingPage(null);
    setSettledPage(index);
  }, []);
  const dismissKeyboard = useCallback(() => {
    Keyboard.dismiss();
  }, []);

  // الكبسولة مربوطة بقيمة التقدّم المشتركة نفسها على UI thread،
  // فمفيش أي عبور لخيط JS أثناء الحركة. العبور بيحصل بس لما
  // حالة منفصلة تتغيّر فعلًا: أقرب صفحة اتبدّلت (الأيقونة
  // النشطة)، أو البوابة قفلت (سيبنا الصفحة المستقرة بأكتر من
  // 0.02) أو فتحت (استقرينا بالظبط). بين العتبتين الحالة بتفضل
  // زي ما هي (hysteresis زي السلوك القديم بالظبط) — سحبة صغيرة
  // ورجوع ما يقفلوش البوابة أصلًا.
  const lastNearest = useSharedValue(mountPageRef.current);
  const lastGate = useSharedValue(mountPageRef.current);
  // الصفحة اللي الانزلاق رايح لها (‎-1 أثناء السحب نفسه):
  // البوابة تفتح بس عند الاستقرار عليها هي، فقفزة بعيدة تعدّي
  // برقم صفحة عبور بالظبط ما تشغّلش فيديوهاتها لحظة.
  const settleTarget = useSharedValue(mountPageRef.current);
  useAnimatedReaction(
    () => progress.value,
    (current) => {
      const clamped = Math.min(Math.max(current, 0), maxPage);
      const nearest = Math.round(clamped);
      const distance = Math.abs(clamped - nearest);
      let gate = lastGate.value;
      if (distance > 0.02) {
        gate = -1;
      } else if (distance < 0.001 && nearest === settleTarget.value) {
        gate = nearest;
      }
      if (nearest !== lastNearest.value || gate !== lastGate.value) {
        lastNearest.value = nearest;
        lastGate.value = gate;
        runOnJS(reportState)(nearest, gate);
      }
    },
    [reportState, maxPage, progress, lastNearest, lastGate, settleTarget],
  );

  // تنقّل برمجي (ضغطة تبويب/رابط خارجي) على خيط JS: صاحب
  // الطلب مسؤول عن المسار، فمفيش onPageSelected من هنا —
  // دي بتتبعت بس لما سحبة تستقر على صفحة.
  const setPageFromJs = useCallback(
    (index: number, animated: boolean) => {
      const target = Math.min(Math.max(Math.round(index), 0), maxPage);
      settleTarget.value = target;
      setCurrentPage(target);
      if (animated) {
        incomingRef.current = target;
        setIncomingPage(target);
        // دوس فوري: انزلاق قصير (النموذج المعتمد 200ms) — الصفحة
        // والكبسولة بيوصلوا بسرعة من غير ما الحركة تبقى قفزة.
        progress.value = withTiming(target, { duration: 220 }, (finished) => {
          if (finished) runOnJS(markSettled)(target);
        });
      } else {
        cancelAnimation(progress);
        progress.value = target;
        incomingRef.current = null;
        setIncomingPage(null);
        setSettledPage(target);
      }
    },
    [maxPage, progress, markSettled, settleTarget],
  );
  useImperativeHandle(ref, () => ({
    setPage: (index: number) => setPageFromJs(index, true),
    setPageWithoutAnimation: (index: number) =>
      setPageFromJs(index, false),
  }));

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
          settleTarget.value = -1;
          dragStartProgress.value = progress.value;
          // نافذة الرسم تتمركز على أقرب صفحة قبل ما السحبة تتحرك
          runOnJS(expandWindowForDrag)(Math.round(progress.value));
          // زي keyboardDismissMode="on-drag" في الـ pager القديم
          runOnJS(dismissKeyboard)();
        })
        .onUpdate((e) => {
          // مرآة dragPagerProgress: خصم إزاحة لحظة القفل عشان
          // الصفحة ما تنطّش، قصّ على المجاورة فقط مهما طالت
          // السحبة، ومقاومة بعد الطرفين.
          const width = pageWidth.value;
          if (width <= 0) return;
          const effectiveDx = e.translationX - activationDx.value;
          const raw = rtl
            ? dragStartProgress.value + effectiveDx / width
            : dragStartProgress.value - effectiveDx / width;
          const base = Math.round(dragStartProgress.value);
          const clamped = Math.min(Math.max(raw, base - 1), base + 1);
          if (clamped < 0) {
            progress.value = clamped * PAGER_EDGE_RESISTANCE;
          } else if (clamped > maxPage) {
            progress.value =
              maxPage + (clamped - maxPage) * PAGER_EDGE_RESISTANCE;
          } else {
            progress.value = clamped;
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
          settleTarget.value = target;
          progress.value = withTiming(target, { duration: 280 }, (finished) => {
            if (finished) runOnJS(markSettled)(target);
          });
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
            settleTarget.value = target;
          progress.value = withTiming(target, { duration: 280 }, (finished) => {
              if (finished) runOnJS(markSettled)(target);
            });
            runOnJS(reportSelected)(target);
          }
          dragActivated.value = false;
        }),
    [
      scrollEnabled,
      rtl,
      maxPage,
      reportSelected,
      markSettled,
      expandWindowForDrag,
      dismissKeyboard,
      progress,
      pageWidth,
      touchStartX,
      touchStartY,
      activationDx,
      dragStartProgress,
      dragActivated,
      dragSettled,
      settleTarget,
    ],
  );

  const visiblePage = Math.min(Math.max(currentPage, 0), maxPage);
  // توسيع النافذة لجيران القادمة مطلوب بس في قفزة بعيدة (صفحات
  // العبور لازم تبان). في نقلة مجاورة النافذة الحالية مغطية
  // الصفحتين أصلًا، والتوسيع كان بيُظهر صفحة بعيدة (تخطيط قائمة
  // كاملة) في نص أنيميشن الاستقرار — تهنيجة مع كل سحبة. الصفحة
  // البعيدة بتظهر بعد الاستقرار الكامل (markSettled) وهي بره
  // الشاشة، جاهزة للسحبة اللي بعدها.
  const expandIncoming =
    incomingPage !== null && Math.abs(incomingPage - settledPage) > 1;
  return (
    <GestureDetector gesture={pan}>
      <View
        // الحاوية نفسها معتمة ومقصوصة: أي شريط يبان لحظة بين
        // صفحتين (تقريب إزاحة/مقاومة طرف) يبقى لون الخلفية
        // السادة، مش الصفحة اللي وراها ولا فراغ شفاف.
        style={{ flex: 1, overflow: 'hidden', backgroundColor: colors.bg }}
        onLayout={(e) => {
          const width = e.nativeEvent.layout.width;
          if (width > 0 && width !== pageWidth.value) {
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
            isCurrent={index === visiblePage}
            bgColor={colors.bg}
            hidden={
              Math.abs(index - settledPage) > 1 &&
              (!expandIncoming ||
                incomingPage === null ||
                Math.abs(index - incomingPage) > 1)
            }>
            {child}
          </PagerPage>
        ))}
      </View>
    </GestureDetector>
  );
});

export default memo(TabPager);
