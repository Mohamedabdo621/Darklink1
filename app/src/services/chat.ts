import { registerSignedUrlClearer, setCapped } from '../lib/media/signedUrlCache';
import { newLocalMessageId } from '../lib/chat/localId';
import { withTimeout } from '../lib/withTimeout';
import { logError } from './errorLog';
import i18n from '../i18n';
import { supabase } from '../lib/supabase';
import {
  decryptMediaBytes,
  encryptMediaBytes,
  getDecryptedTexts,
  peerHasSignal,
  sendEncryptedContent,
  sendEncryptedText,
  type PreparedEncryptedSend,
  type SignalEnvelopePayload,
} from '../lib/signal/signal';
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { compressImage } from '../lib/media/compressImage';
import { IMAGE_SIZES } from '../lib/media/imageSizes';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';

import { readLocalFileBytes } from '../lib/media/localFile';
import {
  deleteMedia,
  resolveMediaUrl,
  uploadMediaWithProgress,
} from '../lib/media/mediaStorage';
import type {
  Conversation,
  Message,
  MessageType,
  PublicProfile,
  ReplyPreview,
  SharedPostPreview,
  Story,
} from '../lib/types';

export async function getOrCreateConversation(
  otherId: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_or_create_conversation', {
    other: otherId,
    p_scope: 'public',
  });
  if (error) return null;
  return data as string;
}

export async function fetchConversations(myId: string): Promise<Conversation[]> {
  const { data, error } = await supabase
    .from('conversations')
    .select('*')
    .order('last_message_at', { ascending: false })
    // سقف توسّع: أحدث ٢٠٠ محادثة بس — من غيره القائمة بتكبر
    // بلا نهاية مع عدد المستخدمين وبتتنده مع كل رسالة (شارة).
    .limit(200);
  if (error) throw error;
  const all = (data ?? []) as Conversation[];
  // المحادثات المخفية عني لا تظهر في القائمة (تعود مع أي رسالة جديدة)
  return all.filter((c) => !(c.hidden_for ?? []).includes(myId));
}

/** إخفاء المحادثة من قائمتي فقط (حذف من القائمة — ليست حذفًا فعليًا) */
export async function hideConversation(conversationId: string): Promise<boolean> {
  const { error } = await supabase.rpc('hide_conversation', {
    p_conversation: conversationId,
  });
  return !error;
}

/** تبديل تثبيت/كتم محادثة للمستخدم الحالي */
export async function toggleConversationFlag(
  conversationId: string,
  flag: 'pinned_for' | 'muted_for',
): Promise<boolean> {
  const { error } = await supabase.rpc('toggle_conversation_flag', {
    p_conversation: conversationId,
    p_flag: flag,
  });
  return !error;
}

/** قبول/رفض طلب رسائل وارد (request_state=pending وأنا مش requested_by) */
export async function decideMessageRequest(
  conversationId: string,
  accept: boolean,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('decide_message_request', {
    p_conversation: conversationId,
    p_accept: accept,
  });
  if (error) return false;
  return (data as { ok?: boolean } | null)?.ok ?? true;
}

/** منع/السماح بتحميل وحفظ وسائط المحادثة عند الطرف التاني */
export async function setMediaDownloadBlock(
  conversationId: string,
  blocked: boolean,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_media_download_block', {
    p_conversation: conversationId,
    p_blocked: blocked,
  });
  if (error) return false;
  return (data as { ok?: boolean } | null)?.ok ?? true;
}

/** وقت آخر قراءة بتاعي في المحادثة (read_a_at/read_b_at حسب طرفي) */
export function myReadAt(conv: Conversation, myId: string): string | null {
  return (conv.user_a === myId ? conv.read_a_at : conv.read_b_at) ?? null;
}

/** وقت آخر قراءة للطرف التاني — أساس علامات الصح (تتعرض بس لو
 *  إيصالات القراءة مفعّلة عند الطرفين) */
export function peerReadAt(conv: Conversation, myId: string): string | null {
  return (conv.user_a === myId ? conv.read_b_at : conv.read_a_at) ?? null;
}

// ---------------- التفاعلات ----------------

export const REACTION_EMOJIS = ['❤️', '😂', '😮', '👍', '🔥'] as const;

interface ReactionRow {
  message_id: string;
  user_id: string;
  emoji: string;
}

/**
 * تجميع تفاعلات مجموعة رسائل: خريطة message_id -> ملخصات.
 * فشل الجلب بيرمي الخطأ — المستدعي لازم يسيب المعروض زي ما هو،
 * مش يصفّره كأن مفيش تفاعلات (فشل شبكة لحظي كان بيمسح الكبسولة).
 * التجميع بشخص-شخص: تفاعل واحد لكل شخص على الرسالة مهما وصلت
 * صفوف مكررة، وترتيب ثابت حسب REACTION_EMOJIS عشان الكبسولة
 * ما تقلبش ترتيبها بين جلب وجلب.
 */
export async function fetchReactions(
  messageIds: string[],
  myId: string,
): Promise<Record<string, { emoji: string; count: number; mine: boolean }[]>> {
  const out: Record<string, { emoji: string; count: number; mine: boolean }[]> = {};
  if (!messageIds.length) return out;
  // دفعات ٢٠٠ معرّف: قائمة الرسائل المحملة بتكبر مع التمرير،
  // وطلب in() واحد ضخم بيضغط على الخادم والرابط.
  const chunks: string[][] = [];
  for (let i = 0; i < messageIds.length; i += 200) {
    chunks.push(messageIds.slice(i, i + 200));
  }
  const parts = await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await supabase
        .from('message_reactions')
        .select('message_id, user_id, emoji')
        .in('message_id', chunk)
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as ReactionRow[];
    }),
  );
  const byMsg = new Map<string, Map<string, string>>();
  for (const r of parts.flat()) {
    const byUser = byMsg.get(r.message_id) ?? new Map<string, string>();
    byUser.set(r.user_id, r.emoji);
    byMsg.set(r.message_id, byUser);
  }
  for (const [mid, byUser] of byMsg) {
    const byEmoji = new Map<string, { count: number; mine: boolean }>();
    for (const [userId, emoji] of byUser) {
      const cur = byEmoji.get(emoji) ?? { count: 0, mine: false };
      cur.count += 1;
      if (userId === myId) cur.mine = true;
      byEmoji.set(emoji, cur);
    }
    out[mid] = [...byEmoji.entries()]
      .map(([emoji, v]) => ({ emoji, count: v.count, mine: v.mine }))
      .sort(
        (a, b) =>
          REACTION_EMOJIS.indexOf(a.emoji as (typeof REACTION_EMOJIS)[number]) -
          REACTION_EMOJIS.indexOf(b.emoji as (typeof REACTION_EMOJIS)[number]),
      );
  }
  return out;
}

/**
 * تثبيت تفاعلي على رسالة بقيمة مطلقة: إيموجي = ده تفاعلي (upsert
 * على المفتاح message_id+user_id فبيستبدل القديم، واحد لكل شخص)،
 * null = إزالة. القيمة المطلقة مقصودة: قرار الإزالة/التبديل بيتحسب
 * عند الضغطة من أحدث نية محلية، والكتابة نفسها ما تعتمدش على حالة
 * قديمة — فحتى لو وصلت متأخرة ما ترجّعش تفاعل أقدم فوق الأحدث
 * (المستدعي بيسلسل كتابات نفس الرسالة بترتيب الضغطات).
 */
