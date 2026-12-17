import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import type { Profile } from '../lib/types';
import { PUBLIC_CODE_RE } from './social';

export async function fetchMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) return null;
  return data as Profile;
}

/** جلب الملف مع التمييز بين "مفيش صف" و"الجلب فشل" (شبكة/قاعدة).
 *  PGRST116 = مفيش صف مطابق — مش فشل، فـ error=false.
 *  أي خطأ تاني = فشل جلب، والمتصل لازم يعرض شاشة إعادة محاولة
 *  بدل ما يحوّل المستخدم لصفحة إكمال البيانات. */
export async function fetchMyProfileResult(
  userId: string,
): Promise<{ profile: Profile | null; error: boolean }> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') {
      return { profile: null, error: false };
    }
    return { profile: null, error: true };
  }
  return { profile: data as Profile, error: false };
}

/** تحديث حقول محددة فقط — تغيير حقل لا يمس أي إعداد خصوصية آخر.
 *  لو فشل بسبب قيد تميّز (23505) بيرجع الحقل المتعارض: الاسم المعروض
 *  (profiles_display_name_lower_uidx) أو اليوزر (profiles_username_key). */
export async function updateMyProfile(
  userId: string,
  fields: Partial<Profile>,
): Promise<{ ok: boolean; taken?: boolean; takenField?: 'display_name' | 'username'; reason?: string }> {
  const { error } = await supabase
    .from('profiles')
    .update(fields)
    .eq('id', userId);
  if (error) {
    if (error.code === '23505') {
      const msg = (error as { message?: string }).message ?? '';
      return {
        ok: false,
        taken: true,
        takenField: msg.includes('display_name') ? 'display_name' : 'username',
      };
    }
    const msg = (error as { message?: string }).message ?? '';
    if (msg.includes('birthdate_change_limit')) {
      return { ok: false, reason: 'birthdate_change_limit' };
    }
    return { ok: false };
  }
  return { ok: true };
}

/** هل الاسم المعروض متاح؟ (غير اسم المستخدم نفسه — الـ RPC بيستثنيه) */
export async function isDisplayNameAvailable(name: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_display_name_available', {
    p_name: name.trim(),
  });
  if (error) return false;
  return data === true;
}

/** اقتراحات بديلة متاحة (الاسم + رقم) — بيتحقق من كل اقتراح قبل عرضه */
export async function suggestDisplayNames(name: string): Promise<string[]> {
  const base = name.trim().slice(0, 27);
  if (!base) return [];
  const out: string[] = [];
  for (let tries = 0; tries < 8 && out.length < 3; tries += 1) {
    const n = 100 + Math.floor(Math.random() * 900);
    const cand = tries % 2 === 0 ? `${base}${n}` : `${base}_${n}`;
    if (out.includes(cand)) continue;
    if (await isDisplayNameAvailable(cand)) out.push(cand);
  }
  return out;
}

export type DisplayNameCheck =
  | { ok: true }
  | { ok: false; reason: 'pattern' | 'taken'; suggestions?: string[] };

/** تحقق كامل من الاسم المعروض قبل الحفظ:
 *  - الاسم زي ما هو (من غير تغيير) مقبول دايمًا.
 *  - اسم على شكل كود (A-1…) مرفوض إلا لو هو كود المستخدم نفسه.
 *  - الاسم المتاخد مرفوض مع اقتراحات بديلة (اسم+رقم). */
export async function validateDisplayName(
  name: string,
  own: { displayName?: string | null; publicCode?: string | null },
): Promise<DisplayNameCheck> {
  const trimmed = name.trim();
  if (!trimmed) return { ok: true };
  if (own.displayName && trimmed.toLowerCase() === own.displayName.toLowerCase()) {
    return { ok: true };
  }
  if (
    PUBLIC_CODE_RE.test(trimmed) &&
    (!own.publicCode || trimmed.toLowerCase() !== own.publicCode.toLowerCase())
  ) {
    return { ok: false, reason: 'pattern' };
  }
  if (!(await isDisplayNameAvailable(trimmed))) {
    return {
      ok: false,
      reason: 'taken',
      suggestions: await suggestDisplayNames(trimmed),
    };
  }
  return { ok: true };
}

