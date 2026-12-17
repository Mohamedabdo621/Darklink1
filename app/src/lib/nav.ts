// DARKLINK — منع الدفع المزدوج للتنقل: دوسة مكررة سريعة على نفس
// الهدف (أو أي هدف تاني في نفس اللحظة) متكدّسش الشاشة مرتين.
// الحارس زمني قصير (600ms) وبيتفتح فورًا بعدها — الرجوع السريع
// والدوس المقصود الجديد مش بيتحبسوا.
import { router } from 'expo-router';

type Href = Parameters<typeof router.push>[0];

const GUARD_MS = 600;
let lastPushAt = 0;
let lastPushKey = '';

function keyOf(href: Href): string {
  try {
    return typeof href === 'string' ? href : JSON.stringify(href);
  } catch {
    return String(href);
  }
}

/** router.push محمي من التكرار: نفس الهدف خلال 600ms بيتلغي،
 *  وأي دفع تاني خلال 250ms من دفع سابق بيتلغي (دوسة مزدوجة
 *  على زرارين مختلفين في نفس اللحظة). بيرجع true لو اتنفذ. */
export function pushOnce(href: Href): boolean {
  const now = Date.now();
  const key = keyOf(href);
  if (key === lastPushKey && now - lastPushAt < GUARD_MS) return false;
  if (now - lastPushAt < 250) return false;
  lastPushAt = now;
  lastPushKey = key;
  router.push(href);
  return true;
}

/** تصفير الحارس (بعد رجوع/استبدال مقصود) — للاختبار والاستثناءات. */
export function resetNavGuard(): void {
  lastPushAt = 0;
  lastPushKey = '';
}
