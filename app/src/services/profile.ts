import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import { registerSignedUrlClearer } from '../lib/ghost';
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
): Promise<{ ok: boolean; taken?: boolean; takenField?: 'display_name' | 'username' }> {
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

/** تحديث إعداد خصوصية واحد فقط في كل مرة */
export async function updatePrivacySetting(
  userId: string,
  field:
    | 'discoverable'
    | 'share_photo'
    | 'share_info'
    | 'show_last_seen',
  value: string | boolean,
): Promise<boolean> {
  const { error } = await supabase
    .from('profiles')
    .update({ [field]: value })
    .eq('id', userId);
  return !error;
}

/** الهوية المجهولة (الظل) للمستخدم الحالي — بينشئ صف الظل لو مش
 *  موجود. null لو الـ RPC لسه مش منشور (هجرة الهوية المجهولة لسه
 *  متطبقتش) أو الجلب فشل — المتصل بيكمّل بمعرّف الملف. */
export interface GhostIdentity {
  id: string;
  alias: string | null;
  avatar_url: string | null;
}

export async function getMyGhostIdentity(): Promise<GhostIdentity | null> {
  const { data, error } = await supabase.rpc('get_my_ghost_identity');
  if (error || !data) return null;
  const d = data as { ghost_id?: string; id?: string; alias?: string | null };
  return { id: d.ghost_id ?? d.id ?? '', alias: d.alias ?? null, avatar_url: null };
}

/** تحقق من اسم شبح (متاح؟ وليه لأ؟) — الخادم هو الحكم النهائي */
export async function checkGhostAliasAvailable(
  name: string,
): Promise<{ available: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('check_ghost_alias_available', {
    p_name: name.trim(),
  });
  if (error || !data) return { available: false, reason: 'error' };
  return data as { available: boolean; reason?: string };
}

/** تعيين/تغيير اسم الشبح — مسموح بس والهوية عامة، وكولداون 30 يوم */
export async function setGhostAlias(
  name: string,
): Promise<{ ok: boolean; reason?: string; ghost_alias?: string; ghost_id?: string }> {
  const { data, error } = await supabase.rpc('set_ghost_alias', {
    p_name: name.trim(),
  });
  if (error) return { ok: false, reason: error.message };
  return data as { ok: boolean; reason?: string };
}

export interface GhostPeerDisplay {
  ghost_id: string;
  ghost_alias: string;
  avatar: { initials: string; color_a: string; color_b: string };
}

/** عرض الطرف الشبح في محادثة أنا طرف فيها — الاسم + الأفاتار المولّد
 *  بس، من غير أي معرّف حقيقي. null لو مش طرف في المحادثة. */
export async function fetchGhostPeerDisplay(
  ghostId: string,
): Promise<GhostPeerDisplay | null> {
  const { data, error } = await supabase.rpc('ghost_peer_display', {
    p_ghost_id: ghostId,
  });
  if (error || !data) return null;
  return data as GhostPeerDisplay;
}

/** عرض زائر شبح لملفي — مسموح بس لو الشبح ده زار ملفي فعلًا. */
/** عرض شبح عام (لايكات/مشاهدات) — الاسم المستعار بس، من غير مالك. */
export async function fetchGhostPublicDisplay(
  ghostId: string,
): Promise<GhostPeerDisplay | null> {
  const { data, error } = await supabase.rpc('ghost_public_display', {
    p_ghost_id: ghostId,
  });
  if (error || !data) return null;
  return data as GhostPeerDisplay;
}

/** عرض زائر شبح لملفي — مسموح بس لو الشبح ده زار ملفي فعلًا. */
export async function fetchGhostVisitorDisplay(
  ghostId: string,
): Promise<GhostPeerDisplay | null> {
  const { data, error } = await supabase.rpc('ghost_visitor_display', {
    p_ghost_id: ghostId,
  });
  if (error || !data) return null;
  return data as GhostPeerDisplay;
}

/** حلّ هوية شبح لمعرّف المالك — للأدمن بس + PIN (بيتسجّل في
 *  admin_action_log). الـ PIN بيتكتب في واجهة الأدمن بس، ومبيتخزنش. */
export async function resolveGhostIdentityAdmin(
  ghostId: string,
  pin: string,
): Promise<{ ghost_id: string; ghost_alias: string; owner_id: string } | null> {
  const { data, error } = await supabase.rpc('resolve_ghost_identity', {
    p_ghost_id: ghostId,
    p_pin: pin,
  });
  if (error || !data) return null;
  return data as { ghost_id: string; ghost_alias: string; owner_id: string };
}

export interface SwitchIdentityResult {
  ok: boolean;
  deleted_conversations?: number;
  ghost_conversations_remaining?: number;
  /** مسارات وسائط محادثات الشبح المحذوفة — كائنات {bucket, path}
   *  من الـ RPC الجديد (أو سلاسل نصية من الـ RPC القديم) */
  storage_paths?: (string | { bucket: string; path: string })[];
  reason?: string;
}

/** تبديل الهوية — المسار الوحيد لتغيير identity_mode (بيحذف محادثات
 *  الهوية اللي بتتغادر على الخادم وبيرجع مسارات وسائطها عشان التطبيق
 *  يمسحها من التخزين). لو الـ RPC لسه مش منشور بيرجع ok:false. */
export async function switchIdentity(
  mode: 'ghost' | 'public',
): Promise<SwitchIdentityResult> {
  // الرجوع للعام بيعدّي على الـ Edge Function switch-to-public:
  // هي اللي بتنادي الـ RPC وبتمسح الوسائط من Supabase و B2 على
  // الخادم، وأي فشل بيتسجّل في ghost_storage_cleanup للـ sweeper.
  if (mode === 'public') {
    const { data, error } = await supabase.functions.invoke('switch-to-public', {
      body: {},
    });
    if (!error && (data as { ok?: boolean } | null)?.ok) {
      return {
        ok: true,
        deleted_conversations: (data as { deleted_conversations?: number }).deleted_conversations ?? 0,
        ghost_conversations_remaining: 0,
        storage_paths: [],
      };
    }
    // الـ Edge Function فشلت — جرّب الـ RPC مباشرة وامسح الوسائط
    // من التطبيق (المسار الاحتياطي القديم).
  }
  const { data, error } = await supabase.rpc('switch_identity', {
    p_mode: mode,
  });
  if (error) return { ok: false, reason: error.message };
  const res = (data ?? {}) as SwitchIdentityResult;
  if (!res.ok) return { ok: false, reason: res.reason ?? 'error' };
  return res;
}

/** حذف وسائط محادثات محذوفة من التخزين بعد تبديل الهوية.
 *  المسارات جاية من الخادم من غير بادئة bucket (شكلها
 *  {conversation}/{sender}/{ts}.{ext}) فالـ bucket مبيتعرفش من المسار
 *  نفسه — لو أول مقطع اسم bucket معروف بنستخدمه، وإلا بنحاول الحذف
 *  من bucket الوسائط والفويس معًا (الحذف من bucket غلط no-op آمن). */
export async function deleteIdentityStoragePaths(
  paths: (string | { bucket: string; path: string })[],
): Promise<void> {
  const buckets = ['chat-media', 'voice-notes'] as const;
  const byBucket = new Map<string, string[]>();
  for (const item of paths ?? []) {
    if (!item) continue;
    // الشكل الجديد: {bucket, path} من switch_to_public.
    if (typeof item === 'object') {
      const arr = byBucket.get(item.bucket) ?? [];
      arr.push(item.path);
      byBucket.set(item.bucket, arr);
      continue;
    }
    const raw = item;
    const [first, ...rest] = raw.split('/');
    if ((buckets as readonly string[]).includes(first) && rest.length > 0) {
      const arr = byBucket.get(first) ?? [];
      arr.push(rest.join('/'));
      byBucket.set(first, arr);
    } else {
      for (const b of buckets) {
        const arr = byBucket.get(b) ?? [];
        arr.push(raw);
        byBucket.set(b, arr);
      }
    }
  }
  await Promise.all(
    [...byBucket.entries()].map(([bucket, ps]) =>
      Promise.all(
        ps.map((p) => deleteMedia(bucket as 'chat-media' | 'voice-notes', p)),
      ).catch(() => {}),
    ),
  );
}

export async function uploadAvatar(userId: string, localUri: string): Promise<string | null> {
  const path = `${userId}/avatar.jpg`;
  // الصورة الرمزية: أطول ضلع 512 @ 75% — والضغط بيرجع الأصلي لو فشل.
  const uri = await compressImage(localUri, { maxSide: 512, quality: 0.75 });
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const bytes = await readLocalFileBytes(uri);
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/) — الـ PUT بيكتب فوق
  // الأفاتار القديم زي upsert.
  const stored = await uploadMedia('avatars', path, bytes, 'image/jpeg');
  if (!stored) return null;
  // الصورة الجديدة بتتشارك افتراضيًا (المستخدم يقدر يقفلها من تعديل الملف)
  const upd = await updateMyProfile(userId, { avatar_url: stored, share_photo: true });
  return upd.ok ? stored : null;
}

const signedCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => signedCache.clear());

/** رابط موقّع لعرض صورة من bucket خاص — يُخزّن مؤقتًا 50 دقيقة */
export async function avatarSignedUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  const hit = signedCache.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  // B2 للجديد (بادئة b2/) وSupabase للقديم — نفس الكاش.
  const url = await resolveMediaUrl('avatars', path);
  if (!url) return null;
  signedCache.set(path, { url, at: Date.now() });
  return url;
}
