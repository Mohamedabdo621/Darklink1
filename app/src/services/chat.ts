import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import { withTimeout } from '../lib/withTimeout';
import { logError } from './errorLog';
import i18n from '../i18n';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import {
  deleteMedia,
  resolveMediaUrl,
  uploadMedia,
  uploadMediaWithProgress,
} from '../lib/mediaStorage';
import type { Conversation, Message, MessageType, ReplyPreview, SharedPost, Story } from '../lib/types';
import { isRawEnvelope } from '../lib/e2eeCore';
import {
  decryptEnvelope,
  decryptMediaBytes,
  E2EEError,
  encryptForPeer,
  encryptMediaBytes,
  getConversationE2EEState,
  getConversationPeer,
  writeDecryptedFile,
  type MediaKeyPayload,
} from '../lib/e2ee';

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

/**
 * هل محادثة 1:1 دي تتبعت مشفرة؟ فريق = لأ بالتصميم (واللافتة بتقول
 * كده). غير كده التشفير إلزامي: لو الطرف التاني معندوش مفتاح/جهاز
 * مسجل بنرمي E2EEError — فشل واضح للمستخدم، عمرنا ما نرجع لنص
 * عادي بصمت (قرار Alex: التشفير يشتغل فعلًا أو يفشل بصوت عالٍ).
 */
async function resolveSendEncryption(
  conversationId: string,
  senderId: string,
): Promise<boolean> {
  const peerId = await getConversationPeer(conversationId, senderId);
  if (!peerId) throw new E2EEError('no_peer_key');
  const state = await getConversationE2EEState(conversationId, senderId, peerId);
  if (state.mode === 'team') return false;
  if (state.mode !== 'encrypted') throw new E2EEError('no_peer_key');
  return true;
}

/** حارس الظرف الخام لأسطح العرض (فقاعة/اقتباس/معاينة قائمة):
 *  أي جسم شكله ظرف تشفير مبيتعرضش كنص أبدًا. */
export function isRawEnvelopeBody(body: string | null | undefined): boolean {
  return isRawEnvelope(body);
}

export function isE2EEError(err: string | null): boolean {
  return !!err && err.startsWith('e2ee:');
}

/** فك رسالة واحدة بعد الجلب: النص العادي زي ما هو؛ المشفرة بتتفك
 *  بالمفتاح المشترك للمحادثة؛ واللي فكها فشل بتتعلم decryptFailed
 *  (بتتعرض كرسالة "مش قادرة تتقرا"، عمرها ما بتظهر كنص مشفر). */
export async function decryptMessageRow(
  m: Message,
  myIdentityId?: string | null,
): Promise<Message> {
  const rawEnvelope = isRawEnvelope(m.body);
  const encrypted = (m.enc_version ?? 0) >= 1 || rawEnvelope;
  if (m.is_deleted || !encrypted || !m.body) {
    // حتى لو enc_version ضايع/صفر: ظرف خام في رسالة نصية مبيعدّيش
    if (rawEnvelope && m.type === 'text' && !m.is_deleted) {
      return { ...m, body: null, wasEncrypted: true, decryptFailed: true };
    }
    return m;
  }
  if (!myIdentityId) {
    // مفيش هوية نفك بيها: النص يختفي ورا حالة فشل واضحة،
    // والظرف الخام مبيظهرش أبدًا.
    return {
      ...m,
      body: m.type === 'text' ? null : m.body,
      wasEncrypted: true,
      decryptFailed: true,
    };
  }
  const peerId = m.sender_id === myIdentityId ? undefined : m.sender_id;
  const plain = await decryptEnvelope(m.body, myIdentityId, m.conversation_id, peerId);
  if (plain === null) {
    // نصية: الجسم بيتصفّر عشان مفيش سطح عرض يقدر يسرّب الظرف.
    // وسائط/فويس: الجسم ظرف مفتاح الملف وبيفضل داخليًا لمحاولة
    // فك الوسائط، وهو أصلًا مبيتعرضش كنص.
    return {
      ...m,
      body: m.type === 'text' ? null : m.body,
      wasEncrypted: true,
      decryptFailed: true,
    };
  }
  if (m.type === 'text') {
    return { ...m, body: plain, wasEncrypted: true };
  }
  // وسائط/فويس: الـ body ظرف فيه مفتاح الملف
  try {
    const parsed = JSON.parse(plain) as Partial<MediaKeyPayload>;
    if (typeof parsed.k !== 'string' || typeof parsed.n !== 'string') {
      return { ...m, wasEncrypted: true, decryptFailed: true };
    }
    return {
      ...m,
      // التعليق كان جوه الظرف — بيرجع نص عادي للعرض تحت الوسيط
      body: typeof parsed.cap === 'string' && parsed.cap ? parsed.cap : null,
      mediaKey: { k: parsed.k, n: parsed.n },
      wasEncrypted: true,
    };
  } catch {
    return { ...m, wasEncrypted: true, decryptFailed: true };
  }
}

