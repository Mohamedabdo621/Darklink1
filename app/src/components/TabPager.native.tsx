import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Platform, View } from 'react-native';
import PagerView, {
  type PageScrollStateChangedNativeEvent,
  type PagerViewOnPageScrollEvent,
  type PagerViewOnPageSelectedEvent,
} from 'react-native-pager-view';
import Reanimated, {
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useEvent,
  useSharedValue,
} from 'react-native-reanimated';
import type { TabPagerHandle, TabPagerProps } from './TabPager';
import { useTheme } from '../contexts/ThemeContext';
import { clampPagerPage } from '../lib/tabs/tabPagerDirection';

// DARKLINK — pager التبويبات الأربعة الأصلي (2026-12-27)
//
// السحب ملك react-native-pager-view الناتيف نفسه (الموجودة في
// الحزم 9.0.7، متوافقة مع RN 0.88: Compose HorizontalPager على
// أندرويد وSwiftUI TabView على iOS) بدل إيماءة Pan اليدوية
// المتذبذبة اللي كانت هنا. الناتيف هو اللي بيحسم كل حاجة:
// - قفل الاتجاه: التمرير العمودي بميلة جانبية يفضل عمودي وما
//   يبدّلش التبويب، والسحبة الأفقية الواضحة تبدّل صفحة واحدة
//   وتستقر عليها بانزلاق ناتيف — بلا تداخل ولا تكرار صفحات،
//   لأن موضع كل صفحة محسوب ناتيف مش transform يدوي.
// - المجاورة فقط جاهزة: offscreenPageLimit=1 بيخلي الصفحة
//   الحالية وجيرانها في شجرة الرسم، والبعيدة بره الرسم
//   والتخطيط لكن مكوّناتها وحالتها وموضع تمريرها محفوظين في
//   React ويرجعوا زي ما هما لما تقرب.
// - صفحات معتمة مقصوصة: كل صفحة مغلفة بـ colors.bg و
//   overflow:hidden (والـ layout بيحط نفس الغلاف جوه)، فمفيش
//   صفحة تبان من فراغات جارتها أثناء السحبة.
// - الكبسولة مربوطة بنفس موضع الصفحة على UI thread: حدث
//   onPageScroll بيتلقط بـ useEvent worklet (الطريقة الموثقة
//   في الحزمة نفسها) وبيكتب progress المشتركة في نفس الفريم
//   اللي الصفحة اتحركت فيه — مفيش عبور لخيط JS مع كل فريم،
//   فالكبسولة ما تتأخرش عن الصفحة ولا تتذبذب وراها. العبور
//   لخيط JS بس لما حالة منفصلة تتغيّر (أقرب صفحة/استقرار).
// - عربي/إنجليزي: layoutDirection صريح من لغة التطبيق
//   (الرئيسية على اليمين في العربي والسحب يمين يجيب اللي
//   بعدها، والعكس في الإنجليزي). على iOS RTL رقم position في
//   حدث السحب بيتحسب من الشمال فيزيائيًا فيتعكس في الـ worklet
//   لترتيب القراءة (مرآة pagerProgressFromScroll في
//   lib/tabPagerDirection.ts — ممنوع استدعاء دالة JS عادية
//   من جوه worklet، كراش تاريخي، فالحساب inline هنا).
// - رجوع التعليقات لنفس المكان: الـ layout بيخلي الـ pager
//   مركّب تحت الشاشات اللي فوق التبويبات، والحزمة بتحافظ على
//   تركيب الصفحات ومواضع تمريرها عبر تغطية الشاشة ورجوعها.
//
// كاروسيل صور ماسك السحبة = scrollEnabled واقف من الـ layout،
// والضغطات والتمرير العمودي جوه الصفحة يعدّوا عادي.

const AnimatedPagerView = Reanimated.createAnimatedComponent(PagerView);

