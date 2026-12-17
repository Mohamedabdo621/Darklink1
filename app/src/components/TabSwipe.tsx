import React, { useCallback, useEffect } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  makeMutable,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useInTabPager } from '../lib/tabPager';
import { isAppRTL } from '../lib/direction';
import {
  closeOpenRows,
  isTabSwipeLocked,
  registerTabSwipeGo,
  tabSwipeLockedShared,
} from '../lib/tabSwipeLock';

// سحبة واحدة = نقلة واحدة: تجاهل تكرار نفس الهدف في مهلة قصيرة
// (الإيماءة الواحدة ممكن تولّد onEnd مرتين ورا بعض). الحارس بيتصفّر
// لما التبويب الحالي يتغيّر وبيسقط بعد المهلة — قبل كده كان ثابت
// للأبد، فالسحب لنفس الهدف بعد الرجوع من الشريط كان بيتمنع
// والشاشة تبان معلّقة (شكوى Alex من المحادثات 2026-12-16).
// حالة على مستوى الموديول مش ref — الإيماءة بتتبني أثناء الريندر
// والـ lint بيمنع قراية/كتابة refs من كولباكات الإيماءات.
let lastNavTarget = '';
let lastNavAt = 0;
const NAV_GUARD_MS = 800;
// قفل انتقال مشترك بين كل نسخ TabSwipe: أثناء تبديل التبويب مفيش
// سحبة جديدة تبدأ لحد ما الشاشة الجديدة تستقر — سحبة فوق انتقال
// شغال كانت بتكدّس تنقلات وتعلّق الواجهة (فيديو Alex 2026-12-16).
const transitionShared = makeMutable(false);
const TRANSITION_LOCK_MS = 400;

// التنقل بين التبويبات الرئيسية بالسحب يمين/شمال — سحب Pan يتبع
// الإصبع لحظة بلحظة زي النموذج المعتمد
// (darklink-navigation-preview.html) وواتساب العربي: الصفحة تتحرك
// في نفس اتجاه الإصبع، والسحب يمين في العربي يوديك للتبويب اللي
// بعده (اللي على شماله في الشريط) وشمال يرجعك للي قبله. في LTR
// العكس بالظبط. قبل كده كان Fling بس: السحبة البطيئة ما بتعملش
// حاجة والصفحة ما بتتبعش الإصبع.
// الترتيب المنطقي = ترتيب الشريط (٤ تبويبات معتمدة 2026-12-15):
// الرئيسية · المحادثات · البحث · البروفايل.
const ORDER = ['home', 'chats', 'discover', 'profile'] as const;

// قفل اتجاه مبكر (نفس نموذج pager التبويبات، 2026-12-17):
// أفقي بس لو |dx| عدّت 24 وأكبر من 1.73×|dy|، ولو |dy| عدّت
// 14 وهي الغالبة السحبة عمودي لآخرها — الميلة البسيطة أثناء
// التمرير ما تبدّلش تبويب.
const H_ACTIVATE = 24;
const V_LOCK = 14;
const H_RATIO = 1.73;

// عتبات الاستقرار: مسافة كافية أو سرعة كافية تنقّل، غير كده ترجع.
const SETTLE_DISTANCE = 70;
const SETTLE_VELOCITY = 600;
// مقاومة عند الطرفين (مفيش تبويب في الاتجاه ده).
const EDGE_RESISTANCE = 0.35;

