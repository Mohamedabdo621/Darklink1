// DARKLINK — منع الطلبات المتكررة المتزامنة (أداء + حماية السيرفر).
//
// شاشات كتير ممكن تطلب نفس البيانات في نفس اللحظة (نفس البروفايل
// من الفييد والشات والإشعارات مثلًا). بدل ٣ طلبات للسيرفر، طلب
// واحد والكل بيشارك نتيجته. ده دمج للطلبات الجارية بس — مفيش
// كاش بعد ما الطلب يخلص، فمفيش بيانات قديمة ولا تسريب بين حسابات:
// أول ما يخلص (نجاح أو فشل) المفتاح بيتمسح والطلب الجاي جديد.
const inFlight = new Map<string, Promise<unknown>>();

export function dedupeRequest<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = run();
  inFlight.set(key, promise);
  const clear = () => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  };
  // الفشل كمان بيمسح المفتاح: المحاولة الجاية طلب جديد مش نفس الخطأ.
  promise.then(clear, clear);
  return promise;
}

/** للاختبارات والتشخيص: عدد الطلبات الجارية المدمجة حاليًا. */
export function dedupeInFlightCount(): number {
  return inFlight.size;
}