export async function setMyReaction(
  messageId: string,
  myId: string,
  emoji: string | null,
): Promise<boolean> {
  if (emoji === null) {
    // .select() مقصودة: حذف RLS بيمنعه بيرجع نجاح بصفر صفوف محذوفة
    // بصمت (ده كان بيخلي التفاعل يفضل على الخادم) — فلازم نتأكد إن
    // صف اتحذف فعلياً، وغير كده فشل بيتسجّل والمستدعي يزامن من الخادم.
    const { data, error } = await supabase
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', myId)
      .select('message_id');
    if (error) {
      void logError(
        new Error(`setMyReaction/delete: ${error.code ?? ''} ${error.message}`),
        'chat/setMyReaction',
      );
      return false;
    }
    if (!data?.length) {
      void logError(
        new Error('setMyReaction/delete: no row deleted (RLS or already removed)'),
        'chat/setMyReaction',
      );
      return false;
    }
    return true;
  }
  const { error } = await supabase.from('message_reactions').upsert(
    { message_id: messageId, user_id: myId, emoji },
    { onConflict: 'message_id,user_id' },
  );
  if (error) {
    // تسجيل سبب الرفض الحقيقي (RLS التبديل كان بيترفض بصمت) بدل ابتلاعه
    void logError(
      new Error(`setMyReaction/upsert: ${error.code ?? ''} ${error.message}`),
      'chat/setMyReaction',
    );
    return false;
  }
  return true;
}

export async function fetchLastMessage(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<Message | null> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  const rows = (data ?? []) as Message[];
  await fillDecryptedBodies(rows, myIdentityId);
  // حذفتها للجميع وأنا المرسل: ما تظهرش عندي خالص — المعاينة
  // بتعدّيها للي قبلها. الطرف التاني بيشوف «رسالة محذوفة».
  return (
    rows.find((m) => !(m.is_deleted && myIdentityId && m.sender_id === myIdentityId)) ??
    null
  );
}

/** غير المقروء عندي: رسايل الطرف التاني بعد آخر قراءة ليّ
 *  (read_a_at/read_b_at حسب طرفي) — مش معتمد على read_at بتاع
 *  الرسالة، فبيفضل صح حتى لو إيصالات القراءة مقفولة.
 *  لو مفيش وقت قراءة لسه (محادثة قديمة قبل الأعمدة) بنرجع
 *  لحساب read_at القديم بدل عدّ كل الرسايل. */
export async function fetchUnreadCount(
  conversationId: string,
  myId: string,
): Promise<number> {
  const { data: conv, error: convError } = await supabase
    .from('conversations')
    .select('user_a, user_b, read_a_at, read_b_at')
    .eq('id', conversationId)
    .maybeSingle();
  if (convError) throw convError;
  const readAt = conv ? myReadAt(conv as Conversation, myId) : null;
  let q = supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .neq('sender_id', myId);
  q = readAt ? q.gt('created_at', readAt) : q.is('read_at', null);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/** غير المقروء لكل المحادثات باستعلام واحد بدل استعلامين لكل
 *  محادثة (N+1 كان بيضرب مع كل رسالة ريلتايم في الشارة والقائمة).
 *  نفس منطق fetchUnreadCount: بعد آخر قراءة ليّ، أو read_at فاضي
 *  لو مفيش وقت قراءة. الفشل بيرمي والمستدعي يحافظ على القديم. */
// عقد الخادم المتوقع: get_unread_counts() بلا وسائط (auth.uid())
// وترجع صفوف {conversation_id, unread_count}. لو الدالة لسه مش
// منشورة بنقع على الحساب العميل المحدود بدل كسر الشارة.
let unreadRpcMissing = false;
async function fetchUnreadCountsRpc(
  convIds: string[],
): Promise<Map<string, number> | null> {
  if (unreadRpcMissing || !convIds.length) return null;
  const { data, error } = await supabase.rpc('get_unread_counts');
  if (error) {
    const code = (error as { code?: string }).code ?? '';
    if (
      code === 'PGRST202' ||
      code === '42883' ||
      /get_unread_counts|function.*does not exist|schema cache/i.test(
        error.message ?? '',
      )
    ) {
      unreadRpcMissing = true;
      return null;
    }
    throw error;
  }
  const wanted = new Set(convIds);
  const map = new Map<string, number>(convIds.map((id) => [id, 0]));
  const rows = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? Object.entries(data as Record<string, unknown>).map(
          ([conversation_id, unread_count]) => ({
            conversation_id,
            unread_count,
          }),
        )
      : [];
  for (const row of rows as Record<string, unknown>[]) {
    const id = row.conversation_id;
    if (typeof id !== 'string' || !wanted.has(id)) continue;
    const n = Number(row.unread_count ?? row.count ?? row.unread ?? 0);
    map.set(id, Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
  }
  return map;
}

export async function fetchUnreadCountsBatch(
  convs: Conversation[],
  myId: string,
  excludeSenderId: string,
): Promise<Map<string, number>> {
  const map = new Map<string, number>(convs.map((c) => [c.id, 0]));
  if (!convs.length) return map;
  const rpcCounts = await fetchUnreadCountsRpc(convs.map((c) => c.id));
  if (rpcCounts) return rpcCounts;
  const readAtByConv = new Map(convs.map((c) => [c.id, myReadAt(c, myId)]));
  const readAts = [...readAtByConv.values()].filter((v): v is string => !!v);
  const earliest = readAts.length ? readAts.sort()[0] : null;
  const convIds = convs.map((c) => c.id);
  for (let i = 0; i < convIds.length; i += 100) {
    let q = supabase
      .from('messages')
      .select('conversation_id, created_at, read_at')
      .in('conversation_id', convIds.slice(i, i + 100))
      .neq('sender_id', excludeSenderId);
    q = earliest
      ? q.or(`read_at.is.null,created_at.gt.${earliest}`)
      : q.is('read_at', null);
    const { data, error } = await q
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) throw error;
    for (const r of (data ?? []) as {
      conversation_id: string;
      created_at: string;
      read_at: string | null;
    }[]) {
      const readAt = readAtByConv.get(r.conversation_id);
      const isUnread = readAt ? r.created_at > readAt : r.read_at === null;
      if (isUnread) map.set(r.conversation_id, (map.get(r.conversation_id) ?? 0) + 1);
    }
  }
  return map;
}

/** بيانات صفوف قائمة الشاتات دفعة واحدة بدل ٣ طلبات لكل صف بالتسلسل:
 *  بروفايلات الأطراف من discover_profiles بـ in() (واللي مش قابل
 *  للاكتشاف بييجي بـ RPC بالتوازي)، آخر رسالة لكل محادثة من استعلام
 *  رسائل واحد، وغير المقروء من استعلام واحد. أي فشل جزئي بيدهور
 *  الصف المعني بس (other/last فاضي) والمستدعي بيحافظ على المعروض. */
export interface ChatListRowData {
  other: PublicProfile | null;
  last: Message | null;
  unread: number;
}

export async function fetchChatListData(
  convs: Conversation[],
  myId: string,
  myIdentityId: string,
): Promise<Map<string, ChatListRowData>> {
  const out = new Map<string, ChatListRowData>();
  if (!convs.length) return out;
  const convIds = convs.map((c) => c.id);
  const otherIds = [...new Set(convs.map((c) => (c.user_a === myId ? c.user_b : c.user_a)))];

  const profilesP = (async (): Promise<Map<string, PublicProfile>> => {
    const map = new Map<string, PublicProfile>();
    const { data, error } = await supabase
      .from('discover_profiles')
      .select('*')
      .in('id', otherIds);
    if (!error) {
      for (const r of (data ?? []) as PublicProfile[]) map.set(r.id, r);
    }
    const missing = otherIds.filter((id) => !map.has(id));
    if (missing.length) {
      const fetched = await Promise.all(
        missing.map(async (id) => {
          const { data: one, error: e } = await supabase.rpc('get_public_profile', {
            target: id,
          });
          return !e && one ? (one as PublicProfile) : null;
        }),
      );
      for (const one of fetched) if (one) map.set(one.id, one);
    }
    return map;
  })();

  const lastP = (async (): Promise<Map<string, Message>> => {
    const map = new Map<string, Message>();
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .in('conversation_id', convIds)
      .order('created_at', { ascending: false })
      .limit(Math.min(1000, Math.max(100, convIds.length * 10)));
    if (error) throw error;
    const lastRows = (data ?? []) as Message[];
    await fillDecryptedBodies(lastRows, myIdentityId);
    for (const m of lastRows) {
      if (map.has(m.conversation_id)) continue;
      if (m.is_deleted && m.sender_id === myIdentityId) continue;
      map.set(m.conversation_id, m);
    }
    // محادثة آخر رسايلها بره حد الدفعة (محادثة نشيطة غطت على الباقي)
    // بتتجاب لوحدها بالتوازي بدل ما تظهر بلا معاينة
    const missing = convs.filter(
      (c) => c.last_message_at && !map.has(c.id),
    );
    if (missing.length) {
      const fetched = await Promise.all(
        missing.map(async (c) => [c.id, await fetchLastMessage(c.id, myIdentityId).catch(() => null)] as const),
      );
      for (const [id, m] of fetched) if (m) map.set(id, m);
    }
    return map;
  })();

  const unreadP = (async (): Promise<Map<string, number>> => {
    const rpcCounts = await fetchUnreadCountsRpc(convIds);
    if (rpcCounts) return rpcCounts;
    const map = new Map<string, number>(convIds.map((id) => [id, 0]));
    const readAtByConv = new Map(convs.map((c) => [c.id, myReadAt(c, myId)]));
    const readAts = [...readAtByConv.values()].filter((v): v is string => !!v);
    const earliest = readAts.length ? readAts.sort()[0] : null;
    let q = supabase
      .from('messages')
      .select('conversation_id, created_at, read_at')
      .in('conversation_id', convIds)
      .neq('sender_id', myIdentityId);
    q = earliest
      ? q.or(`read_at.is.null,created_at.gt.${earliest}`)
      : q.is('read_at', null);
    // سقف توسّع: أحدث ٥٠٠٠ غير مقروءة كفاية للشارة/الصفوف،
    // ومن غيره حساب متراكم قديم بيجرّ كل رسائله كل فتح.
    const { data, error } = await q
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) throw error;
    for (const r of (data ?? []) as { conversation_id: string; created_at: string; read_at: string | null }[]) {
      const readAt = readAtByConv.get(r.conversation_id);
      const isUnread = readAt ? r.created_at > readAt : r.read_at === null;
      if (isUnread) map.set(r.conversation_id, (map.get(r.conversation_id) ?? 0) + 1);
    }
    return map;
  })();

  const [profiles, last, unread] = await Promise.all([
    profilesP.catch(() => new Map<string, PublicProfile>()),
    lastP.catch(() => new Map<string, Message>()),
    unreadP.catch(() => new Map<string, number>()),
  ]);
  for (const c of convs) {
    const otherId = c.user_a === myId ? c.user_b : c.user_a;
    out.set(c.id, {
      other: profiles.get(otherId) ?? null,
      last: last.get(c.id) ?? null,
      unread: unread.get(c.id) ?? 0,
    });
  }
  return out;
}

