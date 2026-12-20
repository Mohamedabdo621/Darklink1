import { supabase } from './supabase';

/**
 * تخزين الوسائط — Supabase Storage للملفات القديمة، وBackblaze B2 للجديدة.
 *
 * السبب: مساحة Supabase المجانية 1GB بس؛ B2 بيدّي 10GB مجانًا من غير كارت.
 * المسارات الجديدة بتتخزن في قاعدة البيانات ببادئة `b2/` (مثلًا
 * `b2/<uid>/123.jpg`)، والـ bucket المنطقي (post-media, avatars, ...)
 * بيتعرف من مكان الاستدعاء زي قبل كده — مفيش أي تغيير في الـ schema.
 * الملفات القديمة (من غير البادئة) بتفضل في Supabase وبتشتغل زي ما هي.
 *
 * الرفع/العرض بيعدّي على Edge Function `media-sign` اللي بتوقّع روابط
 * S3 (SigV4) — مفاتيح B2 عمرها ما بتدخل التطبيق.
 */
export const B2_PREFIX = 'b2/';

export function isB2Path(path: string | null | undefined): boolean {
  return !!path && path.startsWith(B2_PREFIX);
}

type MediaBucket =
  | 'avatars'
  | 'post-media'
  | 'stories'
  | 'chat-media'
  | 'voice-notes';

/** طلب رابط موقّع من media-sign — بيرجع null لو مفيش صلاحية أو فشل الطلب.
 *  الرفع (put) لازم يعلن sizeBytes: الدالة المنشورة بترفض الرفع من غيره
 *  (400 size required) وبتوقّع content-length بنفس الرقم، وبترجع مسارًا
 *  عشوائيًا من الخادم في `path` — هو ده اللي يتخزن، مش المسار المطلوب. */
async function signMedia(
  op: 'put' | 'get' | 'delete',
  bucket: MediaBucket,
  path: string,
  contentType?: string,
  sizeBytes?: number,
): Promise<{ url: string; path: string } | null> {
  const { data, error } = await supabase.functions.invoke('media-sign', {
    body: {
      op,
      bucket,
      path,
      contentType: contentType ?? undefined,
      sizeBytes: sizeBytes ?? undefined,
    },
  });
  if (error || !data?.url) return null;
  return {
    url: data.url as string,
    // دالة قديمة من غير مسار مرجع: المسار المطلوب هو الفعلي.
    path: typeof data.path === 'string' && data.path ? data.path : path,
  };
}

/**
 * رفع ملف جديد إلى B2 — بيرجع المسار المخزّن (`b2/...`) أو null لو فشل.
 * الـ PUT في B2 بيكتب فوق المفتاح الموجود أصلًا، فإعادة الرفع (الأفاتار)
 * بتشتغل زي upsert من غير أي شغل إضافي.
 */
export async function uploadMedia(
  bucket: MediaBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string | null> {
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  try {
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      },
      // الـ fetch في React Native بيقبل Uint8Array كجسم — مكتبة supabase-js
      // نفسها بتبعتها كده في الرفع؛ أنواع DOM هنا مش بتسردها فالـ cast لازم.
      body: bytes as unknown as BodyInit,
    });
    if (!res.ok) return null;
    return `${B2_PREFIX}${signed.path}`;
  } catch {
    return null;
  }
}

/** مسح ملف — B2 لو ببادئة `b2/`، وإلا Supabase Storage زي قبل كده. */
export async function deleteMedia(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<void> {
  if (!path) return;
  if (isB2Path(path)) {
    const signed = await signMedia('delete', bucket, path.slice(B2_PREFIX.length));
    if (signed) {
      try {
        await fetch(signed.url, { method: 'DELETE' });
      } catch {
        // المسح best-effort — ملف يتيم أحسن من فشل العملية كلها
      }
    }
    return;
  }
  try {
    await supabase.storage.from(bucket).remove([path]);
  } catch {
    // نفس المبدأ: فشل المسح مبيفشلش العملية
  }
}

/**
 * رابط عرض لملف — B2 (رابط موقّع ساعة) لو ببادئة `b2/`، وإلا رابط
 * Supabase الموقّع زي قبل كده. الروابط المطلقة (http) بتتعدّى زي ما هي.
 */
export async function resolveMediaUrl(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (isB2Path(path)) {
    const signed = await signMedia('get', bucket, path.slice(B2_PREFIX.length));
    return signed?.url ?? null;
  }
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/**
 * رفع مع تقدم حي وإلغاء — XMLHttpRequest لأن fetch مفيهوش تقدم رفع.
 * onProgress نسبة 0..1، وregisterAbort بيستلم دالة إلغاء الرفع الحالي.
 * بيرجع المسار المخزّن أو null (فشل أو إلغاء).
 */
export async function uploadMediaWithProgress(
  bucket: MediaBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
  opts?: {
    onProgress?: (ratio: number) => void;
    registerAbort?: (abort: () => void) => void;
  },
): Promise<string | null> {
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    opts?.registerAbort?.(() => xhr.abort());
    xhr.open('PUT', signed.url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('x-amz-content-sha256', 'UNSIGNED-PAYLOAD');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts?.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () =>
      resolve(xhr.status >= 200 && xhr.status < 300 ? `${B2_PREFIX}${signed.path}` : null);
    xhr.onerror = () => resolve(null);
    xhr.onabort = () => resolve(null);
    xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
  });
}
