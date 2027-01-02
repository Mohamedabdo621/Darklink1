import { supabase } from '../lib/supabase';
import type { FollowUser, PublicProfile } from '../lib/types';
import {
  parsePublicProfile,
  parsePublicProfiles,
} from '../lib/system/schemas';
import { dedupeRequest } from '../lib/system/requestDedupe';

const PAGE = 20;

/** الكود العام للحساب: حروف-أرقام (A-1، B-27، AB-3…) — غير حساس لحالة الأحرف */
export const PUBLIC_CODE_RE = /^[A-Za-z]+-\d+$/;

export function isPublicCode(v: string): boolean {
  return PUBLIC_CODE_RE.test(v.trim());
}

/**
 * تطبيع إدخال الكود العام: «a-1» و«A-1» و«a1» كلها A-1. الصيغة
 * بلا شرطة مقبولة لحرف واحد بس (a1) — اليوزر أقصر حاجة ٣ حروف
 * فمفيش التباس، أما «ab12» فيوزر محتمل وبيتفتش كيوزر مش ككود.
 */
export function normalizePublicCodeInput(v: string): string | null {
  const t = v.trim();
  const dashed = /^([A-Za-z]+)-(\d+)$/.exec(t);
  if (dashed) return `${dashed[1].toUpperCase()}-${dashed[2]}`;
  const bare = /^([A-Za-z])(\d+)$/.exec(t);
  if (bare) return `${bare[1].toUpperCase()}-${bare[2]}`;
  return null;
}

/** ترتيب نتيجة بحث أشخاص: مطابقة دقيقة (يوزر/كود/اسم) أولًا،
 *  بعدها بداية اليوزر/الكود، بعدها بداية الاسم، وبعدها أي احتواء. */
function discoverRank(p: PublicProfile, sLower: string, code: string | null): number {
  const username = (p.username ?? '').toLowerCase();
  const name = (p.shown_name ?? '').toLowerCase();
  const pCode = (p.public_code ?? '').toUpperCase();
  if (username === sLower || name === sLower || (code !== null && pCode === code)) return 0;
  if (username.startsWith(sLower) || (code !== null && pCode.startsWith(code))) return 1;
  if (name.startsWith(sLower)) return 2;
  return 3;
}

