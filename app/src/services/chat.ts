import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import type { Conversation, Message, ReplyPreview, Story } from '../lib/types';
import { File, Paths } from 'expo-file-system';
import { cacheMessages, loadCachedMessages } from '../lib/offline';
import {
  decryptMediaBytes,
  decryptTextForConversation,
  deleteDecryptedMedia,
  encryptMediaBytes,
  encryptText,
  getConversationE2EEState,
  getConversationPeer,
  getSharedSecret,
  mediaKeyFromEnvelope,
  mediaKeyFromEnvelopeForConversation,
  resolveChatSendEncryption,
  writeDecryptedFile,
  type E2EEChatState,
  type MediaKeyPayload,
} from '../lib/e2ee';

/** رسالة شات مع الحقول الاختيارية اللي لسه بتنزل على الخادم على مراحل
 *  (Agent A): علامات التسليم/العرض-مرة/إعادة التوجيه. كلها optional
 *  فالكود بيشتغل قبل الـ migration وبعده — الغايب بيتعامل كـ null. */
export interface ChatMessage extends Message {
  /** وقت وصول الرسالة لجهاز المستلم (item 55) — null لو لسه متسلمتش */
  delivered_at?: string | null;
  /** صورة عرض-مرة (item 20) */
  view_once?: boolean;
  /** وقت فتح صورة العرض-مرة */
  viewed_at?: string | null;
  /** انتهاء صلاحية صورة العرض-مرة لو متفتحتش (14 يوم) */
  view_once_expires_at?: string | null;
  /** الرسالة دي مُعاد توجيهها (item 47) */
  is_forwarded?: boolean;
  /** عدد مرات إعادة توجيه السلسلة دي (البند 14): بيتزاد عند كل
   *  إعادة توجيه — 5 أو أكتر = «أُعيد توجيهها عدة مرات» */
  forward_count?: number;
  /** تُملأ من العميل بعد الجلب — صورة عرض-مرة انتهت صلاحيتها من غير فتح */
  viewOnceExpired?: boolean;
}

// ---------------- E2EE (المرحلة 1) ----------------
// مفتاح وسائط معلّق: uploadChatFile بيشفّر بايتات الملف وبيخبّي
// مفتاحه هنا بالمفتاح هو المسار المخزّن؛ sendMediaMessage/
// sendVoiceMessage بيستهلكوه (بيحطوا المفتاح جوه body المشفر).
// لو الإدخال فشل، deleteChatFile بيمسح المفتاح المعلّق برضه.
const pendingMediaKeys = new Map<string, MediaKeyPayload>();

function consumePendingMediaKey(storedPath: string): MediaKeyPayload | null {
  const k = pendingMediaKeys.get(storedPath) ?? null;
  if (k) pendingMediaKeys.delete(storedPath);
  return k;
}

// (item 56) قرار التشفير قبل الإرسال بقى في
// resolveChatSendEncryption (lib/e2ee) — بيرجع 'encrypted' أو
// 'plaintext' أو 'failed' بدل boolean، عشان المتصل يفرّق بين
// "نص عادي بالتصميم" و"تشفير مطلوب بس مش شغال".

/** فك رسالة واحدة بعد الجلب: النص العادي زي ما هو؛ المشفرة بتتفك
 *  بالمفتاح المشترك للمحادثة؛ واللي فكها فشل بتتعلم decryptFailed
 *  (بتتعرض كرسالة "مش قادرة تتقرا"، عمرها ما بتظهر كنص مشفر). */
export async function decryptMessageRow(
  m: Message,
  myIdentityId?: string | null,
): Promise<Message> {
  if (m.is_deleted || (m.enc_version ?? 0) !== 1 || !m.body || !myIdentityId) {
    return m;
  }
  // هوية الطرف التاني اللي اتشفر بيها: المرسل نفسه للرسايل الواصلة،
  // والمحادثة لرسايلي. الفك بيجرب المفاتيح المرشحة (الحالي +
  // المؤرشف بعد التدوير) وبيحدّث المفتاح المشترك لو الطرف التاني
  // دوّر مفتاحه — فالرسايل القديمة والجديدة بيتفكوا.
  const peerId = m.sender_id === myIdentityId ? undefined : m.sender_id;
  if (m.type === 'text') {
    const plain = await decryptTextForConversation(
      m.conversation_id,
      myIdentityId,
      peerId,
      m.body,
    );
    if (plain === null) return { ...m, wasEncrypted: true, decryptFailed: true };
    return { ...m, body: plain, wasEncrypted: true };
  }
  // وسائط/فويس: الـ body ظرف فيه مفتاح الملف — فكّه وعلّقه على الرسالة
  // (الملف نفسه بيتفك عند العرض/التشغيل).
  const mediaKey = await mediaKeyFromEnvelopeForConversation(
    m.conversation_id,
    myIdentityId,
    peerId,
    m.body,
  );
  if (!mediaKey) return { ...m, wasEncrypted: true, decryptFailed: true };
  return { ...m, body: null, mediaKey, wasEncrypted: true };
}

