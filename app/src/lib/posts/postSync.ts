// نظام مزامنة المنشورات: مصدر واحد لحالة اللايك وعدّاد التعليقات
// بين الفييد والبروفايل والبحث وتفاصيل المنشور (التعليقات).
// لايك من أي شاشة يحدّث كل البطاقات المعروضة فورًا، والحالة
// المعروفة بتفضل محفوظة لو البطاقة اتفكت واتركبت تاني قبل ما
// القائمة تتحدث من الخادم. وفوق ده اشتراك Realtime واحد على
// post_likes بيحرّك العدّاد لما أي حد تاني يعمل لايك.
import { supabase } from '../supabase';

export interface PostLikeState {
  liked: boolean;
  likes: number;
}

interface KnownLike extends PostLikeState {
  updatedAt: number;
  /** آخر لايك عملته أنا من الجهاز ده — يحمي من جلب قديم يرجع بعده */
  ownAt: number;
}

const likeStates = new Map<string, KnownLike>();
const likeListeners = new Map<string, Set<(s: PostLikeState) => void>>();
const commentCounts = new Map<string, number>();
const commentListeners = new Map<string, Set<(count: number) => void>>();

/** سقف الذاكرة: أقدم حالة معروفة بتتمسح لو عدّينا الحد ومحدش بيسمعها */
const MAX_KNOWN = 500;
function capKnown() {
  if (likeStates.size <= MAX_KNOWN) return;
  for (const id of likeStates.keys()) {
    if (likeStates.size <= MAX_KNOWN) break;
    if (!likeListeners.has(id)) likeStates.delete(id);
  }
}

function emitLike(postId: string, s: KnownLike) {
  likeListeners.get(postId)?.forEach((fn) => fn({ liked: s.liked, likes: s.likes }));
}

export function getKnownPostLike(postId: string): PostLikeState | undefined {
  const s = likeStates.get(postId);
  return s ? { liked: s.liked, likes: s.likes } : undefined;
}

/**
 * نشر حالة لايك جديدة (متفائلة/مؤكدة من الخادم/تراجع).
 * own=true لما اللايك مني أنا من الجهاز ده.
 */
export function publishPostLike(
  postId: string,
  state: PostLikeState,
  opts?: { own?: boolean },
) {
  if (!postId || !Number.isFinite(state.likes)) return;
  const prev = likeStates.get(postId);
  const now = Date.now();
  const next: KnownLike = {
    liked: state.liked,
    likes: Math.max(0, Math.round(state.likes)),
    updatedAt: now,
    ownAt: opts?.own ? now : (prev?.ownAt ?? 0),
  };
  likeStates.set(postId, next);
  capKnown();
  emitLike(postId, next);
}

/** بذرة أولى من بيانات الخادم — ما تكتبش فوق حالة معروفة أحدث */
export function seedPostLike(postId: string, state: PostLikeState) {
  if (!postId || likeStates.has(postId)) return;
  publishPostLike(postId, state);
}

/**
 * مزامنة من جلب خادم جديد (تحديث قائمة/فتح تفاصيل).
 * لو عملت لايك من الجهاز ده من ثواني، الجلب ممكن يكون بدأ قبل
 * اللايك ورجع بحالة قديمة — الحالة المعروفة تكسب وقتها.
 * بترجع الحالة اللي المفروض تتعرض.
 */
export function syncPostLikeFromServer(
  postId: string,
  server: PostLikeState,
): PostLikeState {
  const known = likeStates.get(postId);
  if (known && Date.now() - known.ownAt < 10_000) {
    return { liked: known.liked, likes: known.likes };
  }
  publishPostLike(postId, server);
  return server;
}

export function subscribePostLike(
  postId: string,
  fn: (s: PostLikeState) => void,
): () => void {
  let set = likeListeners.get(postId);
  if (!set) {
    set = new Set();
    likeListeners.set(postId, set);
  }
  set.add(fn);
  ensureLikeRealtime();
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) {
      likeListeners.delete(postId);
      scheduleLikeRealtimeRebuild();
    }
  };
}

// ---- Realtime: لايكات المنشورات المعروضة بس ----
// اشتراك مفلتر بـ post_id لكل منشور له مستمع، وبيتعاد بناؤه
// مجمّعًا لما مجموعة المعروض تتغير — بدل اشتراك جدول post_likes
// كله اللي كان بيقيّم RLS لكل تغيير عند كل مشترك.
let currentUserId: string | null = null;
let authWatched = false;
let likeChannel: ReturnType<typeof supabase.channel> | null = null;
let likeChannelKey = '';
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleLikeRealtimeRebuild() {
  if (rebuildTimer) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null;
    ensureLikeRealtime();
  }, 300);
}

function ensureLikeRealtime() {
  if (!authWatched) {
    authWatched = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        currentUserId = data.session?.user?.id ?? null;
      })
      .catch(() => {});
    supabase.auth.onAuthStateChange((_event, session) => {
      currentUserId = session?.user?.id ?? null;
    });
  }
  const postIds = [...likeListeners.keys()].slice(0, 100);
  const key = postIds.slice().sort().join(',');
  if (key === likeChannelKey && likeChannel) return;
  if (likeChannel) {
    void supabase.removeChannel(likeChannel);
    likeChannel = null;
  }
  likeChannelKey = key;
  if (!postIds.length) return;
  const channel = supabase.channel(
    `post-likes-sync-${Math.random().toString(36).slice(2, 8)}`,
  );
  likeChannel = channel;
  for (const postId of postIds) {
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'post_likes',
        filter: `post_id=eq.${postId}`,
      },
      (payload) => {
        const row = (
          payload.eventType === 'DELETE' ? payload.old : payload.new
        ) as { post_id?: string; user_id?: string } | null;
        const changedPostId = row?.post_id;
        if (!changedPostId) return;
        const known = likeStates.get(changedPostId);
        if (!known) return;
        const inserted = payload.eventType === 'INSERT';
        const mine = !!currentUserId && row?.user_id === currentUserId;
        if (mine && known.liked === inserted && Date.now() - known.ownAt < 15_000) {
          return;
        }
        publishPostLike(changedPostId, {
          liked: mine ? inserted : known.liked,
          likes: known.likes + (inserted ? 1 : -1),
        });
      },
    );
  }
  channel.subscribe((status) => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      if (likeChannel === channel) {
        likeChannel = null;
        likeChannelKey = '';
      }
      void supabase.removeChannel(channel);
      if (likeListeners.size > 0) {
        setTimeout(ensureLikeRealtime, 5000);
      }
    }
  });
}

// ---- عدّاد التعليقات (نفس النظام) ----
export function getKnownCommentsCount(postId: string): number | undefined {
  return commentCounts.get(postId);
}

export function publishCommentsCount(postId: string, count: number) {
  if (!postId || !Number.isFinite(count) || count < 0) return;
  commentCounts.set(postId, count);
  if (commentCounts.size > MAX_KNOWN) {
    for (const id of commentCounts.keys()) {
      if (commentCounts.size <= MAX_KNOWN) break;
      if (!commentListeners.has(id)) commentCounts.delete(id);
    }
  }
  commentListeners.get(postId)?.forEach((fn) => fn(count));
}

export function subscribeCommentsCount(
  postId: string,
  fn: (count: number) => void,
): () => void {
  let set = commentListeners.get(postId);
  if (!set) {
    set = new Set();
    commentListeners.set(postId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) commentListeners.delete(postId);
  };
}
