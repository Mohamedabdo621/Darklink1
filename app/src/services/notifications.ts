import { supabase } from '../lib/supabase';
import { getActiveConversation } from '../lib/chat/activeChat';
import type { AppNotification } from '../lib/types';
import { dedupeRequest } from '../lib/system/requestDedupe';

/** الإشعارات بتنتهي بعد 3 أيام — القايمة والشارة بيخفوا القديم،
 *  والتنضيف الفعلي من الداتابيز بيتم أسبوعيًا (weekly-backup.py)
 *  عشان RLS مش بيسمح للمستخدم يمسح صوفوه بنفسه. */
export const NOTIFICATION_RETENTION_DAYS = 3;

function retentionCutoffISO(): string {
  return new Date(
    Date.now() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

/** حجم صفحة الإشعارات — الشاشة بتكمّل بعدها عند التمرير لآخر القائمة */
export const NOTIFICATIONS_PAGE_SIZE = 60;

export async function fetchNotifications(
  userId: string,
  offset = 0,
): Promise<AppNotification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .gte('created_at', retentionCutoffISO())
    // ترتيب ثانوي بالمعرف: صفحات ثابتة حتى لو إشعارين بنفس اللحظة
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + NOTIFICATIONS_PAGE_SIZE - 1);
  if (error) throw error;
  return (data ?? []) as AppNotification[];
}

export function isMessageNotification(n: { type: string }): boolean {
  return n.type === 'new_message' || n.type === 'voice_note';
}

export function notificationConversationId(n: AppNotification): string | null {
  const cid = n.payload.conversation_id;
  return typeof cid === 'string' ? cid : null;
}

/** تجميع إشعارات الرسائل: مدخل واحد لكل محادثة (الأحدث ممثلًا،
 *  مع عدد الرسائل وكل المعرفات) بدل إغراق القائمة بصف لكل رسالة.
 *  باقي الأنواع تمر كما هي. الترتيب بالأحدث. */
export interface AggregatedNotification {
  item: AppNotification;
  /** عدد إشعارات الرسائل في المجموعة (1 لغير الرسائل) */
  count: number;
  ids: string[];
}

export function aggregateNotifications(
  items: AppNotification[],
): AggregatedNotification[] {
  const active = getActiveConversation();
  const byConv = new Map<string, AggregatedNotification>();
  const out: AggregatedNotification[] = [];
  for (const n of items) {
    if (isMessageNotification(n)) {
      const cid = notificationConversationId(n);
      // وانت جوه الشات: رسائله ما تظهرش في الإشعارات أصلًا
      if (cid && cid === active) continue;
      if (cid) {
        const existing = byConv.get(cid);
        if (existing) {
          existing.count += 1;
          existing.ids.push(n.id);
          // الممثل هو الأحدث؛ وغير المقروء يغلب حالة القراءة
          if (!n.is_read) existing.item = { ...existing.item, is_read: false };
          continue;
        }
        const agg: AggregatedNotification = { item: n, count: 1, ids: [n.id] };
        byConv.set(cid, agg);
        out.push(agg);
        continue;
      }
    }
    out.push({ item: n, count: 1, ids: [n.id] });
  }
  return out;
}

/** الشارة بنفس منطق القائمة: غير الرسائل بعددها، والرسائل
 *  بمحادثاتها (واحدة لكل محادثة)، ومحادثة الشات المفتوح بره الحساب. */
export function fetchUnreadNotifications(userId: string): Promise<number> {
  // الشارة بتتطلب من كذا مكان في نفس اللحظة: طلب واحد يكفي.
  // المفتاح فيه الشات المفتوح لأن النتيجة بتستثنيه.
  return dedupeRequest(
    `unread-notifications:${userId}:${getActiveConversation() ?? ''}`,
    () => fetchUnreadNotificationsOnce(userId),
  );
}

async function fetchUnreadNotificationsOnce(userId: string): Promise<number> {
  const { data, error } = await supabase
    .from('notifications')
    .select('type,payload')
    .eq('user_id', userId)
    .eq('is_read', false)
    .gte('created_at', retentionCutoffISO())
    .limit(500);
  if (error) throw error;
  const active = getActiveConversation();
  const convs = new Set<string>();
  let count = 0;
  for (const row of (data ?? []) as { type: string; payload: Record<string, unknown> }[]) {
    if (isMessageNotification(row)) {
      const cid = typeof row.payload?.conversation_id === 'string'
        ? row.payload.conversation_id
        : null;
      if (cid === active) continue;
      if (cid) {
        if (!convs.has(cid)) { convs.add(cid); count += 1; }
        continue;
      }
    }
    count += 1;
  }
  return count;
}