/** فك مجموعة رسايل بعد الجلب (نفس ترتيب الدخول). */
export async function decryptMessageRows(
  msgs: Message[],
  myIdentityId?: string | null,
): Promise<Message[]> {
  if (!myIdentityId) return msgs;
  return Promise.all(msgs.map((m) => decryptMessageRow(m, myIdentityId)));
}

/**
 * رابط عرض/تشغيل لوسائط رسالة: العادي رابط موقّع زي قبل كده؛
 * المشفر بينزّل البايتات المشفرة، يفكها بمفتاح الوسائط، ويكتبها
 * ملف محلي (كاش) — والرابط اللي بيرجع file:// (أو Blob URL على الويب).
 * بيرجع null لو الفك فشل (الفقاعة بتعرض حالة تحميل/فشل مش نص مشفر).
 */
const decryptedUriCache = new Map<string, string>();

export async function decryptedMediaUri(
  m: Message,
  myIdentityId?: string | null,
): Promise<string | null> {
  if ((m.enc_version ?? 0) !== 1 || !m.media_path || !myIdentityId) {
    return mediaSignedUrl(
      m.type === 'voice' ? 'voice-notes' : 'chat-media',
      m.media_path,
    );
  }
  const hit = decryptedUriCache.get(m.id);
  if (hit) return hit;
  const secret = await getSharedSecret(m.conversation_id, myIdentityId);
  if (!secret) return null;
  const mediaKey = m.mediaKey ?? mediaKeyFromEnvelope(secret, m.body);
  if (!mediaKey) return null;
  const signed = await mediaSignedUrl(
    m.type === 'voice' ? 'voice-notes' : 'chat-media',
    m.media_path,
  );
  if (!signed) return null;
  try {
    const res = await fetch(signed);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const plain = decryptMediaBytes(new Uint8Array(buf), mediaKey);
    if (!plain) return null;
    const ext = m.type === 'image' ? 'jpg' : m.type === 'video' ? 'mp4' : 'm4a';
    const uri = await writeDecryptedFile(m.id, ext, plain);
    if (uri) decryptedUriCache.set(m.id, uri);
    return uri;
  } catch {
    return null;
  }
}

/** حالة تشفير محادثة للعرض في الشاشة (اللافتة فوق الرسايل) —
 *  'broken' (item 56) يعني السر مش بيشتق أو العام المنشور مش
 *  مطابق، فاللافتة بتقول كده بدل ما تدّعي «مشفرة». */
export async function getChatE2EEState(
  conversationId: string,
  myIdentityId: string,
): Promise<E2EEChatState> {
  const peerId = await getConversationPeer(conversationId, myIdentityId);
  return getConversationE2EEState(conversationId, myIdentityId, peerId);
}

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
    .order('last_message_at', { ascending: false });
  if (error) return [];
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

// ---------------- التفاعلات ----------------

export const REACTION_EMOJIS = ['❤️', '😂', '😮', '👍', '🔥'] as const;

interface ReactionRow {
  message_id: string;
  user_id: string;
  emoji: string;
}

/** تجميع تفاعلات مجموعة رسائل: خريطة message_id -> ملخصات */
export async function fetchReactions(
  messageIds: string[],
  myId: string,
): Promise<Record<string, { emoji: string; count: number; mine: boolean }[]>> {
  const out: Record<string, { emoji: string; count: number; mine: boolean }[]> = {};
  if (!messageIds.length) return out;
  const { data } = await supabase
    .from('message_reactions')
    .select('message_id, user_id, emoji')
    .in('message_id', messageIds);
  const byMsg = new Map<string, ReactionRow[]>();
  for (const r of (data ?? []) as ReactionRow[]) {
    const arr = byMsg.get(r.message_id) ?? [];
    arr.push(r);
    byMsg.set(r.message_id, arr);
  }
  for (const [mid, rows] of byMsg) {
    const byEmoji = new Map<string, { count: number; mine: boolean }>();
    for (const r of rows) {
      const cur = byEmoji.get(r.emoji) ?? { count: 0, mine: false };
      cur.count += 1;
      if (r.user_id === myId) cur.mine = true;
      byEmoji.set(r.emoji, cur);
    }
    out[mid] = [...byEmoji.entries()].map(([emoji, v]) => ({
      emoji,
      count: v.count,
      mine: v.mine,
    }));
  }
  return out;
}

/** مَن تفاعل على رسالة (البند 60): صفوف خام بالإيموجي وصاحبه —
 *  الأسماء بتتحلّ في الشاشة من البروفايلات. */
