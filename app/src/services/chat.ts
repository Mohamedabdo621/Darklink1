import { registerSignedUrlClearer } from '../lib/ghost';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import type { Conversation, Message, ReplyPreview, Story } from '../lib/types';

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
export async function fetchGhostMessages(conversationId: string): Promise<Message[]> {
  const { data, error } = await supabase.rpc('fetch_ghost_messages', {
    p_conversation: conversationId,
  });
  if (error || !data) return [];
  return data as Message[];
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
export async function fetchReplyPreviews(ids: string[]): Promise<Map<string, ReplyPreview>> {
  const map = new Map<string, ReplyPreview>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return map;
  const { data } = await supabase
    .from('messages')
    .select('id, sender_id, type, body, is_deleted')
    .in('id', unique);
  for (const row of (data ?? []) as ReplyPreview[]) map.set(row.id, row);
  return map;
}

export async function fetchReplyPreview(id: string): Promise<ReplyPreview | null> {
  const map = await fetchReplyPreviews([id]);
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

export async function fetchMessages(conversationId: string): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return [];
  const msgs = (data ?? []) as Message[];
  const previews = await fetchReplyPreviews(
    msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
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
): Promise<Message[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .lt('created_at', before)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return [];
  const msgs = (data ?? []) as Message[];
  const previews = await fetchReplyPreviews(
    msgs.map((m) => m.reply_to_id).filter(Boolean) as string[],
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

export function sendTextMessage(
  conversationId: string,
  senderId: string,
  body: string,
  replyToId?: string | null,
  /** الستوري اللي الرد ده عليها (رد ستوري من story-viewer) */
  storyId?: string | null,
) {
  return insertMessage(conversationId, senderId, {
    type: 'text',
    body: body.trim(),
    reply_to_id: replyToId ?? null,
    story_id: storyId ?? null,
  });
}

/** رفع ملف وسائط/صوت إلى bucket خاص بمسار {conversation}/{sender}/... */
export async function uploadChatFile(
  bucket: 'chat-media' | 'voice-notes',
  conversationId: string,
  senderId: string,
  localUri: string,
  ext: string,
  contentType: string,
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
    // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
    const stored = await uploadMedia(bucket, path, bytes, contentType);
    if (!stored) return null;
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
  await deleteMedia(bucket, path);
}

export function sendMediaMessage(
  conversationId: string,
  senderId: string,
  type: 'image' | 'video',
  mediaPath: string,
  replyToId?: string | null,
  /** مسار صورة الغلاف للفيديو (أول فريم) — بيتخزن في thumbnail_path */
  thumbnailPath?: string | null,
) {
  return insertMessage(conversationId, senderId, {
    type,
    media_path: mediaPath,
    thumbnail_path: thumbnailPath ?? null,
    reply_to_id: replyToId ?? null,
  });
}

export function sendVoiceMessage(
  conversationId: string,
  senderId: string,
  mediaPath: string,
  durationSec: number,
  replyToId?: string | null,
  /** موجة صوتية حقيقية (عينات dB مطبّعة 0..1، ≤40) — null = موجة
   *  اصطناعية عند العرض (رسايل قديمة أو أوفلاين من غير عينات) */
  waveform?: number[] | null,
) {
  return insertMessage(conversationId, senderId, {
    type: 'voice',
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
 *  (قبل الـ migration) التحديث بيفشل وبيرجع false. */
export async function editMessage(
  messageId: string,
  body: string,
): Promise<boolean> {
  const { error } = await supabase
    .from('messages')
    .update({ body: body.trim(), edited_at: new Date().toISOString() })
    .eq('id', messageId);
  return !error;
}

/** وسائط المحادثة (صور/فيديو) لشاشة "الوسائط المشاركة" */
export async function fetchConversationMedia(
  conversationId: string,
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
  return (data ?? []) as Message[];
}

const mediaCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => mediaCache.clear());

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