/** فتح الشات يمسح إشعارات رسائله من القائمة والشارة:
 *  تعليم كل إشعارات الرسائل غير المقروءة لهذه المحادثة مقروءة.
 *  فشل صامت — المحاولة الجاية عند رسالة جديدة أو فتح جديد. */
export async function clearConversationMessageNotifications(
  userId: string,
  conversationId: string,
): Promise<void> {
  try {
    const { data, error } = await supabase
      .from('notifications')
      .select('id')
      .eq('user_id', userId)
      .eq('is_read', false)
      .in('type', ['new_message', 'voice_note'])
      .contains('payload', { conversation_id: conversationId })
      .limit(200);
    if (error || !data?.length) return;
    await markNotificationsRead(data.map((r: { id: string }) => r.id));
  } catch {
    // صامت
  }
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);
}

/** تعليم إشعارات اتشافت فعلًا بس — فتح الشاشة أوفلاين ما يعلّمش
 *  حاجة ما اتعرضتش أصلًا. بيرجع نجاح الخادم عشان الشارة التفاؤلية
 *  ترجع لو التعليم فشل بدل ما تختفي كذبًا. */
export async function markNotificationsRead(ids: string[]): Promise<boolean> {
  if (!ids.length) return true;
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .in('id', ids)
    .eq('is_read', false);
  return !error;
}

/** تفاصيل عرض الإشعار: الفاعل (اسم/صورة) ومقتطف النص إن توفر فعلاً.
 *  حمولة الإشعار نفسها فقيرة (معرفات فقط، بلا اسم ولا نص)، فالتفاصيل
 *  تُجلب من العميل: الملف العام للفاعل، والرسالة/التعليق/المنشور
 *  يفكها محلياً بمفتاحه كما في الشات — فالمقتطف يظهر على جهاز صاحب
 *  الرسالة فقط، ولا يمر نص صريح بالخادم أو الإشعار. */
