// DARKLINK — خوارزمية Feed 8/8/4 بلا نهاية (ربط العميل بالـ RPCs
// الموجودة على الخادم من migration ‏20261217192000_today_server_changes.sql):
//   start_feed_session(p_just_published_post_id) -> {session_id,total,...}
//   get_feed_page(p_session_id, p_cursor, p_limit) -> {items,next_cursor,total}
//   mark_posts_seen(p_post_ids) -> int
// الهوية من auth.uid() خادميًا؛ العميل مبيبعتش user_id أبدًا.
//
// كل الخلط بيحصل على الخادم: أول 20 = نمط (new, top, new, top,
// explore) ×4 = 8 جديدة منذ آخر زيارة / 8 أقوى غير مرئية / 4
// استكشاف، وملء من الباقي إن نقصت سلة، وحد بوستين متتاليين لنفس
// المؤلف على القائمة كلها، وبوستاتي مخفية إلا المنشور تواً، وكولداون
// 24 ساعة للمرئي، وfallback لأقدم مرئي عند نفاد الجديد. اللقطة
// ثابتة (حتى 200) والصفحات التالية 20 بـ Cursor بالموضع؛ عند نفاد
// اللقطة العميل بيبدأ جلسة جديدة ويكمّل (بلا نهاية).
//
// فشل RPC (مش موجودة/شبكة/جلسة منتهية) بيرمي الخطأ — مش null
// صالحة — والمتصل (الرئيسية) لازم يمسكه في catch ويحافظ على
// المعروض/الكاش القديم بدل كتابة فراغ فوقه (جذر الفراغ).
import { supabase } from '../lib/supabase';
import type { Post } from '../lib/types';

export const FEED_PAGE_SIZE = 20;

export interface FeedSession {
  sessionId: string;
  total: number;
}

export interface FeedPage {
  posts: Post[];
  nextCursor: number | null;
  total: number;
}

/** صف get_feed_page ناقصه عدّادات إعادة النشر (مش في الـ migration
 *  ولا هنضيف migration جديدة) — بنكمّل القيم الافتراضية هنا عشان
 *  PostCard ميتعاملش مع undefined. الحد: عدّاد إعادة النشر بيظهر 0
 *  في الرئيسية لحد ما الخادم يرجّعه. */
function normalizeFeedPost(row: Record<string, unknown>): Post {
  const p = row as unknown as Post;
  return {
    ...p,
    poll_votes: p.poll_votes ?? [],
    reposts_count: p.reposts_count ?? 0,
    reposted_by_me: p.reposted_by_me ?? false,
    saved_by_me: p.saved_by_me ?? false,
    following_author: p.following_author ?? false,
    likes_count: p.likes_count ?? 0,
    comments_count: p.comments_count ?? 0,
  };
}

/**
 * بدء جلسة Feed ثابتة (Snapshot). الخادم بيقرأ last_visit_at القديم
 * ثم يحدّثه — عشان كده بتتنده عند فتح الرئيسية/السحب للتحديث/نفاد
 * اللقطة بس، مش مع كل صفحة ولا كل رجوع للتبويب أو من التعليقات.
 * justPublishedPostId: بوستي المنشور تواً — الوحيد من بوستاتي اللي
 * بيظهر، ومعفى من الكولداون خادميًا.
 * فشل الـ RPC بيرمي الخطأ والمتصل يحافظ على المعروض القديم.
 */