/** فك مجموعة رسايل بعد الجلب (نفس ترتيب الدخول). */
export async function decryptMessageRows(
  msgs: Message[],
  myIdentityId?: string | null,
): Promise<Message[]> {
  // حتى من غير هوية: الحارس بيشتغل (ظرف خام مبيعدّيش للعرض)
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
  if ((m.enc_version ?? 0) < 1 || !m.media_path || !myIdentityId) {
    return mediaSignedUrl(
      m.type === 'voice' ? 'voice-notes' : 'chat-media',
      m.media_path,
    );
  }
  const hit = decryptedUriCache.get(m.id);
  if (hit) return hit;
  let mediaKey = m.mediaKey ?? null;
  if (!mediaKey && m.body) {
    const plain = await decryptEnvelope(m.body, myIdentityId, m.conversation_id);
    if (plain) {
      try {
        const parsed = JSON.parse(plain) as Partial<MediaKeyPayload>;
        if (typeof parsed.k === 'string' && typeof parsed.n === 'string') {
          mediaKey = { k: parsed.k, n: parsed.n };
        }
      } catch {
        mediaKey = null;
      }
    }
  }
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

/** حالة تشفير محادثة للعرض في الشاشة (اللافتة فوق الرسايل). */
export async function getChatE2EEState(
  conversationId: string,
  myIdentityId: string,
): Promise<{ mode: 'encrypted' | 'team' | 'no-key'; peerHasKey: boolean; keyChanged?: boolean }> {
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

export async function fetchLastMessage(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<Message | null> {
  const { data } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(10);
  const rows = (data ?? []) as Message[];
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
  const { data: conv } = await supabase
    .from('conversations')
    .select('user_a, user_b, read_a_at, read_b_at')
    .eq('id', conversationId)
    .maybeSingle();
  const readAt = conv ? myReadAt(conv as Conversation, myId) : null;
  let q = supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .neq('sender_id', myId);
  q = readAt ? q.gt('created_at', readAt) : q.is('read_at', null);
  const { count } = await q;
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
    .select('id, conversation_id, sender_id, type, body, is_deleted, enc_version, view_once')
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
  const decrypted = await decryptMessageRows((data ?? []) as Message[], myIdentityId);
  // حذفتها للجميع وأنا المرسل: تختفي من عندي خالص (المستلم
  // بيشوف «رسالة محذوفة» مكانه).
  const msgs = decrypted.filter(
    (m) => !(m.is_deleted && myIdentityId && m.sender_id === myIdentityId),
  );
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
  const decrypted = await decryptMessageRows((data ?? []) as Message[], myIdentityId);
  const msgs = decrypted.filter(
    (m) => !(m.is_deleted && myIdentityId && m.sender_id === myIdentityId),
  );
  const previews = await fetchReplyPreviews(
    msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
    myIdentityId,
  );
  for (const m of msgs) {
    if (m.reply_to_id) m.reply_preview = previews.get(m.reply_to_id) ?? null;
  }
  return msgs;
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await supabase.rpc('mark_conversation_read', { p_conversation: conversationId });
}

async function insertMessage(
  conversationId: string,
  senderId: string,
  fields: Partial<Message>,
): Promise<Message | null> {
  let data: Message | null = null;
  try {
    // مهلة زمنية: طلب معلّق شبكيًا ميفضلش مجمّد طابور الإرسال للأبد
    const res = await withTimeout(
      Promise.resolve(
        supabase
          .from('messages')
          .insert({ conversation_id: conversationId, sender_id: senderId, ...fields })
          .select()
          .single(),
      ),
      15_000,
      'insertMessage',
    );
    if (res.error) {
      lastSendError = res.error.message;
      // تسجيل السبب الحقيقي (غير حد السرعة المتوقع) بدل ابتلاعه صامتًا
      if (!isRateLimitError(res.error.message)) {
        void logError(
          new Error(`insertMessage: ${res.error.code ?? ''} ${res.error.message}`),
          'chat/insertMessage',
        );
      }
      return null;
    }
    data = res.data as Message;
  } catch (e) {
    lastSendError = `network:${e instanceof Error ? e.message : 'insert_failed'}`;
    void logError(e, 'chat/insertMessage');
    return null;
  }
  lastSendError = null;
  if (!data) return null;
  // فك مركزي هنا — نقطة الرجوع الوحيدة لكل إرسال (نص/وسائط/
  // فويس): اللي بيرجع للشاشة نص مقروء (الظرف ملفوف لأجهزتي
  // أنا كمان) أو حالة فشل واضحة، عمره ما يرجع ظرف خام يظهر
  // في الفقاعة لحد ما الريلتايم يلحقه.
  return decryptMessageRow(data, senderId);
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
  if (isE2EEError(err)) return i18n.t('chat.e2eeSendFailed');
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

export async function sendTextMessage(
  conversationId: string,
  senderId: string,
  body: string,
  replyToId?: string | null,
  /** الستوري اللي الرد ده عليها (رد ستوري من story-viewer) */
  storyId?: string | null,
) {
  // E2EE إلزامي (غير الفريق): ظرف v2 ملفوف لأجهزة الطرف الحالية.
  // فشل التشفير = فشل إرسال واضح (lastSendError=e2ee:...)، مش نص عادي.
  const trimmed = body.trim();
  let outBody = trimmed;
  let encVersion = 0;
  try {
    if (await resolveSendEncryption(conversationId, senderId)) {
      const peerId = await getConversationPeer(conversationId, senderId);
      if (!peerId) throw new E2EEError('no_peer_key');
      const enc = await encryptForPeer(senderId, peerId, trimmed);
      outBody = enc.body;
      // 1 لو الطرف على نسخة قديمة (ظرف متوافق)، 2 غير كده
      encVersion = enc.encVersion;
    }
  } catch (e) {
    lastSendError = e instanceof E2EEError ? `e2ee:${e.code}` : 'e2ee:encrypt_failed';
    return null;
  }
  return insertMessage(conversationId, senderId, {
    type: 'text',
    body: outBody,
    enc_version: encVersion,
    reply_to_id: replyToId ?? null,
    story_id: storyId ?? null,
  });
}

/**
 * مشاركة بوست في الشات كبطاقة (2026-12-17) بدل رابط الموقع:
 * رسالة type='post' + shared_post_id، من غير body — فمفيش نص
 * يتشفّر أصلًا (البوست نفسه محتوى منشور، والخادم بيتحقق إن المرسل
 * يقدر يشوفه، والمستلم بيجيب البطاقة بـ get_shared_post برؤيته هو).
 * الرسالة الاختيارية اللي مع المشاركة بتتبعت لوحدها sendTextMessage
 * (مشفرة E2EE زي أي نص) — البطاقة فوقها والفقاعة تحتها زي النموذج.
 */
export async function sendSharedPostMessage(
  conversationId: string,
  senderId: string,
  postId: string,
) {
  return insertMessage(conversationId, senderId, {
    type: 'post',
    body: null,
    enc_version: 0,
    shared_post_id: postId,
    reply_to_id: null,
  });
}

/** كاش بطاقات البوستات المشتركة — نفس البوست ممكن يتبعت في كذا شات،
 *  والبطاقة ثابتة الشكل؛ null محفوظة كمان (مش متاح) عشان منكررش الطلب. */
const sharedPostCache = new Map<string, Promise<SharedPost | null>>();

/** جلب بطاقة بوست مشترك برؤية المستلم الحالية — null = مش متاح له. */
export function fetchSharedPost(postId: string): Promise<SharedPost | null> {
  const hit = sharedPostCache.get(postId);
  if (hit) return hit;
  const req = (async (): Promise<SharedPost | null> => {
    const { data, error } = await supabase.rpc('get_shared_post', {
      p_post_id: postId,
    });
    if (error) {
      // فشل شبكة/خادم مش معناه «مش متاح» — شيل من الكاش عشان
      // المحاولة الجاية (فتح الشات تاني) تعيد الجلب.
      sharedPostCache.delete(postId);
      return null;
    }
    return (data as SharedPost | null) ?? null;
  })();
  sharedPostCache.set(postId, req);
  return req;
}

/** رفع ملف وسائط/صوت إلى bucket خاص بمسار {conversation}/{sender}/...
 *  E2EE: لو المحادثة مشفرة (والخيار مش مقفول صراحة)، بايتات الملف
 *  بتتشفر قبل الرفع بمفتاح عشوائي، والمفتاح بيتخبّى معلّقًا بالمسار
 *  المخزّن لحد ما sendMediaMessage/sendVoiceMessage يحطوه جوه body
 *  الرسالة المشفرة. الرفع نفسه زي ما هو (بايتات مشفرة = بايتات). */
export async function uploadChatFile(
  bucket: 'chat-media' | 'voice-notes',
  conversationId: string,
  senderId: string,
  localUri: string,
  ext: string,
  contentType: string,
  opts?: {
    encrypt?: boolean;
    /** تقدم الرفع الحي 0..1 — فقاعة الفيديو ما تسكتش */
    onProgress?: (ratio: number) => void;
    registerAbort?: (abort: () => void) => void;
  },
): Promise<string | null> {
  const path = `${conversationId}/${senderId}/${Date.now()}.${ext}`;
  // خطأ محاولة سابقة ما يتفسّرش على إنه سبب فشل الرفع ده
  clearChatSendError();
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
    let uploadBytes = bytes;
    let uploadType = contentType;
    let encrypt: boolean;
    try {
      encrypt = opts?.encrypt ?? (await resolveSendEncryption(conversationId, senderId));
    } catch (e) {
      lastSendError = e instanceof E2EEError ? `e2ee:${e.code}` : 'e2ee:encrypt_failed';
      return null;
    }
    if (encrypt) {
      const enc = encryptMediaBytes(bytes);
      uploadBytes = enc.ciphertext;
      uploadType = 'application/octet-stream';
      // المفتاح بيتخبّى لحد الإدخال — وبيتمسح لو الإدخال فشل.
      pendingMediaKeys.set(`b2/${path}`, enc.payload);
    }
    // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
    const stored =
      opts?.onProgress || opts?.registerAbort
        ? await uploadMediaWithProgress(bucket, path, uploadBytes, uploadType, opts)
        : await uploadMedia(bucket, path, uploadBytes, uploadType);
    if (!stored) {
      pendingMediaKeys.delete(`b2/${path}`);
      lastSendError = 'network:upload_failed';
      return null;
    }
    return stored;
  } catch (e) {
    lastSendError = `network:${e instanceof Error ? e.message : 'upload_failed'}`;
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
  /** مرة واحدة: المستلم بيفتحها مرة وبعدها بتتمسح خادميًا ومن التخزين */
  viewOnce?: boolean,
  /** تعليق اختياري — مشفر جوه ظرف مفتاح الوسائط، أو نص عادي
   *  في محادثة الفريق غير المشفرة بالتصميم */
  caption?: string | null,
) {
  const trimmedCaption = caption?.trim() ? caption.trim().slice(0, 500) : null;
  // E2EE: لو الملف اترفع مشفر، مفتاحه المعلّق بيتحط جوه body الرسالة
  // المشفرة (enc_version=1)؛ وإلا الرسالة نص عادي (enc_version=0).
  const mediaKey = consumePendingMediaKey(mediaPath);
  if (thumbnailPath) consumePendingMediaKey(thumbnailPath);
  let body: string | null = trimmedCaption;
  let encVersion = 0;
  if (mediaKey) {
    const peerId = await getConversationPeer(conversationId, senderId);
    const env = peerId
      ? await encryptForPeer(
          senderId,
          peerId,
          JSON.stringify(
            trimmedCaption ? { ...mediaKey, cap: trimmedCaption } : mediaKey,
          ),
        )
          .then((r) => r)
          .catch((e) => {
            lastSendError =
              e instanceof E2EEError ? `e2ee:${e.code}` : 'e2ee:encrypt_failed';
            return null;
          })
      : null;
    if (env) {
      body = env.body;
      encVersion = env.encVersion;
    } else {
      // الملف على التخزين مشفر بس مفتاحه متحطش في الرسالة — امسح
      // الملف بدل ما يتبعت من غير مفتاح (مكانش هيتفتح عند حد).
      await deleteChatFile('chat-media', mediaPath);
      return null;
    }
  }
  return insertMessage(conversationId, senderId, {
    type,
    body,
    enc_version: encVersion,
    media_path: mediaPath,
    // مرة واحدة ملهاش غلاف — الغلاف كان هيسرّب فريم بعد المسح
    thumbnail_path: viewOnce ? null : (thumbnailPath ?? null),
    view_once: !!viewOnce,
    reply_to_id: replyToId ?? null,
  });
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
  /** مرة واحدة: المستلم بيسمعها مرة وبعدها بتتمسح خادميًا ومن التخزين */
  viewOnce?: boolean,
) {
  // E2EE: نفس نمط الوسائط — مفتاح الفويس المشفر جوه body الرسالة.
  // (الموجة نفسها عينات سعة بس، مش محتوى — بتفضل نص عادي.)
  const mediaKey = consumePendingMediaKey(mediaPath);
  let body: string | null = null;
  let encVersion = 0;
  if (mediaKey) {
    const peerId = await getConversationPeer(conversationId, senderId);
    const env = peerId
      ? await encryptForPeer(senderId, peerId, JSON.stringify(mediaKey))
          .then((r) => r)
          .catch((e) => {
            lastSendError =
              e instanceof E2EEError ? `e2ee:${e.code}` : 'e2ee:encrypt_failed';
            return null;
          })
      : null;
    if (env) {
      body = env.body;
      encVersion = env.encVersion;
    } else {
      // الفويس على التخزين مشفر بس مفتاحه متحطش في الرسالة — امسح
      // الملف بدل ما يتبعت من غير مفتاح (مكانش هيتفتح عند حد).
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
    view_once: !!viewOnce,
    reply_to_id: replyToId ?? null,
  });
}

/** نتيجة فتح رسالة مرة واحدة — العقد الخادمي النهائي:
 *  أول فتح: {status:'opened', type, bucket, media_path, thumbnail_path}
 *  (المسار قبل المسح خادميًا من الصف)؛ أو {status:'already_viewed'}
 *  أو {status:'expired'} بلا وسائط — حالة نهائية. العميل بيعرض/
 *  بيشغّل من المسار المرجع، وبيحذف التخزين عند الإغلاق
 *  (deleteViewOnceStorage) مش لحظة الفتح. */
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
    .update({ is_deleted: true, body: null, media_path: null, thumbnail_path: null })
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
  let encVersion: number | null = null;
  if (row && (row.enc_version ?? 0) >= 1 && row.conversation_id && row.sender_id) {
    const peerId = await getConversationPeer(row.conversation_id, row.sender_id);
    if (!peerId) return false;
    try {
      const enc = await encryptForPeer(row.sender_id, peerId, trimmed);
      outBody = enc.body;
      encVersion = enc.encVersion;
    } catch {
      return false;
    }
  }
  const { error } = await supabase
    .from('messages')
    .update({
      body: outBody,
      edited_at: new Date().toISOString(),
      ...(encVersion !== null ? { enc_version: encVersion } : {}),
    })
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
    // مرة واحدة مبتظهرش في الوسائط المشتركة أبدًا
    .or('view_once.is.null,view_once.eq.false')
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