/** حقول الخصوصية القابلة للتحديث واحدًا واحدًا من الإعدادات.
 *  القيم: boolean للمفاتيح، ونص للجمهور/الاكتشاف
 *  (discoverability: all|direct|none، last_seen_audience: all|friends|none،
 *  online_audience: same|all). close_friends بتتحدث بـ setCloseFriends. */
export type PrivacySettingField =
  | 'discoverable'
  | 'share_photo'
  | 'share_info'
  | 'show_last_seen'
  | 'is_private'
  | 'discoverability'
  | 'last_seen_audience'
  | 'online_audience'
  | 'read_receipts'
  | 'show_visitors';

/** تحديث إعداد خصوصية واحد فقط في كل مرة */
export async function updatePrivacySetting(
  userId: string,
  field: PrivacySettingField,
  value: string | boolean,
): Promise<boolean> {
  const { error } = await supabase
    .from('profiles')
    .update({ [field]: value })
    .eq('id', userId);
  return !error;
}

/**
 * تحقق بنيوي من بايتات JPEG + إزالة بيانات الخصوصية (EXIF/XMP في
 * APP1 والتعليقات COM) قبل الرفع. بيرجع نسخة نظيفة أو null لو
 * الملف مش JPEG سليم (نص من عطل blob، PNG متنكّر، مقطوع…) أو أكبر
 * من الحد. إعادة الترميز بالضغط بتشيل EXIF أصلًا، بس الضغط بيرجع
 * الأصل عند الفشل — فالتحقق ده هو الضمان الأخير قبل أي رفع صورة.
 */
export function sanitizeJpegBytes(
  bytes: Uint8Array,
  maxBytes: number,
): Uint8Array | null {
  if (bytes.length < 100 || bytes.length > maxBytes) return null;
  // SOI في الأول وEOI في الآخر
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const n = bytes.length;
  if (bytes[n - 2] !== 0xff || bytes[n - 1] !== 0xd9) return null;
  const chunks: Uint8Array[] = [bytes.subarray(0, 2)];
  let sawSof = false;
  let i = 2;
  while (i < n - 1) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xda) {
      // SOS: باقي الملف بيانات مضغوطة — يُنسخ زي ما هو
      if (!sawSof) return null;
      chunks.push(bytes.subarray(i));
      i = n;
      break;
    }
    // علامات بلا طول (RSTn / TEM)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > n) return null;
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2 || i + 2 + segLen > n) return null;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      // SOF: الأبعاد لازم تكون موجبة
      if (segLen < 7) return null;
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      if (w === 0 || h === 0) return null;
      sawSof = true;
    }
    // APP1 (EXIF/XMP — موقع GPS وغيره) وCOM (تعليقات) بيتمسحوا
    if (marker !== 0xe1 && marker !== 0xfe) {
      chunks.push(bytes.subarray(i, i + 2 + segLen));
    }
    i += 2 + segLen;
  }
  if (!sawSof || i !== n) return null;
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

let avatarUploadSeq = 0;

/** تحقق بعد الرفع: التوقيع لوحده ما بيتحققش من وجود الملف، فبنجيب
 *  أول بايتات من الرابط الموقّع ونتأكد إنها بداية JPEG فعلًا. */
async function verifyUploadedJpeg(stored: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const url = await resolveMediaUrl('avatars', stored);
      if (url) {
        const res = await fetch(url, { headers: { Range: 'bytes=0-15' } });
        if (res.ok) {
          const head = new Uint8Array(await res.arrayBuffer());
          if (head.length >= 2 && head[0] === 0xff && head[1] === 0xd8) {
            return true;
          }
        }
      }
    } catch {
      // إعادة محاولة تحت
    }
    if (attempt === 0) await sleep(400);
  }
  return false;
}