export async function startFeedSession(
  justPublishedPostId?: string | null,
): Promise<FeedSession> {
  const { data, error } = await supabase.rpc('start_feed_session', {
    p_just_published_post_id: justPublishedPostId ?? null,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object') {
    throw new Error('start_feed_session: empty response');
  }
  const d = data as { session_id?: unknown; total?: unknown };
  if (typeof d.session_id !== 'string' || !d.session_id) {
    throw new Error('start_feed_session: missing session_id');
  }
  return {
    sessionId: d.session_id,
    total: typeof d.total === 'number' ? d.total : 0,
  };
}

/** صفحة من جلسة ثابتة بـ Cursor بالموضع. الفشل/انتهاء الجلسة
 *  بيرمي الخطأ والمتصل يحافظ على الصفحات المعروضة. */
export async function fetchFeedPage(
  sessionId: string,
  cursor = 0,
  limit = FEED_PAGE_SIZE,
): Promise<FeedPage> {
  const { data, error } = await supabase.rpc('get_feed_page', {
    p_session_id: sessionId,
    p_cursor: cursor,
    p_limit: limit,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object') {
    throw new Error('get_feed_page: empty response');
  }
  const d = data as {
    items?: unknown;
    next_cursor?: unknown;
    total?: unknown;
  };
  const items = (Array.isArray(d.items) ? d.items : []).filter(
    (r): r is Record<string, unknown> =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as { id?: unknown }).id === 'string',
  );
  return {
    posts: items.map(normalizeFeedPost),
    nextCursor: typeof d.next_cursor === 'number' ? d.next_cursor : null,
    total: typeof d.total === 'number' ? d.total : items.length,
  };
}

// ---------------- وسائط متعددة: جلب مجمّع ----------------
// كل PostCard كان بيستعلم post_media لوحده عند تركيبه (N+1:
// صفحة 20 بوست = 20 استعلام + توقيعات). هنا استعلام واحد لكل
// دفعة معرّفات (مقصوصة 40) وHomeFeedList بيوزّع النتيجة على
// البطاقات. الفشل (الجدول مش موجود/شبكة) بيرمي الخطأ والمتصل
// يعيد المحاولة لاحقًا محافظًا على الوسائط المعروضة؛ البطاقة في
// الحالة دي بتعرض media_path المفرد زي ما هو، فمفيش كسر.

export interface PostMediaItem {
  path: string;
  type: string | null;
}

export async function fetchPostMediaBatch(
  postIds: string[],
): Promise<Map<string, PostMediaItem[]>> {
  const ids = [...new Set(postIds.filter(Boolean))];
  const out = new Map<string, PostMediaItem[]>();
  for (const id of ids) out.set(id, []);
  if (ids.length === 0) return out;
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const { data, error } = await supabase
      .from('post_media')
      .select('post_id, media_path, media_type, position')
      .in('post_id', chunk)
      .order('position', { ascending: true });
    if (error) throw error;
    if (data) {
      for (const row of data) {
        const list = out.get(row.post_id as string);
        if (list) {
          list.push({
            path: row.media_path as string,
            type: (row.media_type as string | null) ?? null,
          });
        }
      }
    }
  }
  return out;
}

// ---------------- Seen: تجميع وإرسال دفعات ----------------
// العميل بيبعت بس اللي ظهر فعلًا ≥50% لمدة ≥ثانية (viewability في
// HomeFeedList). هنا بنجمّع ونبعت دفعة واحدة كل ~1.5 ثانية بدل طلب
// لكل بوست، وبنمنع تكرار نفس البوست طول تشغيل التطبيق (الكولداون
// 24 ساعة على الخادم، وإعادة الإرسال ملهاش لازمة). الخادم بيعيد
// التحقق من الرؤية وبيقصّ الدفعة عند 100.

const seenQueued = new Set<string>();
const seenSentThisRun = new Set<string>();
let seenTimer: ReturnType<typeof setTimeout> | null = null;
let seenFlushing = false;
let seenFailures = 0;

function scheduleSeenFlush(): void {
  if (seenTimer) return;
  // تراجع أسي عند الفشل المتكرر (RPC مش حية/شبكة واقعة): من 1.5
  // ثانية لحد 30 ثانية كحد أقصى — مفيش حلقة طلبات سريعة للأبد.
  const delay = Math.min(30_000, 1500 * 2 ** seenFailures);
  seenTimer = setTimeout(() => {
    seenTimer = null;
    void flushPostsSeen();
  }, delay);
}

export function queuePostsSeen(postIds: string[]): void {
  let added = false;
  for (const id of postIds) {
    if (!id || seenSentThisRun.has(id) || seenQueued.has(id)) continue;
    seenQueued.add(id);
    added = true;
  }
  if (added) scheduleSeenFlush();
}

/** إرسال الدفعة المعلّقة دلوقتي (عند مغادرة الشاشة/إغلاقها). */
export async function flushPostsSeen(): Promise<void> {
  if (seenTimer) {
    clearTimeout(seenTimer);
    seenTimer = null;
  }
  if (seenFlushing || seenQueued.size === 0) return;
  seenFlushing = true;
  const batch = [...seenQueued].slice(0, 100);
  for (const id of batch) seenQueued.delete(id);
  try {
    const { error } = await supabase.rpc('mark_posts_seen', {
      p_post_ids: batch,
    });
    if (error) throw error;
    seenFailures = 0;
    for (const id of batch) seenSentThisRun.add(id);
  } catch {
    // فشل عابر أو RPC مش حية: الدفعة ترجع للطابور وتتبعت مع
    // التراجع الأسي، من غير حلقة إعادة فورية.
    seenFailures += 1;
    for (const id of batch) seenQueued.add(id);
  } finally {
    seenFlushing = false;
    if (seenQueued.size > 0) scheduleSeenFlush();
  }
}

/** تصفير حالة Seen عند تبديل الحساب — بوستات اتعلّمت لحساب ما
 *  تتخطاش لحساب تاني في نفس تشغيل التطبيق. */
export function clearSeenState(): void {
  if (seenTimer) {
    clearTimeout(seenTimer);
    seenTimer = null;
  }
  seenQueued.clear();
  seenSentThisRun.clear();
  seenFailures = 0;
}