/** ملء body للرسائل المشفرة (enc_version=3) من المخزن المحلي
 *  المفكوك على الجهاز. اللي لسه ما اتفكش يفضل body=null — حالة
 *  انتظار صامتة، عمر الظرف ما يظهر وعمر ما يطلع تنبيه. */
export async function fillDecryptedBodies(
  msgs: Message[],
  myIdentityId?: string | null,
): Promise<Message[]> {
  if (!myIdentityId) return msgs;
  const enc = msgs.filter((m) => m.enc_version === 3 && m.client_id);
  if (!enc.length) return msgs;
  const texts = await getDecryptedTexts(
    myIdentityId,
    enc.map((m) => m.client_id as string),
  );
  for (const m of enc) {
    const hit = texts.get(m.client_id as string);
    if (hit) {
      if (hit.body) m.body = hit.body;
      if (!m.shared_post_id && hit.sharedPostId) {
        m.shared_post_id = hit.sharedPostId;
      }
      if (!m.story_id && hit.storyId) m.story_id = hit.storyId;
      if (hit.durationSec != null) m.voice_duration = hit.durationSec;
      if (hit.waveform) m.waveform = hit.waveform;
    }
  }
  return msgs;
}

/** جلب معاينات الرسائل الأصلية لرسائل الرد (اقتباس) دفعة واحدة */
export async function fetchReplyPreviews(
  ids: string[],
  myIdentityId?: string | null,
): Promise<Map<string, ReplyPreview>> {
  const map = new Map<string, ReplyPreview>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return map;
  const { data, error } = await supabase
    .from('messages')
    .select(
      'id, conversation_id, sender_id, type, body, is_deleted, view_once, shared_post_id, client_id, enc_version',
    )
    .in('id', unique);
  if (error) throw error;
  const rows = (data ?? []) as (ReplyPreview & { conversation_id?: string })[];
  await fillDecryptedBodies(rows as unknown as Message[], myIdentityId);
  for (const row of rows) map.set(row.id, row as unknown as ReplyPreview);
  return map;
}

export async function fetchReplyPreview(
  id: string,
  myIdentityId?: string | null,
): Promise<ReplyPreview | null> {
  const map = await fetchReplyPreviews([id], myIdentityId);
  return map.get(id) ?? null;
}

/** جلب الستوريهات الأصلية لردود الستوري دفعة واحدة — null للّي اتمسحت
 *  (عشان المعاينة المصغّرة تعرف تفرّق بين "لسه متجابتش" و"مش موجودة"). */
export async function fetchStoryPreviews(ids: string[]): Promise<Map<string, Story | null>> {
  const map = new Map<string, Story | null>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return map;
  const { data, error } = await supabase
    .from('stories')
    .select('id, user_id, type, body, media_path, expires_at')
    .in('id', unique);
  // فشل الجلب مش «كل الستوريهات اتمسحت» — بيرمي والمستدعي
  // يحافظ على المعاينات القديمة بدل كتابة null فوقها.
  if (error) throw error;
  for (const row of (data ?? []) as Story[]) {
    // الانتهاء بيتحسب هنا (طبقة الخدمة) مش في الـ render — عشان
    // Date.now() في الـ render بيكسر قاعدة purity بتاعة React.
    row.expired = Date.now() > new Date(row.expires_at).getTime();
    map.set(row.id, row);
  }
  for (const id of unique) if (!map.has(id)) map.set(id, null);
  return map;
}

export async function fetchMessages(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    // ممنوع الرجوع فاضي بصمت: الشاشة كانت بتبان كأن الشات اختفى.
    // بنسجّل السبب ونرمي الخطأ عشان الواجهة تعرض إعادة محاولة.
    void logError(
      new Error(`fetchMessages: ${error.code ?? ''} ${error.message}`),
      'chat/fetchMessages',
    );
    throw error;
  }
  const msgs = ((data ?? []) as Message[]).filter(
    (m) => !(m.is_deleted && myIdentityId && m.sender_id === myIdentityId),
  );
  // فك التشفير ومعاينات الرد بالتوازي — ما يستنوش بعض
  const [, previews] = await Promise.all([
    fillDecryptedBodies(msgs, myIdentityId),
    fetchReplyPreviews(
      msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
      myIdentityId,
    ),
  ]);
  for (const m of msgs) {
    if (m.reply_to_id) m.reply_preview = previews.get(m.reply_to_id) ?? null;
  }
  return msgs;
}

/** رسائل أقدم من رسالة معيّنة (للنطّ لرسالة أصلية قديمة مش في آخر ١٠٠) */
export async function fetchMessagesBefore(
  conversationId: string,
  before: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .lt('created_at', before)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    void logError(
      new Error(`fetchMessagesBefore: ${error.code ?? ''} ${error.message}`),
      'chat/fetchMessagesBefore',
    );
    throw error;
  }
  const msgs = ((data ?? []) as Message[]).filter(
    (m) => !(m.is_deleted && myIdentityId && m.sender_id === myIdentityId),
  );
  // فك التشفير ومعاينات الرد بالتوازي — ما يستنوش بعض
  const [, previews] = await Promise.all([
    fillDecryptedBodies(msgs, myIdentityId),
    fetchReplyPreviews(
      msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
      myIdentityId,
    ),
  ]);
  for (const m of msgs) {
    if (m.reply_to_id) m.reply_preview = previews.get(m.reply_to_id) ?? null;
  }
  return msgs;
}