export interface NotificationActor {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface NotificationDetail {
  actor: NotificationActor | null;
  /** أول جزء من نص الرسالة/التعليق/المنشور، أو null إن لم يتوفر */
  excerpt: string | null;
  /** نوع الوسيط إن لم يكن نصاً (صورة/فيديو/صوت) لعرض وصف صادق */
  mediaKind: 'image' | 'video' | 'voice' | 'post' | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null;
}

/** معرف الفاعل حسب نوع الإشعار — مفاتيح الحمولة كما يكتبها الخادم:
 *  رسالة sender_id، إعجاب liker_id، تعليق commenter_id،
 *  منشور جديد author_id (في الستوري author_id هو صاحب الستوري نفسه،
 *  أي المستلم، فلا يُستخدم فاعلاً هناك). */
export function notificationActorId(n: AppNotification): string | null {
  const p = n.payload;
  const kind = str(p.kind);
  return (
    str(p.sender_id) ??
    str(p.from_user_id) ??
    str(p.liker_id) ??
    str(p.commenter_id) ??
    str(p.actor_id) ??
    (kind === 'post_new' ? str(p.author_id) : null)
  );
}

function clipExcerpt(text: string | null | undefined): string | null {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  // طلب Alex: الرسالة الطويلة يظهر منها كلمتان فقط وبعدهما نقاط،
  // والقصيرة (كلمتان أو أقل) تظهر كاملة.
  const words = clean.split(' ');
  return words.length > 2 ? `${words.slice(0, 2).join(' ')}…` : clean;
}

/** أقرب صف زمنياً قبل لحظة الإشعار (بهامش ثوانٍ لفرق إنشاء الصفين) */
function nearestBefore<T extends { created_at: string }>(
  rows: T[],
  atISO: string,
): T | null {
  const at = new Date(atISO).getTime() + 10_000;
  let best: T | null = null;
  for (const r of rows) {
    const ts = new Date(r.created_at).getTime();
    if (ts <= at && (!best || ts > new Date(best.created_at).getTime())) best = r;
  }
  return best ?? rows[0] ?? null;
}

export async function fetchNotificationDetails(
  items: AppNotification[],
  myId: string,
): Promise<Record<string, NotificationDetail>> {
  const out: Record<string, NotificationDetail> = {};
  if (!items.length) return out;
  const { fetchPublicProfile } = await import('./social');
  const { avatarSignedUrl } = await import('./profile');

  // الفاعلون: ملف عام واحد لكل معرف فريد
  const actorIds = [
    ...new Set(items.map(notificationActorId).filter((x): x is string => !!x)),
  ];
  const actors = new Map<string, NotificationActor>();
  // فشل جلب فاعل بيرمي الكل: المستدعي يسيب التفاصيل القديمة بدل
  // ما يكتب فوقها تفاصيل ناقصة بلا اسم/صورة (جذر الفراغ).
  // الملف المحذوف بيرجع null من الخدمة وبيتخطى عادي.
  await Promise.all(
    actorIds.map(async (id) => {
      const prof = await fetchPublicProfile(id);
      if (!prof) return;
      actors.set(id, {
        id,
        name: prof.display_name ?? prof.shown_name,
        avatarUrl: await avatarSignedUrl(prof.avatar_url).catch(() => null),
      });
    }),
  );

  // رسائل كل محادثة مرة واحدة، ثم مطابقة كل إشعار بأقرب رسالة له
  const convIds = [
    ...new Set(
      items
        .filter((n) => n.type === 'new_message' || n.type === 'voice_note')
        .map((n) => str(n.payload.conversation_id))
        .filter((x): x is string => !!x),
    ),
  ];
  const msgsByConv = new Map<string, MessageRow[]>();
  await Promise.all(
    convIds.map(async (cid) => {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', cid)
        .neq('sender_id', myId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      msgsByConv.set(cid, (data ?? []) as MessageRow[]);
    }),
  );

  // تعليقات المنشورات والستوريهات ومنشورات الإعجاب/الجديد
  const postIds = [
    ...new Set(
      items.map((n) => str(n.payload.post_id)).filter((x): x is string => !!x),
    ),
  ];
  const postBodies = new Map<string, string | null>();
  const commentsByPost = new Map<string, { user_id: string; body: string; created_at: string }[]>();
  await Promise.all(
    postIds.map(async (pid) => {
      const [
        { data: post, error: postError },
        { data: comments, error: commentsError },
      ] = await Promise.all([
        supabase.from('posts').select('body').eq('id', pid).maybeSingle(),
        supabase
          .from('post_comments')
          .select('user_id, body, created_at')
          .eq('post_id', pid)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);
      if (postError) throw postError;
      if (commentsError) throw commentsError;
      postBodies.set(pid, (post as { body?: string } | null)?.body ?? null);
      commentsByPost.set(pid, comments ?? []);
    }),
  );
  const storyIds = [
    ...new Set(
      items
        .filter((n) => str(n.payload.kind) === 'story_comment')
        .map((n) => str(n.payload.story_id))
        .filter((x): x is string => !!x),
    ),
  ];
  const storyComments = new Map<string, { user_id: string; body: string; created_at: string }[]>();
  await Promise.all(
    storyIds.map(async (sid) => {
      const { data, error } = await supabase
        .from('story_comments')
        .select('user_id, body, created_at')
        .eq('story_id', sid)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      storyComments.set(sid, data ?? []);
    }),
  );

  await Promise.all(
    items.map(async (n) => {
      const actorId = notificationActorId(n);
      const detail: NotificationDetail = {
        actor: actorId ? (actors.get(actorId) ?? null) : null,
        excerpt: null,
        mediaKind: null,
      };
      const kind = str(n.payload.kind);
      try {
        if (n.type === 'new_message' || n.type === 'voice_note') {
          const cid = str(n.payload.conversation_id);
          const rows = (cid ? msgsByConv.get(cid) : undefined) ?? [];
          const mine = actorId ? rows.filter((r) => r.sender_id === actorId) : rows;
          const msg = nearestBefore(mine.length ? mine : rows, n.created_at);
          if (msg) {
            if (msg.type === 'voice') detail.mediaKind = 'voice';
            else if (msg.type === 'image') detail.mediaKind = 'image';
            else if (msg.type === 'video') detail.mediaKind = 'video';
            else if (msg.type === 'post') detail.mediaKind = 'post';
            else if (msg.type === 'text' && !msg.is_deleted) {
              detail.excerpt = clipExcerpt(msg.body);
            }
          }
        } else if (kind === 'post_comment' || kind === 'post_comment_reply') {
          const pid = str(n.payload.post_id);
          const rows = (pid ? commentsByPost.get(pid) : undefined) ?? [];
          const mine = actorId ? rows.filter((r) => r.user_id === actorId) : rows;
          detail.excerpt = clipExcerpt(
            nearestBefore(mine.length ? mine : rows, n.created_at)?.body,
          );
        } else if (kind === 'story_comment') {
          const sid = str(n.payload.story_id);
          const rows = (sid ? storyComments.get(sid) : undefined) ?? [];
          const mine = actorId ? rows.filter((r) => r.user_id === actorId) : rows;
          detail.excerpt = clipExcerpt(
            nearestBefore(mine.length ? mine : rows, n.created_at)?.body,
          );
        } else if (kind === 'post_new' || kind === 'post_like') {
          const pid = str(n.payload.post_id);
          detail.excerpt = clipExcerpt(pid ? postBodies.get(pid) : null);
        }
      } catch {
        // مقتطف متعذر — الاسم والنص العام يكفيان بلا اختراع
      }
      out[n.id] = detail;
    }),
  );
  return out;
}

interface MessageRow {
  sender_id: string;
  type: string;
  body: string | null;
  is_deleted?: boolean;
  created_at: string;
}
