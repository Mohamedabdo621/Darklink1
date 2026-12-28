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
export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'request'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

// ── مهلة شبكة عامة لعميل Supabase (2026-12-27) ──────────────────
//
// أي طلب Supabase واقف (REST/Auth/Storage/Functions) كان بيعلّق
// اللي مستنيه للأبد — تحميل أولي ما بيخلصش، وشاشة فاضية/واقفة
// بلا خطأ ولا إعادة محاولة. الـ fetch المخصص في lib/supabase
// بيعدّي على الطبقة دي: مهلة لكل طلب حسب نوعه، وبعدها الطلب
// بيتلغي فعليًا بـ AbortController (مش مجرد سباق وعد بيخلي
// الطلب شغال في الخلفية زي withTimeout فوق) والخطأ بيرجع
// للمستدعي زي أي فشل شبكة، فالشاشات بتعرض خطأ/إعادة محاولة
// بدل التعليق.
//
// التمييز حسب نوع الطلب عشان المهلة ما تكسّرش شغل طويل شرعي:
// - طلب عادي (REST/Auth/بيانات Storage الوصفية): 20 ثانية.
// - Edge Functions: 60 ثانية — رد Nova AI بيتولّد على الخادم
//   وممكن ياخد وقت أطول من طلب بيانات عادي بكتير.
// - رفع ملف (Storage object upload / signed upload / resumable،
//   أو أي جسم ثنائي): 10 دقايق — رفع كبير على شبكة بطيئة ما
//   يتقطعش في النص، وبرضه رفع واقف تمامًا ما يعلّقش للأبد.
// ملحوظة: مهلة fetch بتغطي لحد وصول رد الخادم (headers) —
// تنزيل جسم كبير بعد كده ما بيتقطعش بالمهلة دي.

/** مهلة طلب Supabase العادي (REST/Auth/Storage metadata). */
export const SUPABASE_FETCH_TIMEOUT_MS = 20_000;

/** مهلة Edge Functions — توليد رد AI أبطأ من طلب بيانات. */
export const SUPABASE_FUNCTION_TIMEOUT_MS = 60_000;

/** مهلة رفع ملف لـ Storage — طويلة عشان الرفع الكبير/البطيء. */
export const SUPABASE_UPLOAD_TIMEOUT_MS = 10 * 60_000;

function requestPathname(input: RequestInfo | URL): string {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : input.url;
  try {
    return new URL(raw).pathname;
  } catch {
    // رابط نسبي/غير قياسي: شيل الاستعلام واشتغل على النص نفسه
    return raw.split(/[?#]/, 1)[0];
  }
}

function isBinaryBody(body: BodyInit | null | undefined): boolean {
  if (body == null || typeof body === 'string') return false;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return true;
  return false;
}

/**
 * مهلة طلب Supabase واحد حسب مساره وطريقته وجسمه — دالة نقية
 * عشان تصنيف الرفع/الدوال يتختبر من غير شبكة
 * (scripts/tab-intent.test.mjs).
 */
export function supabaseFetchTimeoutMs(
  input: RequestInfo | URL,
  init?: RequestInit,
): number {
  const pathname = requestPathname(input);
  const method = (
    init?.method ??
    (typeof input === 'object' && 'method' in input ? input.method : 'GET')
  ).toUpperCase();

  // Edge Functions (Nova AI/support/media-sign/delete-account)
  if (pathname.includes('/functions/v1/')) {
    return SUPABASE_FUNCTION_TIMEOUT_MS;
  }

  const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH';
  // رفع ملف فعلي لـ Storage:
  // - resumable (TUS): إنشاء/استكمال رفع مجزأ
  // - PUT على signed upload URL (uploadToSignedUrl)
  // - POST/PUT على object/{bucket}/{path} (upload/update)
  //   ما عدا مسارات البيانات الوصفية: sign/list/move/copy
  //   وإنشاء signed upload URL نفسه (POST بلا ملف).
  const isStorageUpload =
    isWrite &&
    (pathname.includes('/storage/v1/upload/resumable') ||
      (method === 'PUT' &&
        pathname.includes('/storage/v1/object/upload/sign/')) ||
      /^\/storage\/v1\/object\/(?!sign\/|list\/|move(?:\/|$)|copy(?:\/|$)|upload\/sign\/)/.test(
        pathname,
      ));
  if (isStorageUpload || (isWrite && isBinaryBody(init?.body))) {
    return SUPABASE_UPLOAD_TIMEOUT_MS;
  }

  return SUPABASE_FETCH_TIMEOUT_MS;
}

/**
 * يغلّف fetch بمهلة إلغاء حقيقية: بعد المهلة الـ AbortController
 * بيلغي الطلب نفسه. إشارة إلغاء جاية من المستدعي بتفضل شغالة
 * (إلغاؤها بيلغي الطلب فورًا)، ولو ملغية أصلًا الطلب بيعدّي
 * زي ما هو فيرفض الـ fetch الأصلي بنفس خطأه.
 *
 * الإلغاء بالسبب الافتراضي (AbortError) مقصود مش TimeoutError:
 * postgrest-js بيعيد محاولة GET اللي رفض بـ TimeoutError من غير
 * ما إشارة المستدعي تتلغي، فالانتظار كان هيتضاعف مع كل إعادة.
 * AbortError بيوقف الإعادة وبيوصل كخطأ شبكة عادي للشاشة.
 */
export function fetchWithTimeout(
  baseFetch: typeof fetch,
  timeoutMsFor: (input: RequestInfo | URL, init?: RequestInit) => number,
): typeof fetch {
  return (input, init) => {
    const timeoutMs = timeoutMsFor(input, init);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return baseFetch(input, init);
    }
    const callerSignal = init?.signal ?? undefined;
    if (callerSignal?.aborted) {
      return baseFetch(input, init);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    return baseFetch(input, { ...init, signal: controller.signal }).finally(
      () => {
        clearTimeout(timer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
      },
    );
  };
}