/**
 * بحث نصي في كل تاريخ المحادثة على الخادم (مش بس آخر ١٠٠ محمّلة):
 * أحدث ٢٠٠ مطابقة نصية (نص/تعليق منشور مشترك) بلا المحذوفة.
 * الرسائل المشفرة (enc_version=3) جسمها على الخادم فاضي فمش
 * بتظهر هنا — مطابقاتها المحلية المفكوكة بتتدمج في الشاشة.
 * الفشل بيرمي والمستدعي بيكمل بالمطابقات المحلية بصمت.
 */
export async function searchMessagesInConversation(
  conversationId: string,
  query: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const s = query.trim();
  if (!s) return [];
  // % و_ و\ بتاعة ilike بتتهرب — بحث حرفي زي ما المستخدم كتبه
  const esc = s.replace(/\\/g, '\\\\').replace(/[%_]/g, '\\$&');
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .in('type', ['text', 'post'])
    .eq('is_deleted', false)
    .ilike('body', `%${esc}%`)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  const msgs = (data ?? []) as Message[];
  await fillDecryptedBodies(msgs, myIdentityId);
  return msgs;
}

/**
 * نافذة رسائل حوالين وقت معيّن (للنطّ لمطابقة بحث أقدم من
 * المحمّل): الرسالة نفسها + اللي قبلها واللي بعدها، الأحدث أولًا
 * زي باقي قوائم الرسائل. الفشل بيرمي والمستدعي بيخرج بصمت.
 */
export async function fetchMessagesAround(
  conversationId: string,
  aroundIso: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const [olderRes, newerRes] = await Promise.all([
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .lte('created_at', aroundIso)
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .gt('created_at', aroundIso)
      .order('created_at', { ascending: true })
      .limit(40),
  ]);
  if (olderRes.error) throw olderRes.error;
  if (newerRes.error) throw newerRes.error;
  const byId = new Map<string, Message>();
  for (const m of [
    ...((newerRes.data ?? []) as Message[]),
    ...((olderRes.data ?? []) as Message[]),
  ]) {
    if (m.is_deleted && myIdentityId && m.sender_id === myIdentityId) continue;
    byId.set(m.id, m);
  }
  const msgs = [...byId.values()].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
  const [, previews] = await Promise.all([
    fillDecryptedBodies(msgs, myIdentityId),
    fetchReplyPreviews(
      msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
      myIdentityId,
    ),
  ]);
  for (const m of msgs) {
    if (m.reply_to_id) m.reply_preview = previews.get(m.reply_to_id) ?? null;
  }
  return msgs;
}

/** مستمعو «اتقرت محادثة» — قائمة المحادثات وشارة التبويب بيصفّروا
 *  العلامة فورًا من غير انتظار ريلتايم أو إعادة جلب. الحدث بيتنشر
 *  متفائلًا عند بدء التعليم (الفتح = قراءة)؛ ولو فشل التعليم خادميًا
 *  بعد كل المحاولات، تحديث الأعداد عند الرجوع للقائمة بيرجّع الحقيقة. */
const conversationReadListeners = new Set<(conversationId: string) => void>();

export function onConversationRead(
  cb: (conversationId: string) => void,
): () => void {
  conversationReadListeners.add(cb);
  return () => {
    conversationReadListeners.delete(cb);
  };
}

function emitConversationRead(conversationId: string): void {
  for (const cb of conversationReadListeners) {
    try {
      cb(conversationId);
    } catch {
      // مستمع وقع ما يوقفش الباقي ولا التعليم نفسه
    }
  }
}

/** تعليم المحادثة مقروءة عندي — دايمًا عند فتح الشات، حتى لو
 *  إيصالات القراءة مقفولة أو المحادثة لسه طلب: الخادم بيحرّك علامة
 *  غير المقروء بتاعتي (read_a_at/read_b_at) دايمًا، وبيبوّب إيصال
 *  القراءة للطرف التاني (read_at) على الإعدادات وحالة القبول.
 *  قبل كده العميل ماكانش بينادي أصلًا في الحالتين دول فالعلامة
 *  بتفضل في القائمة والشارة للأبد. خطأ الـ RPC بييجي في { error }
 *  مش استثناء — بيتفحص وبيتعاد 3 مرات بتراجع، صامت للمستخدم. */
export async function markConversationRead(
  conversationId: string,
): Promise<boolean> {
  emitConversationRead(conversationId);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { error } = await supabase.rpc('mark_conversation_read', {
        p_conversation: conversationId,
      });
      if (!error) return true;
    } catch {
      // شبكة — المحاولة الجاية تحت
    }
    if (attempt < 2)
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  return false;
}

/** تعليم رسايل الطرف التاني في المحادثة إنها وصلت جهازي (مرة واحدة
 *  خادميًا). الوصول بيحصل حتى لو إيصالات القراءة مقفولة — زي واتساب:
 *  قفل الإيصالات بيخفي القراءة بس، مش الوصول. فشل صامت دايمًا. */
export async function markMessagesDelivered(conversationId: string): Promise<void> {
  try {
    await supabase.rpc('mark_messages_delivered', {
      p_conversation_id: conversationId,
    });
  } catch {
    // صامت: المحاولة الجاية عند فتح الشات/القائمة هتعلّمها
  }
}

/** مزامنة «اتسمع» الجارية/الناجحة في الجلسة دي — دوسات تشغيل
 *  متكررة أو فقاعات كتير لنفس الرسالة ما تبعتش RPC مكرر. */
const voicePlayedSyncing = new Map<string, Promise<boolean>>();
const voicePlayedSynced = new Set<string>();

/** تعليم فويس الطرف التاني إنه اتسمع فعلًا (أول تشغيل عندي) —
 *  خادميًا مرة واحدة، فيزرق المايك عند الطرفين (عادي أو مشفر:
 *  الـ RPC بيشتغل على صف الرسالة نفسه). مستقل عن إيصالات القراءة
 *  بقرار المنتج: قفلها بيخفي الصح الزرق بس. خطأ الـ RPC بييجي في
 *  { error } مش استثناء، فبيتفحص صراحة وبيتعاد 3 مرات بتراجع —
 *  ولو فشل خالص بيرجع false فالمحاولة الجاية (إعادة تشغيل/فتح
 *  الشات) تعيد المزامنة من العلامة المحلية. فشل صامت للمستخدم:
 *  المايك المحلي بيزرق عند المستلم في كل الأحوال. */
export function markVoicePlayed(
  messageId: string,
  accountId?: string | null,
): Promise<boolean> {
  // المفتاح بالحساب: تبديل الحساب أثناء مزامنة ما يورّثش نجاح
  // حساب لحساب تاني ما علّمش الرسالة أصلًا
  const syncKey = `${accountId ?? ''}:${messageId}`;
  if (voicePlayedSynced.has(syncKey)) return Promise.resolve(true);
  const inFlight = voicePlayedSyncing.get(syncKey);
  if (inFlight) return inFlight;
  const run = (async (): Promise<boolean> => {
    for (const delayMs of [0, 800, 2500]) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        const { error } = await supabase.rpc('mark_voice_played', {
          p_message_id: messageId,
        });
        if (!error) {
          if (voicePlayedSynced.size > 2000) voicePlayedSynced.clear();
          voicePlayedSynced.add(syncKey);
          return true;
        }
      } catch {
        // شبكة: جرّب المحاولة اللي بعدها
      }
    }
    return false;
  })();
  voicePlayedSyncing.set(syncKey, run);
  void run.finally(() => {
    if (voicePlayedSyncing.get(syncKey) === run) {
      voicePlayedSyncing.delete(syncKey);
    }
  });
  return run;
}

