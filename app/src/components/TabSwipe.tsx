import React from 'react';
import {
  Directions,
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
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
// الترتيب LTR زي الشريط نفسه (الرئيسية شمال): السحب شمال بيروح
// للتبويب اللي على اليمين، والسحب يمين بيرجع للي على الشمال.
const ORDER = ['home', 'timeline', 'discover', 'chats', 'wallet', 'profile'] as const;

export function TabSwipe({
  current,
  children,
}: {
  current: (typeof ORDER)[number];
  children: React.ReactNode;
}) {
  const idx = ORDER.indexOf(current);
  const go = (dir: 1 | -1) => {
    // سحبة أفقية صلبة شغالة جوه المحتوى (كاروسيل صور) — السحبة دي ليه مش للتبويبات
    if (isTabSwipeLocked()) return;
    // صف شات مفتوح مستقر: السحبة دي تقفله بس، متقلبش التبويب
    if (closeOpenRows()) return;
    const next = ORDER[idx + dir];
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