export async function fetchReactionUsers(
  messageId: string,
): Promise<{ emoji: string; userId: string }[]> {
  const { data } = await supabase
    .from('message_reactions')
    .select('user_id, emoji')
    .eq('message_id', messageId)
    .order('created_at', { ascending: true });
  return ((data ?? []) as { user_id: string; emoji: string }[]).map((r) => ({
    emoji: r.emoji,
    userId: r.user_id,
  }));
}

/** إضافة/تغيير/إزالة تفاعلي على رسالة (نفس الإيموجي = إزالة) */
export async function toggleReaction(
  messageId: string,
  myId: string,
  emoji: string,
  myCurrent: string | null,
): Promise<boolean> {
  if (myCurrent === emoji) {
    const { error } = await supabase
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', myId);
    return !error;
  }
  const { error } = await supabase.from('message_reactions').upsert(
    { message_id: messageId, user_id: myId, emoji },
    { onConflict: 'message_id,user_id' },
  );
  return !error;
}

export async function fetchLastMessage(conversationId: string): Promise<Message | null> {
  const { data } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as Message) ?? null;
}

export async function fetchUnreadCount(
  conversationId: string,
  myId: string,
): Promise<number> {
  const { count } = await supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .neq('sender_id', myId)
    .is('read_at', null);
  return count ?? 0;
}

/** جلب معاينات الرسائل الأصلية لرسائل الرد (اقتباس) دفعة واحدة */
export async function fetchReplyPreviews(
  ids: string[],
  myIdentityId?: string | null,
): Promise<Map<string, ReplyPreview>> {
  const map = new Map<string, ReplyPreview>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return map;
  const { data } = await supabase
    .from('messages')
    .select('id, conversation_id, sender_id, type, body, is_deleted, enc_version')
    .in('id', unique);
  const rows = (data ?? []) as (ReplyPreview & {
    conversation_id?: string;
    enc_version?: number;
  })[];
  // الاقتباس من رسالة مشفرة: فكّ النص الأول (وإلا الاقتباس هيعرض الظرف).
  const decrypted = await decryptMessageRows(
    rows.map((r) => ({ ...r, media_path: null }) as unknown as Message),
    myIdentityId,
  );
  for (const row of decrypted) map.set(row.id, row as unknown as ReplyPreview);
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
  const { data } = await supabase
    .from('stories')
    .select('id, user_id, type, body, media_path, expires_at')
    .in('id', unique);
  for (const row of (data ?? []) as Story[]) {
    // الانتهاء بيتحسب هنا (طبقة الخدمة) مش في الـ render — عشان
    // Date.now() في الـ render بيكسر قاعدة purity بتاعة React.
    row.expired = Date.now() > new Date(row.expires_at).getTime();
    map.set(row.id, row);
  }
  for (const id of unique) if (!map.has(id)) map.set(id, null);
  return map;
}

/** انتهاء صلاحية العرض-مرة بيتحسب هنا (طبقة الخدمة) مش في الـ render —
 *  عشان Date.now() في الـ render بيكسر قاعدة purity بتاعة React. */
function applyViewOnceExpiry(msgs: ChatMessage[]): void {
  const now = Date.now();
  for (const m of msgs) {
    m.viewOnceExpired = !!(
      m.view_once &&
      !m.viewed_at &&
      m.view_once_expires_at &&
      now > new Date(m.view_once_expires_at).getTime()
    );
  }
}

export async function fetchMessages(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    // أوفلاين (item 54): ارجع الكاش المحلي بدل قايمة فاضية
    return loadCachedChatMessages(conversationId, myIdentityId);
  }
  const raw = (data ?? []) as Message[];
  // خزّن الصفوف الخام (قبل الفك) في SQLite — fire-and-forget
  void cacheMessages(conversationId, raw);
  return hydrateMessages(raw, myIdentityId);
}

/** قراءة الرسايل من الكاش المحلي بس (من غير شبكة) — للعرض الفوري
 *  عند فتح الشات قبل ما جلب الشبكة يخلص (item 54: القراءة من
 *  المحلي الأول، والمزامنة في الخلفية). */
export async function loadCachedChatMessages(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<ChatMessage[]> {
  const raw = await loadCachedMessages(conversationId);
  if (!raw.length) return [];
  return hydrateMessages(raw, myIdentityId);
}

/** فك + انتهاء عرض-مرة + معاينات الرد — نفس المعالجة لمسار الشبكة
 *  ومسار الكاش، فالرسالة المعروضة أوفلاين زيها زي اللي أونلاين.
 *  معاينات الرد أوفلاين بترجع فاضية (بتحتاج شبكة) — الاقتباس
 *  بيظهر من غير معاينة لحد ما النت يرجع. */
async function hydrateMessages(
  raw: Message[],
  myIdentityId?: string | null,
): Promise<ChatMessage[]> {
  const msgs = (await decryptMessageRows(raw, myIdentityId)) as ChatMessage[];
  applyViewOnceExpiry(msgs);
  const previews = await fetchReplyPreviews(
    msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
    myIdentityId,
  );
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
): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .lt('created_at', before)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return [];
  const raw = (data ?? []) as Message[];
  // الصفحات الأقدم بتتخزّن برضه — التقليم بيحتفظ بأحدث 100 بس.
  void cacheMessages(conversationId, raw);
  return hydrateMessages(raw, myIdentityId);
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await supabase.rpc('mark_conversation_read', { p_conversation: conversationId });
}

