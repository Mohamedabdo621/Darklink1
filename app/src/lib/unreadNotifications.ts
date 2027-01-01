// ============================================================
// DARKLINK — عدد الإشعارات غير المقروءة (شارة الجرس)
// مخزن خارجي واحد: الرئيسية بتكتب العدد من الجلب/الكاش، وشاشة
// الإشعارات بتنقّصه فورًا عند التعليم كمقروء — فالشارة بتتحدث
// لحظيًا من غير ما تستنى إعادة جلب الرئيسية (كاش ٦٠ ثانية).
// ============================================================
import { useSyncExternalStore } from 'react';

let count = 0;
/** اتعرف العدد فعلًا في الجلسة دي؟ كاش قديم ما يغطيش قيمة أحدث
 *  اتعلمت/اتجلّبت في نفس الجلسة (رجوع من الإشعارات للرئيسية). */
let known = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getUnreadNotificationsCount(): number {
  return count;
}

export function isUnreadNotificationsKnown(): boolean {
  return known;
}

/** ضبط العدد من مصدر موثوق (جلب شبكة أو تعليم مقروء مؤكد). */
export function setUnreadNotificationsCount(next: number): void {
  const value = Math.max(0, Math.floor(next));
  if (known && value === count) return;
  count = value;
  known = true;
  emit();
}

/** تنقيص تفاؤلي فوري (تعليم المعروض مقروء عند فتح الشاشة).
 *  بيرجع العدد قبل التنقيص عشان الرجوع لو التعليم فشل. */
export function decrementUnreadNotifications(by: number): number {
  const prev = count;
  if (by > 0) setUnreadNotificationsCount(count - by);
  return prev;
}

export function useUnreadNotificationsCount(): number {
  return useSyncExternalStore(subscribe, getUnreadNotificationsCount);
}
