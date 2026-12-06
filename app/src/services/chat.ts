import { registerSignedUrlClearer } from '../lib/ghost';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import type { Conversation, Message, ReplyPreview, Story } from '../lib/types';
import {
  decryptMediaBytes,
  decryptText,
  encryptMediaBytes,
  encryptText,
  getConversationE2EEState,
  getConversationPeer,
  getSharedSecret,
  mediaKeyFromEnvelope,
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

/** هل محادثة 1:1 دي تتبعت مشفرة؟ (فريق = لأ بالتصميم، ولو الطرف
 *  التاني معندوش مفتاح عام لسه = نص عادي — الشات عمره ما بيتعطل.) */
async function resolveSendEncryption(
  conversationId: string,
  senderId: string,
): Promise<boolean> {
  try {
    const peerId = await getConversationPeer(conversationId, senderId);
    if (!peerId) return false;
    const state = await getConversationE2EEState(conversationId, senderId, peerId);
    return state.mode === 'encrypted';
  } catch {
    return false;
  }
}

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
  // هوية الطرف التاني اللي اتشفر بيها: المرسل نفسه للرسايل الواصلة
  // (في شات الشبح المرسل بيبعت بهوية الشبح)، والمحادثة لرسايلي.
  const peerId = m.sender_id === myIdentityId ? undefined : m.sender_id;
  const secret = await getSharedSecret(m.conversation_id, myIdentityId, peerId);
  if (!secret) return { ...m, wasEncrypted: true, decryptFailed: true };
  if (m.type === 'text') {
    const plain = decryptText(secret, m.body);
    if (plain === null) return { ...m, wasEncrypted: true, decryptFailed: true };
    return { ...m, body: plain, wasEncrypted: true };
  }
  // وسائط/فويس: الـ body ظرف فيه مفتاح الملف — فكّه وعلّقه على الرسالة
  // (الملف نفسه بيتفك عند العرض/التشغيل).
  const mediaKey = mediaKeyFromEnvelope(secret, m.body);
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

/** حالة تشفير محادثة للعرض في الشاشة (اللافتة فوق الرسايل). */
export async function getChatE2EEState(
  conversationId: string,
  myIdentityId: string,
): Promise<{ mode: 'encrypted' | 'team' | 'no-key'; peerHasKey: boolean }> {
  const peerId = await getConversationPeer(conversationId, myIdentityId);
  return getConversationE2EEState(conversationId, myIdentityId, peerId);
}

export async function getOrCreateConversation(
  otherId: string,
  scope?: 'public' | 'ghost',
): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_or_create_conversation', {
    other: otherId,
    p_scope: scope ?? 'public',
  });
  if (error) return null;
  return data as string;
}

/** حلّ شات زوج حسب هوية الفاتح (صارم): مجهول → الشات المجهول
 *  (بينشئ لو مش موجود)، عام → الشات العام الأصلي. بلا استثناء
 *  للرسايل غير المقروءة — كل هوية ليها صندوق منفصل. يرجع null
 *  لو فشل الـ RPC (والمتصل يفتح/يبعت في الشات المفتوح أصلًا). */
export async function resolveIdentityThread(
  otherId: string,
  myScope: 'public' | 'ghost',
): Promise<string | null> {
  return getOrCreateConversation(otherId, myScope);
}

export interface GhostConversationRow {
  id: string;
  is_ghost: boolean;
  other_user_id: string;
  last_message_at: string | null;
  created_at: string;
  last_type: string | null;
  last_preview: string | null;
  unread_count: number;
  my_alias: string | null;
}

/** قايمة محادثات الشبح — مقنّعة من الخادم: الطرف التاني بـ id
 *  الحقيقي (أنا عارفه)، وأنا بـ ghost_id + alias بس. */
export async function listGhostConversations(): Promise<GhostConversationRow[]> {
  const { data, error } = await supabase.rpc('list_ghost_conversations');
  if (error || !data) return [];
  return data as GhostConversationRow[];
}

/** رسايل محادثة شبح — مقنّعة من الخادم (sender_alias للمرسل الشبح). */
export async function fetchGhostMessages(
  conversationId: string,
  myIdentityId?: string | null,
): Promise<Message[]> {
  const { data, error } = await supabase.rpc('fetch_ghost_messages', {
    p_conversation: conversationId,
  });
  if (error || !data) return [];
  return decryptMessageRows(data as Message[], myIdentityId);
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
  if (error) return [];
  const msgs = await decryptMessageRows((data ?? []) as Message[], myIdentityId);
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
  if (error) return [];
  const msgs = await decryptMessageRows((data ?? []) as Message[], myIdentityId);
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
  const { data, error } = await supabase
    .from('messages')
    .insert({ conversation_id: conversationId, sender_id: senderId, ...fields })
    .select()
    .single();
  if (error) {
    lastSendError = error.message;
    return null;
  }
  lastSendError = null;
  return data as Message;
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
) {
  // E2EE: لو المحادثة مشفرة، النص بيتبعت ظرف مشفر (enc_version=1)؛
  // ولو فريق أو الطرف التاني لسه معندوش مفتاح، نص عادي (enc_version=0)
  // — الإرسال عمره ما بيتعطل بسبب التشفير.
  const trimmed = body.trim();
  let outBody = trimmed;
  let encVersion = 0;
  if (await resolveSendEncryption(conversationId, senderId)) {
    const secret = await getSharedSecret(conversationId, senderId);
    if (secret) {
      const env = encryptText(secret, trimmed);
      if (env) {
        outBody = env;
        encVersion = 1;
      }
    }
  }
  return insertMessage(conversationId, senderId, {
    type: 'text',
    body: outBody,
    enc_version: encVersion,
    reply_to_id: replyToId ?? null,
    story_id: storyId ?? null,
  });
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
    let uploadBytes = bytes;
    let uploadType = contentType;
    const encrypt = opts?.encrypt ?? (await resolveSendEncryption(conversationId, senderId));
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
      await deleteChatFile('chat-media', mediaPath);
      return null;
    }
  }
  return insertMessage(conversationId, senderId, {
    type,
    body,
    enc_version: encVersion,
    media_path: mediaPath,
    thumbnail_path: thumbnailPath ?? null,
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
