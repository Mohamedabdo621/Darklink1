/** مهلة للوعود — عشان طلب شبكة واقف ميعلّقش الواجهة للأبد. */

/** خطأ المهلة — بيميزه عن باقي الأخطاء عند الـ catch. */
export class TimeoutError extends Error {
  constructor(label = 'request') {
    super(`timed out: ${label}`);
    this.name = 'TimeoutError';
  }
}

/** مهلة السحب للتحديث (10 ثواني) — السهم ميفضلش معلق لو الشبكة وقفت. */
export const REFRESH_TIMEOUT_MS = 10_000;

/** مهلة طلب واحد جوّه تحميل قايمة (8 ثواني) — طلب واقف مبيوقفش باقي الصفوف. */
export const ROW_FETCH_TIMEOUT_MS = 8_000;

/** يسباق وعد بمهلة: لو المهلة خلصت قبل الوعد، يرمي TimeoutError.
 *  الوعد الأصلي بيكمل في الخلفية (مبيتلغيش) — نتيجته المتأخرة
 *  بتتجاهل عادي عند اللي نادى. */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number, label = 'request'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