/** صفحة من نتائج الاكتشاف — تأتي من View آمنة لا تعرض بيانات حقيقية */
export async function fetchDiscover(
  page: number,
  search: string,
  interest?: string | null,
): Promise<PublicProfile[]> {
  // «@username» بتتفتش كـ username — الـ @ مش جزء من اليوزر نفسه
  const s = search.trim().replace(/^@+/, '');
  const code = s ? normalizePublicCodeInput(s) : null;
  let q = supabase
    .from('discover_profiles')
    .select('*')
    .order('created_at', { ascending: false })
    .range(page * PAGE, page * PAGE + PAGE - 1);
  if (s) {
    // نص البحث ما يتحقنش خام في فلتر PostgREST: فاصلة/قوس في الاسم
    // كانوا بيكسروا الفلتر ويرجعوا «لا نتائج» بصمت. القيمة بتتقتبس
    // وبتتهرب علامات الاقتباس والشرطة المائلة و% و_ بتاعة ilike.
    const esc = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[%_]/g, '\\$&');
    const clauses = [
      `shown_name.ilike."%${esc}%"`,
      `username.ilike."%${esc}%"`,
      `public_code.ilike."%${esc}%"`,
    ];
    // «a1» ما بيطابقش «A-1» بالاحتواء — الكود المطبّع بيتضاف صراحة
    if (code) clauses.push(`public_code.eq."${code}"`);
    q = q.or(clauses.join(','));
  }
  if (interest) q = q.contains('interests', [interest]);

  // المطابقة الدقيقة ممكن تكون بره أول صفحة (ترتيب الخادم بالأحدث
  // ونتائج الاحتواء كتير) — بتتجاب لوحدها بالتوازي وتتحط أولًا،
  // فاللي بيدوّر على يوزر/كود بعينه يلاقيه أول نتيجة دايمًا.
  // فشلها صامت: نتائج الصفحة العادية بتكمل لوحدها.
  const exactP: Promise<PublicProfile[]> =
    s && page === 0
      ? (async () => {
          const esc = s
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/[%_]/g, '\\$&');
          const clauses = [`username.ilike."${esc}"`, `shown_name.ilike."${esc}"`];
          if (code) clauses.push(`public_code.eq."${code}"`);
          let eq = supabase
            .from('discover_profiles')
            .select('*')
            .or(clauses.join(','))
            .limit(5);
          if (interest) eq = eq.contains('interests', [interest]);
          const { data, error } = await eq;
          if (error) return [];
          return parsePublicProfiles<PublicProfile>(data);
        })().catch(() => [])
      : Promise.resolve([]);

  const [{ data, error }, exact] = await Promise.all([q, exactP]);
  if (error) throw error;
  const rows = parsePublicProfiles<PublicProfile>(data);
  if (!s) return rows;
  const exactIds = new Set(exact.map((p) => p.id));
  const merged = [...exact, ...rows.filter((p) => !exactIds.has(p.id))];
  // ترتيب ثابت (stable): جوه نفس الرتبة ترتيب الخادم بالأحدث بيفضل
  const sLower = s.toLowerCase();
  return merged
    .map((p, i) => ({ p, i, rank: discoverRank(p, sLower, code) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.p);
}

/** ملف آمن لمستخدم واحد عبر RPC — يعمل بالمعرف حتى لو غير قابل للاكتشاف.
 *  يقبل الـ UUID أو الكود العام (A-1…) — الكود بيتطبيع لحروف كبيرة. */
export function fetchPublicProfile(userId: string): Promise<PublicProfile | null> {
  const key = userId.trim();
  // طلبات متزامنة لنفس الشخص من شاشات مختلفة = طلب سيرفر واحد.
  return dedupeRequest(`public-profile:${key.toLowerCase()}`, async () => {
  if (isPublicCode(key)) {
    const { data, error } = await supabase.rpc('get_public_profile_by_code', {
      p_code: key.toUpperCase(),
    });
    if (error) throw error;
    if (!data) return null;
    return parsePublicProfile<PublicProfile>(data);
  }
  const { data, error } = await supabase.rpc('get_public_profile', { target: key });
  if (error) throw error;
  if (!data) return null;
  return parsePublicProfile<PublicProfile>(data);
  });
}

/** تعيين قائمة الأصدقاء المقربين كاملة (ستوري close_friends).
 *  القائمة الحالية بتيجي في profile.close_friends. */
export async function setCloseFriends(ids: string[]): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_close_friends', {
    p_ids: [...new Set(ids)],
  });
  if (error) return false;
  // غياب تأكيد صريح من الخادم = فشل، مش نجاح وهمي
  return (data as { ok?: boolean } | null)?.ok === true;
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
  const { data, error } = await supabase
    .from('blocks')
    .select('blocker_id')
    .eq('blocker_id', myId)
    .eq('blocked_id', otherId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

export async function fetchBlockedUsers(myId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', myId)
    .limit(1000);
  if (error) throw error;
  return (data ?? []).map((r) => r.blocked_id as string);
}

export async function reportUser(
  reporterId: string,
  reportedUserId: string,
  reason: string,
  messageId?: string,
  /** النص المفكوك للرسالة المُبلَّغ عنها — بيتبعت بس بموافقة صريحة
   *  من المستخدم في واجهة الإبلاغ (من غيره الإدارة مش هتقدر
   *  تراجع رسالة مشفرة). */
  content?: string | null,
): Promise<boolean> {
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    reported_user_id: reportedUserId,
    reason,
    message_id: messageId ?? null,
    content: content ?? null,
  });
  return !error;
}

/** أصدقاء مشتركون لقائمة أشخاص في طلب واحد على الخادم بدل طلب
 *  لكل شخص. فشل الجلب بيرجع خريطة فاضية والقائمة بتفضل شغالة. */
export async function fetchMutuals(
  ids: string[],
): Promise<Record<string, { mutuals: FollowUser[]; total: number; iFollow: boolean }>> {
  if (!ids.length) return {};
  const { data, error } = await supabase.rpc('get_mutuals', { p_ids: ids.slice(0, 50) });
  if (error || !Array.isArray(data)) return {};
  const out: Record<string, { mutuals: FollowUser[]; total: number; iFollow: boolean }> = {};
  for (const row of data as {
    user_id: string;
    i_follow: boolean;
    total: number;
    mutuals: FollowUser[];
  }[]) {
    out[row.user_id] = {
      mutuals: row.mutuals ?? [],
      total: row.total ?? 0,
      iFollow: !!row.i_follow,
    };
  }
  return out;
}
