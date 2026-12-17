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
 * S3 (SigV4) — مفاتيح B2 عمرها ما بتدخل التطبيق. الرفع بيعلن حجمه
 * (sizeBytes) والخادم بيولّد المسار الفعلي عشوائيًا ويرجعه؛ العميل
 * بيخزّن `b2/<path المرجع>` (مع fallback للمسار المحلي لو الخادم
 * القديم لسه منشور ومرجعش path).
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

/** تطبيع امتداد مسار الرفع ليطابق النوع المعلن. */
function normalizeUploadPath(path: string, contentType: string): string {
  const canonical: Record<string, string> = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/heic': 'heic', 'image/heif': 'heif', 'video/mp4': 'mp4',
    'audio/mp4': 'm4a', 'audio/mpeg': 'mp3',
  };
  const ext = canonical[contentType];
  if (!ext || path.toLowerCase().endsWith(`.${ext}`)) return path;
  return `${path.replace(/\.[^/.]+$/, '')}.${ext}`;
}

/**
 * طلب رابط موقّع من media-sign — بيرجع null لو مفيش صلاحية أو فشل الطلب.
 * الرفع (put) بيبعت sizeBytes: الخادم الجديد بيوقّعه في content-length
 * وبيولّد مسارًا عشوائيًا بيرجعه في `path` — وهو ده المسار اللي لازم
 * يتخزّن، مش المسار المحلي المطلوب. الخادم القديم (قبل النشر) بيتجاهل
 * sizeBytes ومبيرجعش path، فـ `path` بتبقى null والمستدعي بيقع على
 * المسار المحلي زي قبل كده بالظبط.
 */
async function signMedia(
  op: 'put' | 'get' | 'delete',
  bucket: MediaBucket,
  path: string,
  contentType?: string,
  sizeBytes?: number,
): Promise<{ url: string; path: string | null } | null> {
  // امتداد المسار لازم يطابق النوع المعلن (خادم media-sign بيرفض
  // عدم التطابق): صورة HEIC من المعرض ممكن توصل .heic مع
  // image/jpeg بعد الضغط — بنطبّع الامتداد للنوع الفعلي.
  if (op === 'put' && contentType) {
    const canonical: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
      'image/heif': 'heif',
      'video/mp4': 'mp4',
      'audio/mp4': 'm4a',
      'audio/mpeg': 'mp3',
    };
    const ext = canonical[contentType];
    if (ext && !path.toLowerCase().endsWith(`.${ext}`)) {
      path = `${path.replace(/\.[^/.]+$/, '')}.${ext}`;
    }
  }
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
  const returned =
    typeof data.path === 'string' && data.path ? (data.path as string) : null;
  return {
    url: data.url as string,
    // الخادم بيرجع المسار من غير بادئة b2/ — بنشيلها دفاعيًا لو وصلت
    // بيها عشان التخزين ميبقاش b2/b2/...
    path: returned?.startsWith(B2_PREFIX)
      ? returned.slice(B2_PREFIX.length)
      : returned,
  };
}

/**
 * رفع ملف جديد إلى B2 — بيرجع المسار المخزّن (`b2/...`) أو null لو فشل.
 * المسار المخزّن هو اللي الخادم رجّعه (عشوائي من عنده)، ولو الخادم
 * القديم مرجعش path بيبقى المسار المحلي المطلوب. المستدعي لازم يخزّن
 * القيمة المرجعة دي نفسها، مش يعيد بناء المسار من عنده.
 * الـ PUT في B2 بيكتب فوق المفتاح الموجود أصلًا، فإعادة الرفع (الأفاتار)
 * بتشتغل زي upsert من غير أي شغل إضافي.
 */
export async function uploadMedia(
  bucket: MediaBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string | null> {
  path = normalizeUploadPath(path, contentType);
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  const storedPath = `${B2_PREFIX}${signed.path ?? path}`;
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
    return storedPath;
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
  path = normalizeUploadPath(path, contentType);
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  // نفس قاعدة uploadMedia: المسار المرجع من الخادم هو المخزّن،
  // والمسار المحلي fallback للخادم القديم بس.
  const storedPath = `${B2_PREFIX}${signed.path ?? path}`;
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
      resolve(xhr.status >= 200 && xhr.status < 300 ? storedPath : null);
    xhr.onerror = () => resolve(null);
    xhr.onabort = () => resolve(null);
    xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
  });
}
