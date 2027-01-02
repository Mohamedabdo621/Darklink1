// منطق BlurHash النقي (تحقق + مفتاح تخزين) — بلا أي اعتماديات
// عشان يختبر في Node مباشرة.

const BASE83 = /^[0-9A-Za-z#$%*+,\-.:;=?@\[\]^_{|}~]+$/;

export function isValidBlurhash(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 6 &&
    value.length <= 200 &&
    BASE83.test(value)
  );
}

/** مفتاح تخزين ثابت وآمن من مسار الوسائط (مش من الرابط الموقّع المتغير) */
export function blurhashStorageKey(mediaKey: string): string {
  let hash = 5381;
  for (let i = 0; i < mediaKey.length; i++) {
    hash = ((hash << 5) + hash + mediaKey.charCodeAt(i)) >>> 0;
  }
  return `blurhash:${hash.toString(36)}:${mediaKey.length}`;
}
