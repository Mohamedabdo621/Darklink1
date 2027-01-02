import { useEffect, useRef } from 'react';

/**
 * حارس فعل واحد (طلب أليكس 2027-01-01 — رقم 13 في كل حاجة):
 * أول دوسة تقفل متزامنًا قبل أي عمل، فالدوسات السريعة المتكررة
 * ما تنفّذش الفعل مرتين (إرسال/نشر/متابعة/حفظ/مشاركة/كاميرا…).
 * القفل بيتحرر عند انتهاء العمل (لو رجّع Promise) أو بعد مهلة
 * قصيرة للأفعال اللحظية، ومهلة أمان أطول لو العمل علّق — فمفيش
 * زر ميت أبدًا ومفيش تأخير محسوس على الدوسة الأولى.
 *
 * نظام واحد بمحرك مشترك: runOnce بمفتاح عام، وuseOncePress
 * بقفل محلي للزر — نفس قواعد التحرير والمهلات بالظبط.
 */
const inFlight = new Set<string>();

/** محرك الحارس المشترك: ينفّذ ويحرّر القفل حسب نوع النتيجة. */
function executeGuarded(
  fn: () => void | Promise<unknown>,
  release: () => void,
  cooldownMs: number,
): void {
  // مهلة أمان: لو العمل علّق، القفل يتحرر لوحده
  const safety = setTimeout(release, Math.max(cooldownMs, 8000));
  try {
    const result = fn();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<unknown>).then(
        () => {
          clearTimeout(safety);
          setTimeout(release, Math.min(cooldownMs, 350));
        },
        () => {
          clearTimeout(safety);
          release();
        },
      );
    } else {
      setTimeout(() => {
        clearTimeout(safety);
        release();
      }, cooldownMs);
    }
  } catch (e) {
    clearTimeout(safety);
    release();
    throw e;
  }
}

/** نفّذ مرة واحدة لكل مفتاح أثناء الطيران. true لو اتنفذت. */
export function runOnce(
  key: string,
  fn: () => void | Promise<unknown>,
  cooldownMs = 600,
): boolean {
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    inFlight.delete(key);
  };
  executeGuarded(fn, release, cooldownMs);
  return true;
}

/** Hook لزر واحد: دوسات متكررة سريعة = تنفيذ واحد. */
export function useOncePress<T extends (...args: never[]) => void | Promise<unknown>>(
  fn: T,
  cooldownMs = 600,
): T {
  const lockedRef = useRef(false);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);
  const guarded = (...args: never[]) => {
    if (lockedRef.current) return;
    lockedRef.current = true;
    executeGuarded(
      () => fnRef.current(...args),
      () => {
        lockedRef.current = false;
      },
      cooldownMs,
    );
  };
  return guarded as T;
}