// ---------------- علامات التسليم (item 55) ----------------

/** IDs اتعلمت "تم التسليم" في الجلسة دي — عشان منكررش نفس النداء
 *  مع كل إعادة رسم/إعادة جلب. */
const deliveredMarked = new Set<string>();

/** علامة "تم التسليم" لرسالة وصلت لجهازي (حتى لو الشات مش مفتوح).
 *  النداء الدقيق (STATUS-A): RPC ‏mark_message_delivered‏ — المستلم بس. */
export async function markMessageDelivered(messageId: string): Promise<boolean> {
  if (deliveredMarked.has(messageId)) return true;
  deliveredMarked.add(messageId);
  try {
    const { error } = await supabase.rpc('mark_message_delivered', {
      p_message: messageId,
    });
    if (!error) return true;
  } catch {
    // فشل الشبكة — العلامة هتفضل "تم الإرسال"
  }
  deliveredMarked.delete(messageId);
  return false;
}

/** علامة تسليم لمجموعة رسايل دفعة واحدة (عند فتح الشات). */
export async function markMessagesDelivered(messageIds: string[]): Promise<void> {
  const fresh = messageIds.filter((id) => !deliveredMarked.has(id));
  if (!fresh.length) return;
  await Promise.all(fresh.map((id) => markMessageDelivered(id)));
}

// ---------------- العرض-مرة (item 20) ----------------

/** توثيق فتح صورة عرض-مرة (STATUS-A + تصحيح المنسّق 2026-12-10):
 *  الـ RPC بيسجّل المشاهدة بس (المستلم بس — بيرفض المرسل)، والمسح
 *  مسؤولية التطبيق: بعد الـ RPC بيمسح ملف الوسائط عبر media-sign
 *  (op=delete — عن طريق deleteChatFile) والنسخة المفكوكة المحلية.
 *  صف الرسالة نفسه بيفضل موجود — هو العلامة الدائمة «تم فتحها»
 *  (الفقاعة مبتتفتحش تاني لأن viewed_at متسجّل). بيرجع false لو
 *  الـ RPC فشل (الرسالة متتفتحش أصلًا في الحالة دي — المتصل
 *  يمنع العرض). */
export async function markViewOnceViewed(m: ChatMessage): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('mark_view_once_viewed', {
      p_message: m.id,
    });
    if (error) return false;
  } catch {
    return false;
  }
  // مسح النسخة المفكوكة المحلية + ملف التخزين (media-sign op=delete).
  // الصف بيفضل: viewed_at هو اللي بيحوّل الفقاعة لـ «تم فتحها».
  void deleteDecryptedMedia(m.id);
  if (m.media_path) {
    try {
      await deleteChatFile('chat-media', m.media_path);
    } catch {
      // فشل مسح الملف — الملف هيبقى يتيم، بس الفقاعة هتفضل «تم فتحها»
    }
  }
  return true;
}

/** أعمدة اختيارية بتنزل على الخادم على مراحل (Agent A): لو العمود
 *  لسه مش موجود، الإدخال بيتعاد من غيره بدل ما الإرسال يفشل كله —
 *  إلا الأعمدة "الصارمة" اللي المتصل يحددها (العرض-مرة مثلًا: لو
 *  العمود مش موجود الرسالة متتبعتش عادية بالغلط). */
const OPTIONAL_SERVER_COLS = [
  'is_forwarded',
  'forward_count',
  'view_once',
  'viewed_at',
  'view_once_expires_at',
] as const;

async function insertMessage(
  conversationId: string,
  senderId: string,
  fields: Partial<Message>,
  strictCols: string[] = [],
): Promise<Message | null> {
  const attempt = async (f: Partial<Message>) => {
    const { data, error } = await supabase
      .from('messages')
      .insert({ conversation_id: conversationId, sender_id: senderId, ...f })
      .select()
      .single();
    return { data, error };
  };
  let res = await attempt(fields);
  if (res.error) {
    const missing = OPTIONAL_SERVER_COLS.filter(
      (c) => res.error!.message.includes(`'${c}'`) && !strictCols.includes(c),
    );
    if (missing.length) {
      const stripped = { ...fields };
      for (const c of missing) delete (stripped as Record<string, unknown>)[c];
      res = await attempt(stripped);
    }
  }
  if (res.error) {
    lastSendError = res.error.message;
    return null;
  }
  lastSendError = null;
  return res.data as Message;
}