/** تعليم كل الوارد غير المُسلَّم في كل المحادثات دفعة واحدة — عند
 *  تحميل قائمة المحادثات، عشان المرسل يشوف علامتين حتى لو ما فتحتش
 *  الشات نفسه. استعلام واحد لمعرفة المحادثات المعنية، وبعدها RPC
 *  لكل محادثة بالتوازي. فشل صامت. */
export async function markAllIncomingDelivered(myId: string): Promise<void> {
  try {
    const { data, error } = await supabase
      .from('messages')
      .select('conversation_id')
      .is('delivered_at', null)
      .neq('sender_id', myId)
      .limit(500);
    if (error || !data?.length) return;
    const convIds = [
      ...new Set(
        (data as { conversation_id: string }[]).map((r) => r.conversation_id),
      ),
    ];
    await Promise.all(convIds.map((id) => markMessagesDelivered(id)));
  } catch {
    // صامت
  }
}

/** حقول صف الرسالة اللي الـ RPC الذرّي بياخدها جنب الظروف. */
interface SignalMessageFields {
  replyToId?: string | null;
  storyId?: string | null;
  sharedPostId?: string | null;
  mediaPath?: string | null;
  thumbnailPath?: string | null;
  voiceDuration?: number | null;
  waveform?: number[] | null;
  viewOnce?: boolean;
}

/** إرسال ذرّي واحد: صف الرسالة (enc_version=3, body=null) وكل
 *  ظروف سيجنال في transaction خادمية واحدة عبر send_signal_message
 *  — مفيش ظرف يتيم من غير صف ولا صف من غير ظرف. إعادة المحاولة
 *  بنفس client_id بترجّع نفس الصف (duplicate) وبتدخل أي ظرف
 *  ناقص بس، فالرد الضايع ما يكررش الرسالة. */
async function sendSignalMessage(
  conversationId: string,
  clientId: string,
  type: 'text' | 'voice' | 'image' | 'post',
  envelopes: SignalEnvelopePayload[],
  fields: SignalMessageFields = {},
): Promise<Message | null> {
  try {
    // مهلة زمنية: طلب معلّق شبكيًا ميفضلش مجمّد طابور الإرسال للأبد
    const res = await withTimeout(
      Promise.resolve(
        supabase.rpc('send_signal_message', {
          p_conversation_id: conversationId,
          p_client_id: clientId,
          p_type: type,
          p_envelopes: envelopes,
          p_reply_to_id: fields.replyToId ?? null,
          p_story_id: fields.storyId ?? null,
          p_shared_post_id: fields.sharedPostId ?? null,
          p_media_path: fields.mediaPath ?? null,
          p_thumbnail_path: fields.thumbnailPath ?? null,
          p_voice_duration: fields.voiceDuration ?? null,
          p_waveform: fields.waveform ?? null,
          p_view_once: fields.viewOnce ?? false,
        }),
      ),
      15_000,
      'sendSignalMessage',
    );
    if (res.error) {
      lastSendError = res.error.message;
      // تسجيل السبب الحقيقي (غير حد السرعة المتوقع) بدل ابتلاعه صامتًا
      if (!isRateLimitError(res.error.message)) {
        void logError(
          new Error(
            `sendSignalMessage: ${res.error.code ?? ''} ${res.error.message}`,
          ),
          'chat/sendSignalMessage',
        );
      }
      return null;
    }
    const data = res.data as (Message & { duplicate?: boolean }) | null;
    if (!data?.id) {
      lastSendError = 'network:send_signal_message_empty';
      void logError(
        new Error('sendSignalMessage: empty rpc result'),
        'chat/sendSignalMessage',
      );
      return null;
    }
    delete data.duplicate;
    lastSendError = null;
    return data;
  } catch (e) {
    lastSendError = `network:${e instanceof Error ? e.message : 'send_failed'}`;
    void logError(e, 'chat/sendSignalMessage');
    return null;
  }
}

/** الحفظ المحلي المفكوك بعد نجاح الـ RPC بس. فشله ما يلغييش
 *  إرسالًا وصل فعلًا: بنسجّله ونرجّع الصف، والفقاعة بتتملي من
 *  الصف نفسه في الجلسة دي. */
async function commitPreparedLocal(
  prepared: PreparedEncryptedSend,
): Promise<void> {
  try {
    await prepared.commitLocal();
  } catch (e) {
    void logError(e, 'chat/commitLocal');
  }
}

/** حد سرعة الرسايل على السيرفر (trigger على messages): أكتر من 20 رسالة
 *  في الدقيقة أو 300 في اليوم — sendSignalMessage() بترجع null والخطأ بيبقى
 *  `rate_limit_minute: ...` أو `rate_limit_day: ...`. الخطأ بيتسجّل هنا
 *  عشان المتصل يقراه بعد ما send*Message ترجع null ويميز حد السرعة
 *  عن فشل الشبكة — بدل فشل صامت أو رسالة "خطأ" عامة. */
let lastSendError: string | null = null;

/** نص آخر خطأ إرسال (null لو آخر إرسال نجح). */
export function getLastChatSendError(): string | null {
  return lastSendError;
}

/** تصفير آخر خطأ إرسال قبل محاولة جديدة — عشان خطأ قديم من محاولة
 *  سابقة ميتفسّرش على إنه سبب فشل المحاولة دي. */
export function clearChatSendError(): void {
  lastSendError = null;
}

export const SIGNAL_UPDATE_REQUIRED = 'signal_update_required';
export function isSignalUpdateRequiredError(err: string | null): boolean {
  return !!err && err.includes(SIGNAL_UPDATE_REQUIRED);
}
export function isSignalIdentityConflictError(err: string | null): boolean {
  return !!err && err.includes('signal_identity_conflict');
}

export function isRateLimitError(err: string | null): boolean {
  return !!err && err.includes('rate_limit_');
}

/** رسالة عربية واضحة لحد السرعة (null لو الخطأ مش حد سرعة) — للدقيقة
 *  رسالة الاستنّاء، ولليوم رسالة بكرا. */
export function rateLimitMessage(err: string | null): string | null {
  if (!isRateLimitError(err)) return null;
  if (err?.includes('rate_limit_day')) {
    return i18n.t('misc.dailyLimitReached');
  }
  return i18n.t('misc.sendingTooFastBody');
}

/** حظر مؤكد بس: الخادم بيرمي exception نصها 'blocked' بالظبط لما
 *  يكون فيه حظر فعلي. أي خطأ تاني (شبكة/RLS/جلسة) مش حظر ومينفعش
 *  يتعرض للمستخدم على إنه حظر. */
export function isConfirmedBlockError(err: string | null): boolean {
  return err?.trim() === 'blocked';
}

/** سبب فشل الإرسال بصياغة مفهومة للمستخدم — الحظر بس لو مؤكد من
 *  الخادم، وغيره السبب الحقيقي (شبكة/جلسة/غير مسموح/نص الخطأ). */
export function chatSendErrorMessage(err: string | null): string {
  const rl = rateLimitMessage(err);
  if (rl) return rl;
  if (isSignalUpdateRequiredError(err)) {
    return i18n.t('chat.peerUpdateRequired');
  }
  if (isSignalIdentityConflictError(err)) {
    return i18n.t('chat.signalIdentityConflict');
  }
  if (isConfirmedBlockError(err)) return i18n.t('chat.blockedNotice');
  if (!err) return i18n.t('chat.sendFailedGeneric');
  if (/network|fetch|timeout|timed out|connection/i.test(err)) {
    return i18n.t('chat.sendFailed');
  }
  if (/not_authenticated|not authenticated|jwt|session|auth/i.test(err)) {
    return i18n.t('chat.sendFailedSession');
  }
  if (/row-level security|not_participant|not_request|permission/i.test(err)) {
    return i18n.t('chat.sendFailedNotAllowed');
  }
  return i18n.t('chat.sendFailedReason', { reason: err.trim().slice(0, 160) });
}