const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  {
    initialPage,
    rtl,
    scrollEnabled,
    progress,
    onPageStateChange,
    onPageSelected,
    onPageDragStart,
    children,
  },
  ref,
) {
  // لون خلفية الصفحات المعتمة — بيتبدّل مع الثيم (داكن/فاتح/ملكي)
  const { colors } = useTheme();
  const count = children.length;
  const maxPage = Math.max(0, count - 1);
  // initialPage للتركيب الأول بس (زي الـ pager الناتيف): تبديل
  // المسار أثناء التركيب بييجي من setPage في الـ layout. القصّ
  // بيحمي من ‎-1 لما الـ pager يتركّب وشاشة فوق التبويبات مفتوحة.
  const mountPageRef = useRef(clampPagerPage(initialPage, count));
  const pagerRef = useRef<PagerView>(null);
  // الصفحة المختارة حاليًا — لقارئ الشاشة بس (الحالية تتقرأ
  // والجيران لأ)، وبتتحدّث في لحظات منفصلة مش مع كل فريم.
  const [selectedPage, setSelectedPage] = useState(() => mountPageRef.current);
  // التقدّم نفسه قيمة مشتركة من الـ layout (الكبسولة بتقراها على
  // UI thread مباشرة). عند التركيب بس بنثبّتها على صفحة البداية
  // قبل أول رسم — الرجوع من شاشة المجتمع بيركّب الـ pager من
  // جديد، والقيمة القديمة ما ينفعش تظهر ولو فريم واحد. بعد كده
  // حدث السحب الناتيف هو اللي بيكتبها، والـ layout ما بيكتبهاش
  // على الناتيف.
  useLayoutEffect(() => {
    cancelAnimation(progress);
    progress.value = mountPageRef.current;
  }, [progress]);

  // iOS RTL بس: position في حدث السحب فيزيائي من الشمال.
  const mirrorScroll = Platform.OS === 'ios' && rtl;

  // الكبسولة: حدث السحب الناتيف على UI thread مباشرة.
  // الحساب مرآة inline لـ pagerProgressFromScroll.
  const pageScrollHandler = useEvent<PagerViewOnPageScrollEvent>(
    (event) => {
      'worklet';
      if (!event.eventName.endsWith('onPageScroll')) return;
      const raw = event.position + event.offset;
      const logical = mirrorScroll ? maxPage - raw : raw;
      progress.value = Math.min(Math.max(logical, 0), maxPage);
    },
    ['onPageScroll'],
    true,
  );

  // حالة منفصلة لخيط JS بس لما تتغيّر فعلًا: أقرب صفحة اتبدّلت
  // (الأيقونة النشطة)، أو بوابة الفيديو قفلت (سيبنا الصفحة
  // المستقرة بأكتر من 0.02) أو فتحت (استقرينا بالظبط على هدف
  // الاستقرار). بين العتبتين الحالة بتفضل زي ما هي (hysteresis)
  // — سحبة صغيرة ورجوع ما يقفلوش البوابة أصلًا. هدف الاستقرار
  // ‎-1 أثناء السحب نفسه، فمرور عابر برقم صفحة عبور في قفزة
  // بعيدة ما يشغّلش فيديوهاتها لحظة.
  const lastNearest = useSharedValue(mountPageRef.current);
  const lastGate = useSharedValue(mountPageRef.current);
  const settleTarget = useSharedValue(mountPageRef.current);
  // settled = ‎-1 يعني لسه بيتحرك (بوابة الفيديو مقفولة).
  const reportState = useCallback(
    (nearestPage: number, settled: number) =>
      onPageStateChange(nearestPage, settled >= 0 ? settled : null),
    [onPageStateChange],
  );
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

  // أول onPageSelected بعد التركيب بييجي من الـ pager نفسه
  // لصفحة البداية — ده مش تنقّل، وما ينفعش يبلّغ الـ layout
  // (لو شاشة فوق التبويبات مفتوحة كان هينقّل المسار غصب).
  const initialSelectedPendingRef = useRef(true);
  const handlePageSelected = useCallback(
    (event: PagerViewOnPageSelectedEvent) => {
      const page = clampPagerPage(event.nativeEvent.position, count);
      const isInitialEmission = initialSelectedPendingRef.current;
      initialSelectedPendingRef.current = false;
      settleTarget.value = page;
      setSelectedPage(page);
      if (Math.abs(progress.value - page) < 0.001) {
        // واقفين عليها بالظبط (استقرار كامل أو نقلة بلا حركة):
        // بوابة الفيديو تفتح هنا لو حدث idle ما جاش بعدها.
        reportState(page, page);
      }
      if (isInitialEmission && page === mountPageRef.current) return;
      onPageSelected(page);
    },
    [count, onPageSelected, progress, reportState, settleTarget],
  );

  const handleScrollStateChanged = useCallback(
    (event: PageScrollStateChangedNativeEvent) => {
      const state = event.nativeEvent.pageScrollState;
      if (state === 'dragging') {
        // إصبع مسك الصفحة: مفيش هدف استقرار لحد ما يسيب،
        // والبوابة تقفل أول ما يبعد عن المستقرة (رد الفعل فوق).
        // السحبة نية أحدث من أي دوسة تبويب معلّقة عند الـ
        // layout، فبيتلغي هدفها وتراجعها من هنا.
        settleTarget.value = -1;
        initialSelectedPendingRef.current = false;
        onPageDragStart();
      } else if (state === 'idle') {
        // الناتيف بيبعت onPageScroll أخير بـ offset صفر قبل
        // idle، فالتقدّم واقف على صفحة بالظبط — نثبّته ونبلّغ
        // الاستقرار (بيغطي السحبة اللي رجعت لصفحتها من غير
        // onPageSelected جديد).
        const page = clampPagerPage(progress.value, count);
        settleTarget.value = page;
        progress.value = page;
        setSelectedPage(page);
        reportState(page, page);
      }
      // settling: الانزلاق شغال، الاستقرار بييجي مع idle.
    },
    [count, progress, reportState, settleTarget, onPageDragStart],
  );

  // تنقّل برمجي (دوس تبويب من لحظة اللمس/رابط خارجي): الانزلاق
  // ناتيف والكبسولة بتتبعه من حدث السحب نفسه، فمفيش أنيميشن
  // يدوي ينافسه. صاحب الطلب مسؤول عن المسار، فمفيش
  // onPageSelected من هنا — دي بتتبعت من الناتيف عند الاستقرار
  // والـ layout بيطابقها بمساره.
  const setPageFromJs = useCallback(
    (index: number, animated: boolean) => {
      const target = clampPagerPage(index, count);
      initialSelectedPendingRef.current = false;
      settleTarget.value = target;
      setSelectedPage(target);
      if (animated) {
        if (Math.abs(progress.value - target) < 0.001) {
          // أصلًا واقفين عليها: مفيش حركة جاية تبلّغ الاستقرار،
          // فنبلّغه هنا عشان بوابة الفيديو ما تفضلش مقفولة.
          reportState(target, target);
        } else {
          // مغادرة الصفحة الحالية: البوابة تقفل من دلوقتي.
          reportState(clampPagerPage(progress.value, count), -1);
        }
        pagerRef.current?.setPage(target);
      } else {
        pagerRef.current?.setPageWithoutAnimation(target);
        progress.value = target;
        reportState(target, target);
      }
    },
    [count, progress, reportState, settleTarget],
  );
  useImperativeHandle(ref, () => ({
    setPage: (index: number) => setPageFromJs(index, true),
    setPageWithoutAnimation: (index: number) =>
      setPageFromJs(index, false),
  }));

  return (
    <AnimatedPagerView
      ref={pagerRef}
      // الحاوية نفسها معتمة ومقصوصة: أي شريط يبان لحظة بين
      // صفحتين يبقى لون الخلفية السادة، مش فراغ شفاف.
      style={{ flex: 1, overflow: 'hidden', backgroundColor: colors.bg }}
      initialPage={mountPageRef.current}
      layoutDirection={rtl ? 'rtl' : 'ltr'}
      orientation="horizontal"
      scrollEnabled={scrollEnabled}
      // المجاورة فقط جاهزة في الرسم، والبعيدة بره الرسم مع حفظ
      // حالتها — أربع صفحات مرسومين دايمًا كانوا التهنيج.
      offscreenPageLimit={1}
      pageMargin={0}
      overScrollMode="never"
      overdrag={false}
      keyboardDismissMode="on-drag"
      onPageScroll={pageScrollHandler}
      onPageSelected={handlePageSelected}
      onPageScrollStateChanged={handleScrollStateChanged}>
      {children.map((child, index) => (
        <View
          key={React.isValidElement(child) && child.key != null ? child.key : index}
          collapsable={false}
          // الصفحة الحالية بس لقارئ الشاشة؛ الجارة باينة أثناء
          // السحبة بس ما تتقراش. اللمس للناتيف يحسمه (هو صاحب
          // السحبة)، فمفيش pointerEvents يدوي ينافسه.
          accessibilityElementsHidden={index !== selectedPage}
          importantForAccessibility={
            index === selectedPage ? 'auto' : 'no-hide-descendants'
          }
          style={{
            width: '100%',
            height: '100%',
            overflow: 'hidden',
            backgroundColor: colors.bg,
          }}>
          {child}
        </View>
      ))}
    </AnimatedPagerView>
  );
});

export default memo(TabPager);