/** حد سرعة الرسايل على السيرفر (trigger على messages): أكتر من 20 رسالة
 *  في الدقيقة أو 300 في اليوم — insertMessage() بترجع null والخطأ بيبقى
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

export function isRateLimitError(err: string | null): boolean {
  return !!err && err.includes('rate_limit_');
}

/** خطأ "التشفير مش شغال" (item 56): الإرسال فشل لأن المفتاح
 *  المشترك مش متاح حتى بعد محاولة الإصلاح — مش حظر ومش حد سرعة. */
export function isE2EEUnavailableError(err: string | null): boolean {
  return !!err && err.startsWith('e2ee_unavailable:');
}

/** رسالة عربية واضحة لحد السرعة (null لو الخطأ مش حد سرعة) — للدقيقة
 *  رسالة الاستنّاء، ولليوم رسالة بكرا. */
export function rateLimitMessage(err: string | null): string | null {
  if (!isRateLimitError(err)) return null;
  if (err?.includes('rate_limit_day')) {
    return 'وصلت لحد الرسايل المسموح بيه النهاردة (300) — حاول تاني بكرا';
  }
  return 'بتبعت بسرعة كبيرة — استنى شوية وحاول تاني';
}

export async function sendTextMessage(
  conversationId: string,
  senderId: string,
  body: string,
  replyToId?: string | null,
  /** الستوري اللي الرد ده عليها (رد ستوري من story-viewer) */
  storyId?: string | null,
  opts?: { forwarded?: boolean; forwardCount?: number },
) {
  // E2EE (item 56 — مصحَّح، مفيش تدهور صامت لنص عادي):
  // محادثة مشفرة (الطرف عنده مفتاح) لازم تتبعت ظرف مشفر
  // (enc_version=1)؛ ولو المفتاح المشترك مش متاح حتى بعد محاولة
  // الإصلاح، الإرسال بيرجع null والسبب بيتسجّل في lastSendError
  // (e2ee_unavailable:...) عشان الواجهة تفشل بصوت عالٍ برسالة
  // صريحة — مش نص عادي صامت ومش "يوجد حظر". الفريق / الطرف من
  // غير مفتاح بس هم اللي بيتبعتوا نص عادي (بالتصميم).
  const trimmed = body.trim();
  let outBody = trimmed;
  let encVersion = 0;
  const enc = await resolveChatSendEncryption(conversationId, senderId);
  if (enc.kind === 'failed') {
    lastSendError = `e2ee_unavailable:${enc.reason}:${enc.detail}`;
    return null;
  }
  if (enc.kind === 'encrypted') {
    const env = encryptText(enc.secret, trimmed);
    if (!env) {
      lastSendError = 'e2ee_unavailable:encrypt-failed:encryptText returned null';
      return null;
    }
    outBody = env;
    encVersion = 1;
  }
  return insertMessage(conversationId, senderId, {
    type: 'text',
    body: outBody,
    enc_version: encVersion,
    reply_to_id: replyToId ?? null,
    story_id: storyId ?? null,
    ...(opts?.forwarded
      ? {
          is_forwarded: true,
          forward_count: opts.forwardCount ?? 1,
        } as Partial<Message>
      : null),
  });
}

/** رفع ملف وسائط/صوت إلى bucket خاص بمسار {conversation}/{sender}/...
 *  E2EE: لو المحادثة مشفرة (والخيار مش مقفول صراحة)، بايتات الملف
 *  بتتشفر قبل الرفع بمفتاح عشوائي، والمفتاح بيتخبّى معلّقًا بالمسار
 *  المخزّن لحد ما sendMediaMessage/sendVoiceMessage يحطوه جوه body
 *  الرسالة المشفرة. الرفع نفسه زي ما هو (بايتات مشفرة = بايتات).
 *  (item 56) قرار التشفير من التوافر الفعلي للمفتاح المشترك
 *  (resolveChatSendEncryption — فحص + إصلاح) قبل التشفير، مش من
 *  "الطرف عنده مفتاح" بس. ولو التشفير مطلوب بس مش شغال، الرفع
 *  مبيتمش أصلًا (بيرجع null والسبب في lastSendError) — فمفيش
 *  ملف مشفر يتيم على التخزين، ومفيش نص عادي صامت. */