/** الطرف التاني لازم يكون عنده هوية سيجنال قبل أي إرسال خاص.
 *  مفيش جسر نص عادي: غياب الهوية = حالة «لازم يحدّث» صريحة،
 *  وفشل الفحص = خطأ شبكي قابل لإعادة المحاولة. */
async function requireSignalPeer(
  conversationId: string,
  senderId: string,
): Promise<string | null> {
  let peerId: string | null = null;
  try {
    peerId = await conversationPeer(conversationId, senderId);
  } catch (e) {
    lastSendError = `network:${e instanceof Error ? e.message : 'peer_check_failed'}`;
    return null;
  }
  if (!peerId) {
    lastSendError = 'not_participant';
    return null;
  }
  let ready = false;
  try {
    ready = await peerHasSignal(peerId);
  } catch (e) {
    lastSendError = `network:${e instanceof Error ? e.message : 'peer_check_failed'}`;
    return null;
  }
  if (!ready) {
    lastSendError = SIGNAL_UPDATE_REQUIRED;
    return null;
  }
  return peerId;
}

export async function sendTextMessage(
  conversationId: string,
  senderId: string,
  body: string,
  replyToId?: string | null,
  /** الستوري اللي الرد ده عليها — النص نفسه مشفر زي أي رسالة */
  storyId?: string | null,
  clientId?: string | null,
) {
  const text = body.trim();
  const stableClientId = clientId ?? newLocalMessageId();
  const peerId = await requireSignalPeer(conversationId, senderId);
  if (!peerId) return null;
  let prepared: PreparedEncryptedSend;
  try {
    prepared = await sendEncryptedText(
      senderId,
      peerId,
      conversationId,
      stableClientId,
      text,
      replyToId ?? null,
      storyId ?? null,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'signal_failed';
    lastSendError = msg.includes('signal_identity_conflict')
      ? 'signal_identity_conflict'
      : `signal:${msg}`;
    void logError(e, 'chat/signalSend');
    return null;
  }
  const row = await sendSignalMessage(
    conversationId,
    stableClientId,
    'text',
    prepared.envelopes,
    { replyToId: replyToId ?? null, storyId: storyId ?? null },
  );
  if (!row) return null;
  await commitPreparedLocal(prepared);
  row.body = text;
  return row;
}

/** مشاركة منشور/فيديو ككارت جوه الشات (type='post' + shared_post_id) —
 *  بلا رابط موقع أبدًا. التعليق الاختياري بيروح في body وبيتعرض تحت
 *  الكارت. الخادم بيرفضها في طلبات الرسائل المعلقة (نص بس) ولو
 *  المرسل مش قادر يشوف المنشور أصلًا. */
export async function sendSharedPostMessage(
  conversationId: string,
  senderId: string,
  postId: string,
  caption?: string | null,
  clientId?: string | null,
) {
  const stableClientId = clientId ?? newLocalMessageId();
  const peerId = await requireSignalPeer(conversationId, senderId);
  if (!peerId) return null;
  const text = caption?.trim() ? caption.trim().slice(0, 500) : null;
  let prepared: PreparedEncryptedSend;
  try {
    prepared = await sendEncryptedContent(
      senderId,
      peerId,
      {
        kind: 'post',
        conversationId,
        clientId: stableClientId,
        body: text ?? '',
        caption: text,
        sharedPostId: postId,
        replyToId: null,
      },
      {
        clientId: stableClientId,
        conversationId,
        body: text ?? '',
        replyToId: null,
        kind: 'post',
        sharedPostId: postId,
        caption: text,
      },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'signal_failed';
    lastSendError = msg.includes('signal_identity_conflict')
      ? 'signal_identity_conflict'
      : `signal:${msg}`;
    void logError(e, 'chat/signalSharedPost');
    return null;
  }
  // shared_post_id بيانات وصفية للكارت؛ التعليق نفسه جوه الظرف بس
  const row = await sendSignalMessage(
    conversationId,
    stableClientId,
    'post',
    prepared.envelopes,
    { sharedPostId: postId, replyToId: null },
  );
  if (!row) return null;
  await commitPreparedLocal(prepared);
  if (text) row.body = text;
  return row;
}

/** حالة طلب الرسائل لمحادثة — ورقة المشاركة بتفحصها قبل إرسال كارت
 *  منشور عشان المعلّق/المرفوض ميتضربش في رفض خادمي صامت. */
export async function fetchConversationRequestState(
  conversationId: string,
): Promise<'accepted' | 'pending' | 'declined' | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select('request_state')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const state = (data as { request_state?: string }).request_state;
  return state === 'pending' || state === 'declined' ? state : 'accepted';
}

/** كاش معاينة المنشور المشترك (دقيقة) — إعادة رسم الفقاعات/التنقل
 *  رايح جاي مبيضربش الخادم كل مرة، والانتهاء القصير بيخلي حذف
 *  المنشور أو تحوّله لخاص يبان بسرعة كـ«مش متاح». */
const sharedPostCache = new Map<
  string,
  { at: number; value: SharedPostPreview | null }
>();
// رؤية المعاينة مربوطة بالحساب اللي جابها (خاص/محظور/متابَع)،
// فبتتسجل في مسح الخروج/الانتهاء/التبديل زي كاشات الروابط
// الموقّعة — ما تخدمش حساب تاني ولو لسه في دقيقتها.
registerSignedUrlClearer(() => sharedPostCache.clear());

/** معاينة كارت المنشور المشترك من get_shared_post — null لو المنشور
 *  محذوف/مخفي/خاص مش متابَع/محظور (الواجهة تعرض «المنشور ده مش
 *  متاح» بلا أي بيانات عنه). */
export async function fetchSharedPost(
  postId: string,
): Promise<SharedPostPreview | null> {
  const hit = sharedPostCache.get(postId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const { data, error } = await supabase.rpc('get_shared_post', {
    p_post_id: postId,
  });
  // فشل الشبكة بيرمي ومبيتخزّنش في الكاش كـ«مش متاح» — null
  // بتفضل معناها الحقيقي بس: محذوف/مخفي/خاص/محظور.
  if (error) throw error;
  const value =
    data && typeof data === 'object' ? (data as SharedPostPreview) : null;
  setCapped(sharedPostCache, postId, { at: Date.now(), value });
  return value;
}

/** حذف ملف مرفوع من التخزين — لما إدخال الرسالة يفشل بعد نجاح الرفع،
 *  عشان الملف ميبقاش يتيم في الـ bucket. */
export async function deleteChatFile(
  bucket: 'chat-media' | 'voice-notes',
  path: string,
): Promise<void> {
  await deleteMedia(bucket, path);
}

/** نتيجة فتح رسالة مرة واحدة — العقد الخادمي النهائي:
 *  أول فتح: {status:'opened', type, bucket, media_path, thumbnail_path}
 *  (المسار قبل المسح خادميًا من الصف)؛ أو {status:'already_viewed'}
 *  أو {status:'expired'} بلا وسائط — حالة نهائية. العميل بيعرض/
 *  بيشغّل من المسار المرجع، وبيحذف التخزين عند الإغلاق
 *  (deleteViewOnceStorage) مش لحظة الفتح. */
/** الطرف التاني في المحادثة (أو null لو مش معروف) */
/** بيرمي خطأ لو الاستعلام فشل — الفشل مش «مفيش طرف»، وممنوع
 *  يتحول لوسائط عادية. null بس لما مفيش طرف فعلًا. */
async function conversationPeer(
  conversationId: string,
  senderId: string,
): Promise<string | null> {
  const { data: conv, error } = await supabase
    .from('conversations')
    .select('user_a,user_b')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!conv) return null;
  const peer = conv.user_a === senderId ? conv.user_b : conv.user_a;
  return peer && peer !== senderId ? peer : null;
}

export interface SendChatMediaOpts {
  conversationId: string;
  senderId: string;
  kind: 'image' | 'voice';
  localUri: string;
  ext: string;
  contentType: string;
  replyToId?: string | null;
  viewOnce?: boolean;
  caption?: string | null;
  durationSec?: number;
  waveform?: number[] | null;
  clientId?: string | null;
  /** تقدم رفع الوسائط الحقيقي 0..1 — نسبة صغيرة على الفقاعة */
  onProgress?: (ratio: number) => void;
}

/** إرسال صورة/فويس مشفر دايمًا: البايتات بتتقفل على الجهاز
 *  بمفتاح عشوائي لكل ملف، والمفتاح والبيانات جوه ظرف سيجنال،
 *  وصف الرسالة body=null وenc_version=3. الطرف بلا هوية سيجنال
 *  = حالة «لازم يحدّث» قبل أي رفع، ومفيش وسائط عادية أبدًا. */
export async function sendChatMediaFile(
  opts: SendChatMediaOpts,
): Promise<Message | null> {
  const bucket = opts.kind === 'voice' ? 'voice-notes' : 'chat-media';
  const stableClientId = opts.clientId ?? newLocalMessageId();
  const peerId = await requireSignalPeer(opts.conversationId, opts.senderId);
  if (!peerId) return null;
  let uploadedPath: string | null = null;
  let prepared: PreparedEncryptedSend | null = null;
  try {
    const isImage = opts.contentType.startsWith('image/');
    const uploadUri = isImage
      ? await compressImage(opts.localUri, IMAGE_SIZES.chat)
      : opts.localUri;
    // بعد ضغط WebP الامتداد ونوع المحتوى لازم يوصفوا البايتات الفعلية
    const mediaExt = isImage ? imageExtensionFromUri(uploadUri) : opts.ext;
    const mediaContentType = isImage
      ? imageContentTypeFromUri(uploadUri)
      : opts.contentType;
    const plain = await readLocalFileBytes(uploadUri);
    const { ciphertext, key, nonce } = encryptMediaBytes(plain);
    const path = `${opts.conversationId}/${opts.senderId}/${Date.now()}.bin`;
    clearChatSendError();
    uploadedPath = await uploadMediaWithProgress(
      bucket,
      path,
      ciphertext,
      'application/octet-stream',
      { onProgress: opts.onProgress },
    );
    if (!uploadedPath) throw new Error('upload_failed');
    const caption = opts.caption?.trim()
      ? opts.caption.trim().slice(0, 500)
      : null;
    prepared = await sendEncryptedContent(
      opts.senderId,
      peerId,
      {
        kind: opts.kind,
        conversationId: opts.conversationId,
        clientId: stableClientId,
        mediaPath: uploadedPath,
        bucket,
        key,
        nonce,
        ext: mediaExt,
        contentType: mediaContentType,
        durationSec: opts.durationSec,
        waveform: opts.waveform ?? null,
        viewOnce: !!opts.viewOnce,
        caption,
        replyToId: opts.replyToId ?? null,
      },
      {
        clientId: stableClientId,
        conversationId: opts.conversationId,
        body: caption ?? '',
        replyToId: opts.replyToId ?? null,
        kind: opts.kind,
        mediaPath: uploadedPath,
        bucket,
        mediaKey: key,
        mediaNonce: nonce,
        ext: mediaExt,
        contentType: mediaContentType,
        durationSec: opts.durationSec,
        waveform: opts.waveform ?? null,
        viewOnce: !!opts.viewOnce,
        caption,
      },
    );
    const row = await sendSignalMessage(
      opts.conversationId,
      stableClientId,
      opts.kind,
      prepared.envelopes,
      {
        mediaPath: uploadedPath,
        thumbnailPath: null,
        viewOnce: !!opts.viewOnce,
        replyToId: opts.replyToId ?? null,
        voiceDuration:
          opts.kind === 'voice' && opts.durationSec != null
            ? Math.round(opts.durationSec)
            : null,
        waveform: opts.kind === 'voice' ? (opts.waveform ?? null) : null,
      },
    );
    if (!row) throw new Error('send_failed');
    // الحفظ المحلي بعد نجاح الـ RPC بس. لو الصف مكرر من محاولة
    // سابقة وصلت وردها ضاع، الرفع الحالي بيبقى مرجع العرض
    // المحلي عندي (الطرف وصله ظرف المحاولة الأولى) فما يتمسحش.
    await commitPreparedLocal(prepared);
    if (caption) row.body = caption;
    if (opts.durationSec != null) row.voice_duration = opts.durationSec;
    if (opts.waveform) row.waveform = opts.waveform;
    return row;
  } catch (e) {
    // نتيجة غامضة: الإدخال ممكن يكون وصل والرد ضاع. قبل مسح
    // الملف المرفوع نتأكد إن مفيش صف بيشاور عليه بنفس client_id؛
    // لو الفحص نفسه فشل نسيب الملف يتيمًا بدل كسر رسالة وصلت.
    if (uploadedPath) {
      let existing: Message | null = null;
      let lookupFailed = false;
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('sender_id', opts.senderId)
          .eq('client_id', stableClientId)
          .maybeSingle();
        if (error) lookupFailed = true;
        else existing = (data as Message | null) ?? null;
      } catch {
        lookupFailed = true;
      }
      if (existing && existing.media_path === uploadedPath) {
        // الـ RPC وصل فعلًا والرد ضاع: الحفظ المحلي يكتمل هنا
        if (prepared) await commitPreparedLocal(prepared);
        const caption = opts.caption?.trim()
          ? opts.caption.trim().slice(0, 500)
          : null;
        if (caption) existing.body = caption;
        if (opts.durationSec != null) existing.voice_duration = opts.durationSec;
        if (opts.waveform) existing.waveform = opts.waveform;
        lastSendError = null;
        return existing;
      }
      if (!lookupFailed) {
        await deleteChatFile(bucket, uploadedPath).catch(() => {});
      }
    }
    // خطأ الـ RPC (حظر/حد سرعة/طلب معلق) متسجل أصلًا في
    // lastSendError وما يتكتبش فوقه بخطأ شبكة عام
    if (!lastSendError) {
      const msg = e instanceof Error ? e.message : 'media_send_failed';
      lastSendError = msg.includes('signal_identity_conflict')
        ? 'signal_identity_conflict'
        : `network:${msg}`;
    }
    return null;
  }
}

