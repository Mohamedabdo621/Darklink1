// DARKLINK — خوارزمية Feed (جلسات ثابتة) — ربط العميل بالـ RPCs
// الجديدة في migration ‏20261217192000_today_server_changes.sql:
//   start_feed_session(p_just_published_post_id) -> {session_id,total,...}
//   get_feed_page(p_session_id, p_cursor, p_limit) -> {items,next_cursor,total}
//   mark_posts_seen(p_post_ids) -> int
// الهوية من auth.uid() خادميًا؛ العميل مبيبعتش user_id أبدًا.
//
// توافق آمن: الـ migration محلية ولسه ما اتطبقتش على الإنتاج، فأي
// فشل (الدالة مش موجودة PGRST202 / شبكة) بيرجع null والمتصل بيكمل
// بالتايم لاين القديم (get_timeline) — الرئيسية ما بتتكسرش قبل
// التطبيق ولا بعده. أول ما الـ RPCs تبقى حية، الجلسة بتشتغل لوحدها.
import { supabase } from '../lib/supabase';
import {
  clearJustPublishedPostId,
  peekJustPublishedPostId,
} from '../lib/justPublished';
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

/** صف get_feed_page ناقصه عدّادات إعادة النشر (مش في الـ migration) —
 *  بنكمّل القيم الافتراضية هنا عشان PostCard ميتعاملش مع undefined. */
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
 * ثم يحدّثه — عشان كده بتتنده مرة عند فتح الرئيسية/السحب للتحديث
 * بس، مش مع كل صفحة ولا كل رجوع للتبويب.
 * null = الـ RPC مش متاحة لسه/فشلت => ارجع للتايم لاين القديم.
 */
export async function startFeedSession(
  justPublishedPostId?: string | null,
): Promise<FeedSession | null> {
  // من غير معرّف صريح: خد آخر بوست اتنشر في الجلسة (createPost
  // بيحطه في justPublished) عشان يظهر فوق رغم إخفاء بوستاتي.
  const effectiveJustPublished =
    justPublishedPostId ?? peekJustPublishedPostId();
  try {
    const { data, error } = await supabase.rpc('start_feed_session', {
      p_just_published_post_id: effectiveJustPublished ?? null,
    });
    if (error || !data || typeof data !== 'object') return null;
    const d = data as { session_id?: unknown; total?: unknown };
    if (typeof d.session_id !== 'string' || !d.session_id) return null;
    // الجلسة بدأت والبوست دخلها — استهلك المعلّق عشان ما يتصدّرش تاني.
    if (effectiveJustPublished) clearJustPublishedPostId(effectiveJustPublished);
    return {
      sessionId: d.session_id,
      total: typeof d.total === 'number' ? d.total : 0,
    };
  } catch {
    return null;
  }
}

/** صفحة من جلسة ثابتة بـ Cursor بالموضع. null = فشل/جلسة منتهية. */
export async function fetchFeedPage(
  sessionId: string,
  cursor = 0,
  limit = FEED_PAGE_SIZE,
): Promise<FeedPage | null> {
  try {
    const { data, error } = await supabase.rpc('get_feed_page', {
      p_session_id: sessionId,
      p_cursor: cursor,
      p_limit: limit,
    });
    if (error || !data || typeof data !== 'object') return null;
    const d = data as {
      items?: unknown;
      next_cursor?: unknown;
      total?: unknown;
    };
    const items = Array.isArray(d.items) ? d.items : [];
    return {
      posts: items.map((r) => normalizeFeedPost(r as Record<string, unknown>)),
      nextCursor: typeof d.next_cursor === 'number' ? d.next_cursor : null,
      total: typeof d.total === 'number' ? d.total : items.length,
    };
  } catch {
    return null;
  }
}

// ---------------- Seen: تجميع وإرسال دفعات ----------------
// العميل بيبعت بس اللي ظهر فعلًا ≥50% لمدة ≥ثانية (viewability في
// HomeFeedList). هنا بنجمّع ونبعت دفعة واحدة كل ~1.5 ثانية بدل طلب
// لكل بوست، وبنمنع تكرار نفس البوست في الجلسة الواحدة. الخادم
// بيعيد التحقق من الرؤية وبيقصّ الدفعة عند 100.

const seenQueued = new Set<string>();
const seenSentThisSession = new Set<string>();
let seenTimer: ReturnType<typeof setTimeout> | null = null;
let seenFlushing = false;

export function queuePostsSeen(postIds: string[]): void {
  let added = false;
  for (const id of postIds) {
    if (!id || seenSentThisSession.has(id) || seenQueued.has(id)) continue;
    seenQueued.add(id);
    added = true;
  }
  if (!added || seenTimer) return;
  seenTimer = setTimeout(() => {
    seenTimer = null;
    void flushPostsSeen();
  }, 1500);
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
    if (error) {
      // الـ RPC مش حية لسه أو فشل عابر: رجّع الدفعة للطابور عشان
      // تتبعت مع الدفعة اللي بعدها، من غير حلقة إعادة فورية.
      for (const id of batch) seenQueued.add(id);
      return;
    }
    for (const id of batch) seenSentThisSession.add(id);
  } catch {
    for (const id of batch) seenQueued.add(id);
  } finally {
    seenFlushing = false;
    if (seenQueued.size > 0 && !seenTimer) {
      seenTimer = setTimeout(() => {
        seenTimer = null;
        void flushPostsSeen();
      }, 1500);
    }
  }
}