export function TabSwipe({
  current,
  children,
}: {
  // timeline شاشة مجتمع مخفية من الشريط ولسه بتستخدم السحب —
  // بتتحسب في موضع الرئيسية (بتتفتح منها) من غير ما تبقى هدف سحب.
  current: (typeof ORDER)[number] | 'timeline';
  children: React.ReactNode;
}) {
  // جوه pager التبويبات السحبة للناتيف نفسه — الإيماءة دي تسكت
  // خالص وتمرّر المحتوى زي ما هو (من غير GestureDetector).
  const inPager = useInTabPager();
  const found = ORDER.indexOf(current as (typeof ORDER)[number]);
  const idx = found < 0 ? 0 : found;
  const rtl = isAppRTL();
  const translateX = useSharedValue(0);
  // هل السحبة الحالية مسموحة؟ بتتحدد على خيط JS عند بداية السحبة
  // (قفل الكاروسيل/صف مفتوح) وبيقراها الووركلت.
  const swipeAllowed = useSharedValue(true);
  const settling = useSharedValue(false);
  const touchStart = useSharedValue({ x: 0, y: 0 });
  const touchId = useSharedValue(-1);
  const decided = useSharedValue(false);

  // تصفير حارس التنقل عند تغيّر التبويب الحالي.
  /* eslint-disable react-hooks/immutability -- قيم مشتركة للإيماءة، الكتابة من الووركلتات مقصودة */
  useEffect(() => {
    lastNavTarget = '';
    lastNavAt = 0;
    translateX.value = 0;
    settling.value = false;
  }, [current, translateX, settling]);

  // تصفير مضمون كل ما الشاشة تاخد التركيز: current ثابت لكل شاشة
  // فالـ effect اللي فوق ما بيشتغلش عند الرجوع للتبويب — من غير ده
  // الشاشة كانت بترجع مزاحة برّه الشاشة وسوداء فاضية.
  useFocusEffect(
    useCallback(() => {
      translateX.value = 0;
      settling.value = false;
    }, [translateX, settling]),
  );

  // رجوع ناعم لمكانها — كل مسار ما بينقّلش لازم يعدّي من هنا،
  // مفيش مسار يسيب الصفحة مزاحة.
  const springBack = () => {
    settling.value = false;
    translateX.value = withSpring(0, { damping: 22, stiffness: 320 });
  };

  // dir هنا كود اتجاه السحبة الفيزيائي (1 = سحب شمال، ‎-1 = سحب
  // يمين) — التحويل لخطوة منطقية (+1 تالي/‎-1 سابق) بيحصل هنا مرة
  // واحدة حسب اتجاه الواجهة.
  const go = (dir: 1 | -1) => {
    const step = rtl ? -dir : dir;
    // سحبة أفقية صلبة شغالة جوه المحتوى (كاروسيل صور) — السحبة دي ليه مش للتبويبات
    if (isTabSwipeLocked()) return springBack();
    // انتقال تبويب لسه شغال — السحبة دي تتجاهل وترجع مكانها
    if (transitionShared.value) return springBack();
    // صف شات مفتوح مستقر: السحبة دي تقفله بس، متقلبش التبويب
    if (closeOpenRows()) return springBack();
    const next = ORDER[idx + step];
    if (!next) return springBack();
    // eslint-disable-next-line react-hooks/purity -- go بتتنادى من حدث مش أثناء الريندر
    const now = Date.now();
    if (lastNavTarget === next && now - lastNavAt < NAV_GUARD_MS)
      return springBack();
    // الكتابة هنا مقصودة: حارس ضد تكرار onEnd لنفس الإيماءة،
    // والـ lint مبيقدرش يفرّق كولباك الإيماءة عن كود الريندر.
    // eslint-disable-next-line react-hooks/globals
    lastNavTarget = next;
    // eslint-disable-next-line react-hooks/globals
    lastNavAt = now;
    transitionShared.value = true;
    setTimeout(() => {
      transitionShared.value = false;
    }, TRANSITION_LOCK_MS);
    // navigate مش push: تبديل تبويب حقيقي ما بيكدّسش نسخ فوق
    // بعضها — push كان بيحط نسخة جديدة كل سحبة والرجوع بيعدّي
    // عليهم واحدة واحدة متداخلة (فيديو Alex 2026-12-16).
    router.navigate(`/(tabs)/${next}`);
    // تصفير فوري بعد التنقل: الشاشة دي لما ترجع للتركيز لازم
    // تكون في مكانها، مش مزاحة من سحبتها اللي فاتت.
    translateX.value = 0;
    settling.value = false;
  };

  // فحص بداية السحبة على خيط JS: قفل الكاروسيل أو صف مفتوح يلغي
  // متابعة الإصبع (والصف المفتوح يتقفل بالسحبة دي بس).
  const checkSwipeStart = () => {
    // قفل الكاروسيل والانتقال اتفحصوا متزامنًا في الووركلت من
    // القيم المشتركة — هنا بس قافل الصفوف (أثر جانبي على JS):
    // لو قفل صف مفتوح، السحبة دي ليه وترجع الصفحة مكانها.
    if (closeOpenRows()) {
      swipeAllowed.value = false;
      springBack();
    }
  };

  const hasNext = idx < ORDER.length - 1;
  const hasPrev = idx > 0;
  // في العربي: سحب يمين (+x) = التالي، سحب شمال (-x) = السابق.
  // في LTR العكس. المقاومة لما مفيش تبويب في اتجاه السحبة.
  const pan = Gesture.Pan()
    // قرار الاتجاه يدويًا بمعايير النموذج (فوق) بدل عتبات
    // activeOffset/failOffset اللي كانت بتخطف التمرير المائل.
    .manualActivation(true)
    .onTouchesDown((e) => {
      if (e.allTouches.length > 1) return;
      const touch = e.allTouches[0];
      if (!touch) return;
      touchId.value = touch.id;
      touchStart.value = { x: touch.absoluteX, y: touch.absoluteY };
      decided.value = false;
    })
    .onTouchesMove((e, stateManager) => {
      if (decided.value) return;
      const touch = e.allTouches.find((t) => t.id === touchId.value);
      if (!touch) return;
      if (tabSwipeLockedShared.value || transitionShared.value) {
        decided.value = true;
        stateManager.fail();
        return;
      }
      const dx = touch.absoluteX - touchStart.value.x;
      const dy = touch.absoluteY - touchStart.value.y;
      if (Math.abs(dx) >= H_ACTIVATE && Math.abs(dx) > H_RATIO * Math.abs(dy)) {
        decided.value = true;
        stateManager.activate();
      } else if (Math.abs(dy) >= V_LOCK && Math.abs(dy) >= Math.abs(dx) / H_RATIO) {
        decided.value = true;
        stateManager.fail();
      }
    })
    .onBegin(() => {
      settling.value = false;
      // فحص متزامن من القيم المشتركة — مفيش سباق runOnJS يعدّي
      // أول حركات قبل ما القفل يتحدّث.
      swipeAllowed.value =
        !tabSwipeLockedShared.value && !transitionShared.value;
      if (swipeAllowed.value) runOnJS(checkSwipeStart)();
    })
    .onUpdate((e) => {
      if (!swipeAllowed.value) return;
      // خصم مسافة التفعيل عشان الصفحة ما تنطش أول ما تتقفل أفقي
      const tx = e.translationX - Math.sign(e.translationX) * H_ACTIVATE;
      const towardNext = rtl ? tx > 0 : tx < 0;
      const hasTarget = towardNext ? hasNext : hasPrev;
      translateX.value = hasTarget ? tx : tx * EDGE_RESISTANCE;
    })
    .onEnd((e) => {
      if (!swipeAllowed.value) {
        translateX.value = withSpring(0, { damping: 22, stiffness: 320 });
        return;
      }
      const tx = e.translationX - Math.sign(e.translationX) * H_ACTIVATE;
      const vx = e.velocityX;
      const dir: 1 | -1 = tx < 0 ? 1 : -1;
      const towardNext = rtl ? tx > 0 : tx < 0;
      const hasTarget = towardNext ? hasNext : hasPrev;
      const settle =
        hasTarget &&
        (Math.abs(tx) > SETTLE_DISTANCE ||
          (Math.abs(vx) > SETTLE_VELOCITY && Math.sign(vx) === Math.sign(tx)));
      if (settle) {
        settling.value = true;
        // تنقل فوري عند العتبة: الصفحة تتبع الإصبع لحد العتبة بس،
        // مفيش خروج لعرض الشاشة على خلفية فاضية ولا حركة تانية
        // تنافس انتقال الـ Stack (المعطّل لمجموعة التبويبات).
        runOnJS(go)(dir);
      } else {
        translateX.value = withSpring(0, { damping: 22, stiffness: 320 });
      }
    })
    .onFinalize(() => {
      // إلغاء الإيماءة (مكالمة/تنبيه) ما يسيبش الصفحة مزاحة أبدًا —
      // بلا شرط مسافة: أي إزاحة ترجع بنابض (go مسؤول عن حالة
      // الاستقرار الناجح وبيصفّر بنفسه).
      if (!settling.value) {
        translateX.value = withSpring(0, { damping: 22, stiffness: 320 });
      }
    });

  /* eslint-enable react-hooks/immutability */
  const animatedStyle = useAnimatedStyle(() => ({
    flex: 1,
    transform: [{ translateX: translateX.value }],
  }));

  // تسجيل go() بمفتاح التبويب — سحبة سريعة على صف شات بتناديه عند
  // الإفلات. الكتابة أثناء الريندر مقصودة: go بتتغير مع كل ريندر
  // والتسجيل لازم يفضل طازة.
  if (!inPager) registerTabSwipeGo(current, go);
  if (inPager) return <View style={{ flex: 1 }}>{children}</View>;
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={animatedStyle}>{children}</Animated.View>
    </GestureDetector>
  );
}
