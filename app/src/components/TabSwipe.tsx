import React from 'react';
import {
  Directions,
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { I18nManager } from 'react-native';
import { router } from 'expo-router';
import {
  closeOpenRows,
  isTabSwipeLocked,
  registerTabSwipeGo,
} from '../lib/tabSwipeLock';

// سحبة واحدة = نقلة واحدة: تجاهل أي تنقل تاني لنفس الهدف
// (الفيلنج الواحد ممكن يولّد onEnd مرتين ورا بعض).
// التنقلات المتتالية هدفها مختلف دايمًا (بتروح لتبويب تاني)،
// فمقارنة الهدف الأخير بس كافية — من غير توقيت.
// حالة على مستوى الموديول مش ref — الفيلنج بيتعمل أثناء الريندر
// والـ lint بيمنع قراية/كتابة refs من الكولباكات اللي بتتبعت لـ onEnd.
let lastNavTarget = '';

// التنقل بين التبويبات الرئيسية بالسحب يمين/شمال (بديل السحب المدمج
// في material-top-tabs — يعمل مع Tabs المدمج في expo-router)
// الترتيب المنطقي = ترتيب الشريط الحالي (٤ تبويبات معتمدة
// 2026-12-15): الرئيسية · المحادثات · البحث · البروفايل. في العربي
// الشريط RTL فالرئيسية أقصى اليمين والبروفايل أقصى الشمال،
// والتبويب «التالي» قاعد على شمال الحالي — فالسحب يمين (زقّ
// المحتوى يمين) بيكشف اللي على الشمال = التالي، والسحب شمال
// بيرجع للي على اليمين = السابق. في LTR العكس بالظبط.
// (قبل كده الاتجاه كان LTR ثابت فكان معكوس عند Alex في العربي،
// والترتيب كان قديم: timeline مخفية بين الرئيسية والبحث
// والمحادثات/البروفايل متبدلين عن الشريط.)
const ORDER = ['home', 'chats', 'discover', 'profile'] as const;

export function TabSwipe({
  current,
  children,
}: {
  // timeline شاشة مجتمع مخفية من الشريط ولسه بتستخدم السحب —
  // بتتحسب في موضع الرئيسية (بتتفتح منها) من غير ما تبقى هدف سحب.
  current: (typeof ORDER)[number] | 'timeline';
  children: React.ReactNode;
}) {
  const found = ORDER.indexOf(current as (typeof ORDER)[number]);
  const idx = found < 0 ? 0 : found;
  // dir هنا كود اتجاه السحبة الفيزيائي زي ما بييجي من الفلينج ومن
  // سحبة صفوف المحادثات (chats.tsx: 1 = سحب شمال، ‎-1 = سحب يمين)
  // — التحويل لخطوة منطقية (+1 تالي/‎-1 سابق) بيحصل هنا مرة واحدة
  // حسب اتجاه الواجهة، فالمسارين بيتصلحوا مع بعض.
  const go = (dir: 1 | -1) => {
    const step = I18nManager.isRTL ? -dir : dir;
    // سحبة أفقية صلبة شغالة جوه المحتوى (كاروسيل صور) — السحبة دي ليه مش للتبويبات
    if (isTabSwipeLocked()) return;
    // صف شات مفتوح مستقر: السحبة دي تقفله بس، متقلبش التبويب
    if (closeOpenRows()) return;
    const next = ORDER[idx + step];
    if (!next) return;
    if (lastNavTarget === next) return;
    // الكتابة هنا مقصودة: حارس ضد تكرار onEnd لنفس الفيلنج،
    // والـ lint مبيقدرش يفرّق كولباك الـ onEnd عن كود الريندر.
    // eslint-disable-next-line react-hooks/globals
    lastNavTarget = next;
    router.push(`/(tabs)/${next}`);
  };
  const flingLeft = Gesture.Fling()
    .direction(Directions.LEFT)
    .runOnJS(true)
    .onEnd(() => go(1));
  const flingRight = Gesture.Fling()
    .direction(Directions.RIGHT)
    .runOnJS(true)
    .onEnd(() => go(-1));
  // تسجيل go() بمفتاح التبويب — سحبة سريعة على صف شات بتناديه عند
  // الإفلات. الكتابة أثناء الريندر مقصودة: go بتتغير مع كل ريندر
  // والتسجيل لازم يفضل طازة.
  registerTabSwipeGo(current, go);
  return (
    <GestureDetector gesture={Gesture.Exclusive(flingLeft, flingRight)}>
      {children}
    </GestureDetector>
  );
}