/** ملف محلي مفكوك لوسائط مشفرة (enc_version=3): ينزّل البايتات
 *  المقفولة ويفكها بمفتاح الظرف المحلي ويحفظها كاش على الجهاز.
 *  لسه ما وصلش الظرف أو فشل الفك = null وحالة انتظار صامتة،
 *  عمر البايتات المقفولة ما تتعرض. */
const decryptedMediaCache = new Map<string, string>();
registerSignedUrlClearer(() => decryptedMediaCache.clear());
export async function resolveEncryptedMediaUri(
  accountId: string | null | undefined,
  m: Pick<Message, 'client_id' | 'media_path' | 'type' | 'enc_version'>,
): Promise<string | null> {
  if (!accountId || m.enc_version !== 3 || !m.client_id || !m.media_path)
    return null;
  const cacheKey = `${accountId}:${m.client_id}`;
  const hit = decryptedMediaCache.get(cacheKey);
  if (hit) return hit;
  try {
    const texts = await getDecryptedTexts(accountId, [m.client_id]);
    const content = texts.get(m.client_id);
    if (!content?.mediaKey || !content.mediaNonce) return null;
    const bucket =
      content.bucket ?? (m.type === 'voice' ? 'voice-notes' : 'chat-media');
    const signed = await mediaSignedUrl(bucket, m.media_path);
    if (!signed) return null;
    const res = await fetch(signed);
    if (!res.ok) return null;
    const cipher = new Uint8Array(await res.arrayBuffer());
    const plain = decryptMediaBytes(cipher, content.mediaKey, content.mediaNonce);
    const ext = content.ext ?? (m.type === 'voice' ? 'm4a' : 'jpg');
    let uri: string;
    if (Platform.OS === 'web') {
      uri = URL.createObjectURL(
        new Blob([plain as unknown as BlobPart], {
          type: content.contentType ?? 'application/octet-stream',
        }),
      );
    } else {
      const safe = m.client_id.replace(/[^A-Za-z0-9._-]+/g, '-');
      const dest = new File(Paths.cache, `signal-media-${safe}.${ext}`);
      if (!dest.exists || dest.size === 0) {
        const writer = dest.writableStream().getWriter();
        await writer.write(plain);
        await writer.close();
      }
      uri = dest.uri;
    }
    setCapped(decryptedMediaCache, cacheKey, uri, 100);
    return uri;
  } catch {
    return null;
  }
}

