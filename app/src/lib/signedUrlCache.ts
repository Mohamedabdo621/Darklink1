/** مسجّلات كاش روابط موقّعة — كل خدمة بتسجّل مسحّها هنا عشان
 *  أي مسح عام للكاش يفضّيها من غير استيراد دائري. */
const signedUrlClearers = new Set<() => void>();

export function registerSignedUrlClearer(fn: () => void): () => void {
  signedUrlClearers.add(fn);
  return () => {
    signedUrlClearers.delete(fn);
  };
}

export function clearSignedUrlCaches(): void {
  for (const fn of signedUrlClearers) {
    try {
      fn();
    } catch {
      // مسح كاش فشل — مش حاجب.
    }
  }
}
