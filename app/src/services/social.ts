import { supabase } from '../lib/supabase';
import type { Post, PublicProfile } from '../lib/types';

const PAGE = 20;

/** صف اكتشاف — PublicProfile + أعمدة الترتيب/الأصدقاء من العقد
 *  (discover_profiles بعد هجرة الوكيل A). كلها اختيارية عشان
 *  الواجهة تفضل شغالة لو الهجرة لسه متطبقتش. */
export interface DiscoverProfile extends PublicProfile {
  /** عدد المتابعين — من العرض بعد الهجرة */
  followers_count?: number;
  /** عدد الأصدقاء المشتركين معي — من العرض بعد الهجرة */
  mutual_friends_count?: number;
  /** صور الأصدقاء المشتركين (مسارات) — من العرض بعد الهجرة */
  mutual_friend_avatars?: string[];
  /** صاحب الملف ده بيتابعني؟ — من العرض بعد الهجرة (لو موجود) */
  follows_me?: boolean;
  /** أنا بتابعه؟ — من العرض بعد الهجرة (لو موجود) */
  i_follow?: boolean;
}

/** الكود العام للحساب: حروف-أرقام (A-1، B-27، AB-3…) — غير حساس لحالة الأحرف */
export const PUBLIC_CODE_RE = /^[A-Za-z]+-\d+$/;

export function isPublicCode(v: string): boolean {
  return PUBLIC_CODE_RE.test(v.trim());
}

/** صفحة من نتائج الاكتشاف — الترتيب من الخادم (عقد الوكيل A):
 *  الأكثر متابعين أولًا + خلط مثبّت البذرة للجدد في الأسفل.
 *  بنستدعي RPC ‏get_discover_profiles(p_limit, p_offset)‏ اللي بيرجع
 *  نفس صفوف العرض بالترتيب المرتب — ومبنحطش أي .order() بنفسنا عشان
 *  منلغيش ترتيب العرض الداخلي. البحث بالاسم/الاهتمام (الـ RPC مفيهوش
 *  بارامتر بحث) بيروح على select عادي من العرض من غير أي .order()
 *  برضه. لو الـ RPC/العرض مش متاحين، بنرجع []. */
export async function fetchDiscover(
  page: number,
  search: string,
  interest?: string | null,
): Promise<DiscoverProfile[]> {
  const s = search.trim();
  if (!s && !interest) {
    const { data, error } = await supabase.rpc('get_discover_profiles', {
      p_limit: PAGE,
      p_offset: page * PAGE,
    });
    if (!error && data) return (data ?? []) as DiscoverProfile[];
    // الـ RPC مش متاح — نقع على select عادي من غير ترتيب
  }
  let q = supabase.from('discover_profiles').select('*');
  q = q.range(page * PAGE, page * PAGE + PAGE - 1);
  if (s) q = q.or(`shown_name.ilike.%${s}%,username.ilike.%${s}%`);
  if (interest) q = q.contains('interests', [interest]);
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []) as DiscoverProfile[];
}

/** بحث في البوستات والوسائط — RPC من عقد الوكيل A (item 16):
 *  search_posts_media(p_q text, p_limit int) بترجع صفوف بوستات
 *  بنفس شكل get_timeline. لو الـ RPC لسه مش موجود بترجع []. */
export async function searchPostsMedia(
  q: string,
  limit = 20,
): Promise<Post[]> {
  const { data, error } = await supabase.rpc('search_posts_media', {
    p_q: q,
    p_limit: limit,
  });
  if (error || !data) return [];
  return data as Post[];
}

/** ملف آمن لمستخدم واحد عبر RPC — يعمل بالمعرف حتى لو غير قابل للاكتشاف.
 *  يقبل الـ UUID أو الكود العام (A-1…) — الكود بيتطبيع لحروف كبيرة. */
export async function fetchPublicProfile(userId: string): Promise<PublicProfile | null> {
  const key = userId.trim();
  if (isPublicCode(key)) {
    const { data, error } = await supabase.rpc('get_public_profile_by_code', {
      p_code: key.toUpperCase(),
    });
    if (error || !data) return null;
    return data as PublicProfile;
  }
  const { data, error } = await supabase.rpc('get_public_profile', { target: key });
  if (error || !data) return null;
  return data as PublicProfile;
}

export async function blockUser(myId: string, otherId: string): Promise<boolean> {
  const { error } = await supabase
    .from('blocks')
    .insert({ blocker_id: myId, blocked_id: otherId });
  return !error;
}

export async function unblockUser(myId: string, otherId: string): Promise<boolean> {
  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', myId)
    .eq('blocked_id', otherId);
  return !error;
}

export async function isBlockedByMe(myId: string, otherId: string): Promise<boolean> {
  const { data } = await supabase
    .from('blocks')
    .select('blocker_id')
    .eq('blocker_id', myId)
    .eq('blocked_id', otherId)
    .maybeSingle();
  return !!data;
}

export async function fetchBlockedUsers(myId: string): Promise<string[]> {
  const { data } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', myId);
  return (data ?? []).map((r) => r.blocked_id as string);
}

export async function reportUser(
  reporterId: string,
  reportedUserId: string,
  reason: string,
  messageId?: string,
  /** النص المفكوك للرسالة المُبلَّغ عنها — بيتبعت بس بموافقة صريحة
   *  من المستخدم في واجهة الإبلاغ (E2EE: من غيره الإدارة مش هتقدر
   *  تراجع رسالة مشفرة). */
  content?: string | null,
  /** عيّنات رسايل من المُبلَّغ عنه (البند 14): آخر 3 رسايل نصية
   *  منه في المحادثة، عشان الإدارة تراجع السياق مش رسالة واحدة. */
  samples?: { id: string; body: string; created_at: string }[] | null,
): Promise<boolean> {
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    reported_user_id: reportedUserId,
    reason,
    message_id: messageId ?? null,
    content: content ?? null,
    samples: samples ?? null,
  });
  return !error;
}