export interface ViewOnceOpenResult {
  status: 'opened' | 'already_viewed' | 'expired' | 'error';
  type: MessageType | null;
  bucket: 'chat-media' | 'voice-notes' | null;
  mediaPath: string | null;
  thumbnailPath: string | null;
}

export async function markViewOnceViewed(
  messageId: string,
): Promise<ViewOnceOpenResult> {
  const fail: ViewOnceOpenResult = {
    status: 'error',
    type: null,
    bucket: null,
    mediaPath: null,
    thumbnailPath: null,
  };
  const { data, error } = await supabase.rpc('mark_view_once_viewed', {
    p_message: messageId,
  });
  if (error || !data || typeof data !== 'object') return fail;
  const d = data as Record<string, unknown>;
  if (d.status === 'already_viewed' || d.status === 'expired') {
    return { ...fail, status: d.status };
  }
  if (d.status !== 'opened') return fail;
  const type =
    d.type === 'image' || d.type === 'video' || d.type === 'voice'
      ? d.type
      : null;
  const bucket =
    d.bucket === 'chat-media' || d.bucket === 'voice-notes'
      ? d.bucket
      : type === 'voice'
        ? 'voice-notes'
        : 'chat-media';
  return {
    status: 'opened',
    type,
    bucket,
    mediaPath:
      typeof d.media_path === 'string' && d.media_path ? d.media_path : null,
    thumbnailPath:
      typeof d.thumbnail_path === 'string' && d.thumbnail_path
        ? d.thumbnail_path
        : null,
  };
}

/** حذف ملف مرة واحدة من التخزين عند إغلاق العرض/انتهاء التشغيل —
 *  الوسيط نفسه والمصغرة إن وجدت، من الـ bucket المرجع من الخادم. */
export async function deleteViewOnceStorage(result: {
  bucket: 'chat-media' | 'voice-notes' | null;
  mediaPath: string | null;
  thumbnailPath: string | null;
}): Promise<void> {
  const bucket = result.bucket ?? 'chat-media';
  if (result.mediaPath) await deleteMedia(bucket, result.mediaPath);
  if (result.thumbnailPath) await deleteMedia(bucket, result.thumbnailPath);
}

export async function softDeleteMessage(messageId: string): Promise<boolean> {
  const { error } = await supabase
    .from('messages')
    .update({
      is_deleted: true,
      body: null,
      media_path: null,
      thumbnail_path: null,
      shared_post_id: null,
    })
    .eq('id', messageId);
  return !error;
}

/**
 * حذف للجميع (نص/صورة/فيديو/فويس بنفس القاعدة): الصف بيبقى
 * is_deleted فالطرف التاني يشوف «رسالة محذوفة»، والمرسل بتختفي
 * من عنده خالص (الشاشة بتشيلها وبتخفيها عنه دائمًا). ملف
 * التخزين نفسه بيتمسح فعليًا (الوسيط + الغلاف) فمفيش رابط
 * يقدر يجيبه تاني — اللي اتحمّل/اتفك على جهاز المستلم قبل
 * الحذف بره سيطرتنا ومبيتمسحش من عنده.
 */
export async function deleteMessageForEveryone(m: Message): Promise<boolean> {
  const mediaPath = m.media_path;
  const thumbnailPath = m.thumbnail_path ?? null;
  const ok = await softDeleteMessage(m.id);
  if (!ok) return false;
  await Promise.all([
    mediaPath
      ? deleteChatFile(m.type === 'voice' ? 'voice-notes' : 'chat-media', mediaPath)
      : Promise.resolve(),
    thumbnailPath ? deleteChatFile('chat-media', thumbnailPath) : Promise.resolve(),
  ]);
  return true;
}

/** "الحذف لدي" — إخفاء رسالة عندي بس (الطرف التاني بيشوفها عادي).
 *  سجل في hidden_messages؛ التكرار (نفس المستخدم + نفس الرسالة) نجاح
 *  مش خطأ (قيد UNIQUE). */
export async function hideMessageForMe(
  messageId: string,
  userId: string,
): Promise<boolean> {
  const { error } = await supabase
    .from('hidden_messages')
    .insert({ user_id: userId, message_id: messageId });
  if (error && (error as { code?: string }).code !== '23505') return false;
  return true;
}

/** IDs الرسايل اللي المستخدم خفاها لنفسه — من ضمن قائمة IDs معينة
 *  (بتتنده بعد تحميل رسايل المحادثة عشان يتستبعدوا من العرض). */
export async function fetchHiddenMessageIds(
  userId: string,
  messageIds: string[],
): Promise<Set<string>> {
  if (!messageIds.length) return new Set();
  const { data, error } = await supabase
    .from('hidden_messages')
    .select('message_id')
    .eq('user_id', userId)
    .in('message_id', messageIds);
  if (error) throw error;
  if (!data) return new Set();
  return new Set((data as { message_id: string }[]).map((r) => r.message_id));
}

/** تعديل رسالة نصية عادية خاصة بي. الرسائل المشفرة (سيجنال)
 *  ما بتتعدلش: كتابة النص المعدّل عادي على السيرفر كانت هتسرّبه
 *  وتكسر التشفير، فالرفض هنا وفي الواجهة معًا. */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

export async function editMessage(
  messageId: string,
  body: string,
  createdAt?: string,
): Promise<boolean> {
  // بعد 15 دقيقة الرفض صامت — الزر بيختفي من الواجهة أصلًا،
  // والسيرفر بيفرض نفس الحد بـ trigger (edit_window_expired).
  if (createdAt && Date.now() - new Date(createdAt).getTime() > EDIT_WINDOW_MS)
    return false;
  const cutoff = new Date(Date.now() - EDIT_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from('messages')
    .update({
      body: body.trim(),
      edited_at: new Date().toISOString(),
    })
    .eq('id', messageId)
    .gte('created_at', cutoff)
    .or('enc_version.is.null,enc_version.neq.3')
    .select('id');
  // رفض صامت (صفر صفوف) مش نجاح — زي سياسات التفاعل قبل إصلاحها
  return !error && !!data && data.length > 0;
}

/** وسائط المحادثة (صور/فيديو) لشاشة "الوسائط المشاركة" */
export async function fetchConversationMedia(
  conversationId: string,
  _myIdentityId?: string | null,
): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .in('type', ['image', 'video'])
    .eq('is_deleted', false)
    // مرة واحدة مبتظهرش في الوسائط المشتركة أبدًا
    .or('view_once.is.null,view_once.eq.false')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as Message[];
}

const mediaCache = new Map<string, { url: string; at: number }>();
const mediaInflight = new Map<string, Promise<string | null>>();
registerSignedUrlClearer(() => {
  mediaCache.clear();
  mediaInflight.clear();
});

/** رابط موقّع لعرض وسائط محادثة أو رسالة صوتية */
export async function mediaSignedUrl(
  bucket: 'chat-media' | 'voice-notes' | 'post-media',
  path: string | null,
): Promise<string | null> {
  if (!path) return null;
  const key = `${bucket}:${path}`;
  const hit = mediaCache.get(key);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  const pending = mediaInflight.get(key);
  if (pending) return pending;
  const run = (async () => {
    const url = await resolveMediaUrl(bucket, path);
    if (url) setCapped(mediaCache, key, { url, at: Date.now() });
    return url;
  })();
  mediaInflight.set(key, run);
  try {
    return await run;
  } finally {
    if (mediaInflight.get(key) === run) mediaInflight.delete(key);
  }
}