export async function uploadAvatar(userId: string, localUri: string): Promise<string | null> {
  try {
    // الصورة الرمزية: أطول ضلع 512 @ 75% — والضغط بيرجع الأصلي لو فشل.
    const uri = await compressImage(localUri, { maxSide: 512, quality: 0.75 });
    // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
    // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
    const raw = await readLocalFileBytes(uri);
    // تحقق JPEG + إزالة EXIF + حد حجم (512px@75% عادةً < 200KB؛
    // 2MB سقف سخي — أكبر من كده يعني الضغط فشل والأصل ضخم/تالف).
    const bytes = sanitizeJpegBytes(raw, 2 * 1024 * 1024);
    if (!bytes) return null;
    // مفتاح مُصدَّر جديد كل رفع — ممنوع الكتابة فوق نفس المفتاح:
    // الكاش (رابط موقّع/صورة) واللقطات المجمّدة (بوستات/قصص بتشاور
    // على المسار القديم) لازم يفضلوا صح، والملف القديم ما بيتمسحش
    // لنفس سبب اللقطات.
    avatarUploadSeq += 1;
    const suffix = `${Date.now().toString(36)}-${avatarUploadSeq.toString(36)}${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const path = `${userId}/avatar-${suffix}.jpg`;
    const stored = await uploadMedia('avatars', path, bytes, 'image/jpeg');
    if (!stored) return null;
    // الملف لازم يكون موجود وسليم فعلًا قبل ما البروفايل يشاور عليه —
    // وإلا الصورة تفضل حرف في كل حتة من غير ما حد يعرف.
    if (!(await verifyUploadedJpeg(stored))) {
      await deleteMedia('avatars', stored);
      return null;
    }
    invalidateAvatarUrl(stored);
    // رفع صورة جديدة لا يغيّر share_photo — اختيار المشاركة بتاع
    // المستخدم يفضل زي ما هو (مبيتفرضش عليه المشاركة).
    const upd = await updateMyProfile(userId, { avatar_url: stored });
    if (!upd.ok) {
      await deleteMedia('avatars', stored);
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

const signedCache = new Map<string, { url: string; at: number }>();
/** رابط موقّع → مساره، عشان مكوّن Avatar يقدر يجدّد الرابط عند فشل
 *  التحميل (انتهاء صلاحية) بدل ما يفضل على دائرة الحرف. */
const pathBySignedUrl = new Map<string, string>();
const signInFlight = new Map<string, Promise<string | null>>();
registerSignedUrlClearer(() => {
  signedCache.clear();
  pathBySignedUrl.clear();
});

/** نسيان كاش مسار صورة (بعد رفع صورة جديدة فوق نفس المسار مثلًا). */
export function invalidateAvatarUrl(path: string | null | undefined): void {
  if (!path) return;
  const hit = signedCache.get(path);
  if (hit) pathBySignedUrl.delete(hit.url);
  signedCache.delete(path);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** رابط موقّع لعرض صورة من bucket خاص — يُخزّن مؤقتًا 45 دقيقة
 *  (أقل من صلاحية الرابط ساعة، فمفيش رابط منتهي بيطلع من الكاش)،
 *  مع إعادة محاولة تلقائية عند فشل التوقيع ودمج الطلبات المتزامنة. */
export async function avatarSignedUrl(
  path: string | null,
  opts?: { force?: boolean },
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (!opts?.force) {
    const hit = signedCache.get(path);
    if (hit && Date.now() - hit.at < 45 * 60 * 1000) return hit.url;
    const pending = signInFlight.get(path);
    if (pending) return pending;
  }
  const task = (async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const url = await resolveMediaUrl('avatars', path);
        if (url) {
          const old = signedCache.get(path);
          if (old && old.url !== url) pathBySignedUrl.delete(old.url);
          signedCache.set(path, { url, at: Date.now() });
          pathBySignedUrl.set(url, path);
          return url;
        }
      } catch {
        // إعادة محاولة تحت
      }
      if (attempt < 2) await sleep(350 * (attempt + 1));
    }
    return null;
  })();
  signInFlight.set(path, task);
  try {
    return await task;
  } finally {
    if (signInFlight.get(path) === task) signInFlight.delete(path);
  }
}

/** تجديد رابط صورة فشل تحميله: يمسح الكاش ويوقّع رابطًا جديدًا فورًا. */
export async function refreshAvatarSignedUrl(
  failedUrl: string | null | undefined,
): Promise<string | null> {
  if (!failedUrl) return null;
  const path = pathBySignedUrl.get(failedUrl);
  if (!path) return null;
  invalidateAvatarUrl(path);
  return avatarSignedUrl(path, { force: true });
}