export async function uploadChatFile(
  bucket: 'chat-media' | 'voice-notes',
  conversationId: string,
  senderId: string,
  localUri: string,
  ext: string,
  contentType: string,
  opts?: { encrypt?: boolean },
): Promise<string | null> {
  const path = `${conversationId}/${senderId}/${Date.now()}.${ext}`;
  try {
    // الصور بس بتتضغط (أطول ضلع 1080 @ 80%) — الفيديو والصوت بيترفعوا زي ما هم.
    const uploadUri =
      contentType.startsWith('image/')
        ? await compressImage(localUri, { maxSide: 1080, quality: 0.8 })
        : localUri;
    // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
    // صور البوستات) فالرفع كان ممكن يحفظ نص بدل الملف.
    const bytes = await readLocalFileBytes(uploadUri);
    // تشفير الوسائط قبل الرفع (E2EE) — إلا لو المتصل قفله صراحة
    // (صورة غلاف الفيديو مثلًا — وهي أصلًا مبتتبعتش في الشات المشفر).
    // قرار واحد بس (فحص + إصلاح مرة واحدة) قبل أي تشفير أو رفع.
    let uploadBytes = bytes;
    let uploadType = contentType;
    let encrypt = false;
    if (opts?.encrypt !== false) {
      const decision = await resolveChatSendEncryption(conversationId, senderId);
      // (item 56) التشفير مطلوب بس مش شغال حتى بعد الإصلاح — متشفرش
      // ولا ترفع نص عادي بالغلط: فشل صريح والواجهة بتقوله للمستخدم.
      if (decision.kind === 'failed') {
        lastSendError = `e2ee_unavailable:${decision.reason}:${decision.detail}`;
        return null;
      }
      encrypt = decision.kind === 'encrypted';
    }
    if (encrypt) {
      const enc = encryptMediaBytes(bytes);
      uploadBytes = enc.ciphertext;
      uploadType = 'application/octet-stream';
      // المفتاح بيتخبّى لحد الإدخال — وبيتمسح لو الإدخال فشل.
      pendingMediaKeys.set(`b2/${path}`, enc.payload);
    }
    // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
    const stored = await uploadMedia(bucket, path, uploadBytes, uploadType);
    if (!stored) {
      pendingMediaKeys.delete(`b2/${path}`);
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

/** حذف ملف مرفوع من التخزين — لما إدخال الرسالة يفشل بعد نجاح الرفع،
 *  عشان الملف ميبقاش يتيم في الـ bucket. */
export async function deleteChatFile(
  bucket: 'chat-media' | 'voice-notes',
  path: string,
): Promise<void> {
  pendingMediaKeys.delete(path);
  await deleteMedia(bucket, path);
}

export async function sendMediaMessage(
  conversationId: string,
  senderId: string,
  type: 'image' | 'video',
  mediaPath: string,
  replyToId?: string | null,
  /** مسار صورة الغلاف للفيديو (أول فريم) — بيتخزن في thumbnail_path
   *  (في الشات المشفر مفيش غلاف أصلًا — الغلاف العادي كان هيسرّب فريم). */
  thumbnailPath?: string | null,
  opts?: { forwarded?: boolean; forwardCount?: number; viewOnce?: boolean },
) {
  // E2EE: لو الملف اترفع مشفر، مفتاحه المعلّق بيتحط جوه body الرسالة
  // المشفرة (enc_version=1)؛ وإلا الرسالة نص عادي (enc_version=0).
  const mediaKey = consumePendingMediaKey(mediaPath);
  if (thumbnailPath) consumePendingMediaKey(thumbnailPath);
  let body: string | null = null;
  let encVersion = 0;
  if (mediaKey) {
    const secret = await getSharedSecret(conversationId, senderId);
    const env = secret ? encryptText(secret, JSON.stringify(mediaKey)) : null;
    if (env) {
      body = env;
      encVersion = 1;
    } else {
      // الملف على التخزين مشفر بس مفتاحه متحطش في الرسالة — امسح
      // الملف بدل ما يتبعت من غير مفتاح (مكانش هيتفتح عند حد).
      // (item 56) شبكة أمان بس: الرفع نفسه بيفحص السر قبل التشفير،
      // فالوصول هنا يعني السر اتكسر بين الرفع والإدخال (تدوير مثلًا)
      // — سجّل السبب الحقيقي بدل ما الواجهة تقول "يوجد حظر".
      lastSendError =
        'e2ee_unavailable:secret-missing-after-upload:shared secret lost between upload and insert';
      await deleteChatFile('chat-media', mediaPath);
      return null;
    }
  }
  // العرض-مرة: صلاحية 14 يوم من الإرسال — ولو العمود لسه مش موجود
  // على الخادم الإرسال يفشل بدل ما الصورة تتبعت عادية بالغلط.
  const viewOnceFields = opts?.viewOnce
    ? {
        view_once: true,
        view_once_expires_at: new Date(
          Date.now() + 14 * 24 * 60 * 60 * 1000,
        ).toISOString(),
      }
    : null;
  return insertMessage(
    conversationId,
    senderId,
    {
      type,
      body,
      enc_version: encVersion,
      media_path: mediaPath,
      thumbnail_path: thumbnailPath ?? null,
      reply_to_id: replyToId ?? null,
      ...(opts?.forwarded
        ? {
            is_forwarded: true,
            forward_count: opts.forwardCount ?? 1,
          } as Partial<Message>
        : null),
      ...(viewOnceFields as Partial<Message> | null),
    },
    opts?.viewOnce ? ['view_once', 'view_once_expires_at'] : [],
  );
}

export async function sendVoiceMessage(
  conversationId: string,
  senderId: string,
  mediaPath: string,
  durationSec: number,
  replyToId?: string | null,
  /** موجة صوتية حقيقية (عينات dB مطبّعة 0..1، ≤40) — null = موجة
   *  اصطناعية عند العرض (رسايل قديمة أو أوفلاين من غير عينات) */
  waveform?: number[] | null,
) {
  // E2EE: نفس نمط الوسائط — مفتاح الفويس المشفر جوه body الرسالة.
  // (الموجة نفسها عينات سعة بس، مش محتوى — بتفضل نص عادي.)
  const mediaKey = consumePendingMediaKey(mediaPath);
  let body: string | null = null;
  let encVersion = 0;
  if (mediaKey) {
    const secret = await getSharedSecret(conversationId, senderId);
    const env = secret ? encryptText(secret, JSON.stringify(mediaKey)) : null;
    if (env) {
      body = env;
      encVersion = 1;
    } else {
      // الفويس على التخزين مشفر بس مفتاحه متحطش في الرسالة — امسح
      // الملف بدل ما يتبعت من غير مفتاح (مكانش هيتفتح عند حد).
      // (item 56) شبكة أمان بس — شوف تعليق sendMediaMessage: السر
      // اتفحص قبل الرفع، فالفشل هنا سباق نادر مش السبب المعتاد.
      lastSendError =
        'e2ee_unavailable:secret-missing-after-upload:shared secret lost between upload and insert';
      await deleteChatFile('voice-notes', mediaPath);
      return null;
    }
  }
  return insertMessage(conversationId, senderId, {
    type: 'voice',
    body,
    enc_version: encVersion,
    media_path: mediaPath,
    voice_duration: durationSec,
    waveform: waveform ?? null,
    reply_to_id: replyToId ?? null,
  });
}

export async function softDeleteMessage(messageId: string): Promise<boolean> {
  const { error } = await supabase
    .from('messages')
    .update({ is_deleted: true, body: null, media_path: null })
    .eq('id', messageId);
  return !error;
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
  if (error || !data) return new Set();
  return new Set((data as { message_id: string }[]).map((r) => r.message_id));
}

/** تعديل رسالة نصية خاصة بي (خلال 15 دقيقة من الإرسال — يتحقق منه
 *  واجهة الشات). يضبط edited_at؛ لو العمود لسه مش موجود في القاعدة
 *  (قبل الـ migration) التحديث بيفشل وبيرجع false.
 *  E2EE: الرسالة المشفرة بيتعدّل نصها المشفر (مش النص العادي) —
 *  ولو المفتاح المشترك مش متاح، التعديل بيرجع false بدل ما يبوّظها. */
export async function editMessage(
  messageId: string,
  body: string,
): Promise<boolean> {
  const trimmed = body.trim();
  const { data } = await supabase
    .from('messages')
    .select('conversation_id, sender_id, enc_version')
    .eq('id', messageId)
    .maybeSingle();
  const row = data as {
    conversation_id?: string;
    sender_id?: string;
    enc_version?: number;
  } | null;
  let outBody = trimmed;
  if (row && (row.enc_version ?? 0) === 1 && row.conversation_id && row.sender_id) {
    const secret = await getSharedSecret(row.conversation_id, row.sender_id);
    if (!secret) return false;
    const env = encryptText(secret, trimmed);
    if (!env) return false;
    outBody = env;
  }
  const { error } = await supabase
    .from('messages')
    .update({ body: outBody, edited_at: new Date().toISOString() })
    .eq('id', messageId);
  return !error;
}

/** وسائط المحادثة (صور/فيديو) لشاشة "الوسائط المشاركة" */
export async function fetchConversationMedia(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .in('type', ['image', 'video'])
    .eq('is_deleted', false)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return [];
  return decryptMessageRows((data ?? []) as Message[], myIdentityId);
}

const mediaCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => mediaCache.clear());
registerSignedUrlClearer(() => decryptedUriCache.clear());

/** رابط موقّع لعرض وسائط محادثة أو رسالة صوتية */
export async function mediaSignedUrl(
  bucket: 'chat-media' | 'voice-notes' | 'post-media',
  path: string | null,
): Promise<string | null> {
  if (!path) return null;
  const key = `${bucket}:${path}`;
  const hit = mediaCache.get(key);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  // B2 للجديد (بادئة b2/) وSupabase للقديم — نفس الكاش.
  const url = await resolveMediaUrl(bucket, path);
  if (!url) return null;
  mediaCache.set(key, { url, at: Date.now() });
  return url;
}

// ---------------- إعادة التوجيه (item 47) ----------------

/** عدّاد السلسلة للرسالة المُعاد توجيهها (البند 14): المصدر نفسه
 *  اتوجّه كام مرة قبل كده + 1. رسالة عادية = 1، ومُعاد توجيهها
 *  بتكمل العدّاد بتاعها. */
function nextForwardCount(source: ChatMessage): number {
  return (source.forward_count ?? (source.is_forwarded ? 1 : 0)) + 1;
}

/** إعادة توجيه رسالة نصية — نسخة جديدة في المحادثة الهدف مع لافتة
 *  «مُعاد توجيهها». E2EE: النص بيتفك من المصدر (الرسالة المحمّلة
 *  مفكوكة أصلًا) وبيتشفر من جديد لمحادثة الهدف. */
export async function forwardTextMessage(
  targetConversationId: string,
  senderId: string,
  source: ChatMessage,
): Promise<Message | null> {
  if (source.type !== 'text' || source.is_deleted || source.decryptFailed) {
    return null;
  }
  const m = await sendTextMessage(
    targetConversationId,
    senderId,
    source.body ?? '',
    null,
    null,
    { forwarded: true, forwardCount: nextForwardCount(source) },
  );
  return m;
}

/** بايتات وسائط رسالة أصلية (مفكوكة لو مشفرة) — لنسخة جديدة عند
 *  إعادة التوجيه. المشفرة بتتقرا من الملف المفكوك المحلي، والعادية
 *  بتتنزل من الرابط الموقّع وبتتكتب ملف مؤقت. */
async function sourceMediaBytes(
  source: ChatMessage,
  myIdentityId: string,
): Promise<Uint8Array | null> {
  if (!source.media_path) return null;
  try {
    if ((source.enc_version ?? 0) === 1) {
      const uri = await decryptedMediaUri(source, myIdentityId);
      if (!uri) return null;
      return readLocalFileBytes(uri);
    }
    const signed = await mediaSignedUrl('chat-media', source.media_path);
    if (!signed) return null;
    const res = await fetch(signed);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** إعادة توجيه صورة/فيديو — نسخة جديدة تمامًا من الملف (مش نفس
 *  الكائن على التخزين): البايتات بتتنزل، وبتترفع من جديد لمسار
 *  جديد، وبتتشفر لمحادثة الهدف لو مشفرة. العرض-مرة مستبعد أصلًا
 *  من واجهة إعادة التوجيه (مبيوصلش هنا). */
export async function forwardMediaMessage(
  targetConversationId: string,
  senderId: string,
  source: ChatMessage,
  myIdentityId: string,
): Promise<Message | null> {
  if (
    (source.type !== 'image' && source.type !== 'video') ||
    source.is_deleted ||
    source.decryptFailed ||
    source.view_once
  ) {
    return null;
  }
  const bytes = await sourceMediaBytes(source, myIdentityId);
  if (!bytes) return null;
  const isVideo = source.type === 'video';
  const ext = isVideo ? 'mp4' : 'jpg';
  const contentType = isVideo ? 'video/mp4' : 'image/jpeg';
  // ملف مؤقت للرفع — uploadChatFile بياخد URI محلي وبيقرا بايتاته.
  let tmpUri: string | null = null;
  try {
    const tmp = new File(Paths.cache, `forward-${Date.now()}.${ext}`);
    try {
      tmp.parentDirectory.create();
    } catch {
      // المجلد موجود أصلًا
    }
    const writer = tmp.writableStream().getWriter();
    await writer.write(bytes as unknown as Uint8Array<ArrayBufferLike>);
    await writer.close();
    tmpUri = tmp.uri;
  } catch {
    return null;
  }
  if (!tmpUri) return null;
  try {
    const path = await uploadChatFile(
      'chat-media',
      targetConversationId,
      senderId,
      tmpUri,
      ext,
      contentType,
    );
    if (!path) return null;
    // الفيديو المُعاد توجيهه من غير غلاف (الغلاف الأصلي مش بيتعاد
    // توجيهه — الفقاعة بتعرض البلاطة الغامقة زي الفيديو من غير غلاف).
    return sendMediaMessage(
      targetConversationId,
      senderId,
      source.type,
      path,
      null,
      null,
      { forwarded: true, forwardCount: nextForwardCount(source) },
    );
  } finally {
    // امسح الملف المؤقت (بأفضل جهد — الكاش بيتمسح لوحده)
    try {
      new File(tmpUri).delete();
    } catch {
      // التجاهل آمن
    }
  }
}
