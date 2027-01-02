import { pruneCacheKeys, readTabCache, writeTabCache } from '../tabs/tabCache';
import type { Message, PublicProfile } from '../types';

export type CachedReactionSummary = { emoji: string; count: number; mine: boolean };

/**
 * كاش رسائل الشات على الجهاز (cache-first): كل دخول لشات اتفتح قبل
 * كده يعرض آخر رسائله المحفوظة فورًا — مفيش شاشة فاضية ولا انتظار
 * تحميل — والجديد بس بييجي في الخلفية ويندمج فوق المعروض.
 *
 * المفتاح فيه معرّف حسابي + معرّف المحادثة، فحساب مختلف على نفس
 * الموبايل ما يشوفش رسائل حساب تاني أبدًا. بنحفظ آخر ١٠٠ رسالة بس
 * (نفس نافذة الجلب) عشان الحجم يفضل صغير.
 *
 * رسائل «مرة واحدة» ما بتتحفظش بمحتواها أبدًا: الكاش بيخزن هيكلها
 * بس (نوع/وقت/حالة فتح) من غير نص ولا مسار ملف ولا مفتاح وسائط،
 * والمنتهية صلاحيتها بتتشال من الكاش خالص. التجريد بيحصل عند
 * الكتابة وعند القراءة معًا، فكاش قديم فيه محتوى صريح بيتنضف أول
 * قراءة بدل ما يفضل على الجهاز بلا انتهاء.
 *
 * الفراغ المؤكد مقابل فشل الشبكة: لو كل الرسائل اتحذفت/اتخفت بعد
 * نجاح خادم، الفراغ ده لازم يتكتب فعلًا (confirmedEmpty) وإلا
 * المحذوف يرجع في فتح بارد/أوفلاين. أما قائمة فاضية جاية من جلب
 * فاشل/غير مؤكد فما بتمسحش المحفوظ أبدًا — writeChatCache من غير
 * confirmedEmpty بيرفض كتابة فراغ الرسائل ويرجع false.
 *
 * حدود الحجم/العمر: reactions مربوطة بالرسائل المحفوظة بس (أي
 * ملخص لرسالة مش في الكاش بيترمي)، hiddenIds مسقوفة، عدد مفاتيح
 * كاش الشات لكل حساب مسقوف بإخلاء الأقدم، وعمر الكاش نفسه مسقوف
 * في tabCache (٣٠ يوم) فمفيش محتوى بيقعد على الجهاز للأبد.
 *
 * ملحوظة صريحة: أول دخول لشات لسه ما اتفتحش على الجهاز ده بيحمّل
 * من الشبكة مرة واحدة (مفيش كاش أصلًا)، وبعدها كل دخول فوري.
 * الروابط الموقّعة للصور صلاحيتها ساعة — لو انتهت، الصورة بتقع على
 * بديلها وبييجي رابط جديد مع تحديث الخلفية.
 */

export type ChatCacheData = {
  messages: Message[];
  other: PublicProfile | null;
  otherId: string | null;
  reactions: Record<string, CachedReactionSummary[]>;
  /** IDs «حذف لديّ» — محفوظة محليًا عشان الرسالة ما ترجعش أوفلاين
   *  ولا من كاش قديم لو فشل جلب hidden_messages. */
  hiddenIds?: string[];
};

/** آخر رسائل محفوظة لكل شات (نفس نافذة الجلب). */
const MAX_CACHED_MESSAGES = 100;
/** سقف ملخصات التفاعل للرسالة الواحدة (أنواع إيموجي مختلفة). */
const MAX_REACTIONS_PER_MESSAGE = 8;
/** سقف hiddenIds المحفوظة لكل شات — الأحدث بس. اللي أقدم من كده
 *  بيرجع من جلب hidden_messages عند أول اتصال؛ أوفلاين بعد أكتر
 *  من ١٠٠٠ إخفاء في شات واحد ممكن الأقدم يظهر — مقايضة حجم مقبولة
 *  قصاد نمو بلا حد. */
const MAX_HIDDEN_IDS = 1000;
/** سقف عدد شاتات محفوظة لكل حساب — الأقدم (بـ savedAt) بيُخلى. */
export const MAX_CHAT_CACHE_KEYS_PER_ACCOUNT = 50;

export function chatCacheKey(myId: string, conversationId: string): string {
  return `chatcache:${myId}:${conversationId}`;
}

/** رسالة مرة واحدة منتهية؟ انتهاء صريح من الخادم عدّى، أو اتفتحت
 *  خلاص وعدّى عليها يوم — بعدها الهيكل نفسه ملوش لازمة في الكاش. */
function isExpiredViewOnce(m: Message, now: number): boolean {
  if (!m.view_once) return false;
  if (m.view_once_expires_at) {
    const t = Date.parse(m.view_once_expires_at);
    if (!Number.isNaN(t) && t <= now) return true;
  }
  if (m.viewed_at) {
    const t = Date.parse(m.viewed_at);
    if (!Number.isNaN(t) && now - t > 24 * 60 * 60 * 1000) return true;
  }
  return false;
}

/** تجريد محتوى مرة واحدة قبل الحفظ/بعد القراءة: الهيكل يفضل عشان
 *  الفقاعة تظهر مكانها، والمحتوى نفسه ما يقعدش على الجهاز. */
function sanitizeForCache(messages: Message[]): Message[] {
  const now = Date.now();
  const out: Message[] = [];
  for (const m of messages) {
    if (isExpiredViewOnce(m, now)) continue;
    let msg = m;
    if (m.view_once) {
      msg = {
        ...m,
        body: null,
        media_path: null,
        thumbnail_path: null,
        waveform: null,
      };
    }
    if (msg.reply_preview?.view_once && msg.reply_preview.body) {
      msg = { ...msg, reply_preview: { ...msg.reply_preview, body: null } };
    }
    out.push(msg);
  }
  return out;
}

/** تقليم hiddenIds: بلا تكرار، نصوص بس، الأحدث لحد السقف.
 *  ترتيب الإدخال = ترتيب الإخفاء (Set عند المستدعي)، فالأخير أحدث. */
function pruneHiddenIds(ids: string[] | undefined): string[] {
  const seen = new Set<string>();
  for (const id of ids ?? []) {
    if (typeof id === 'string' && id) seen.add(id);
  }
  return [...seen].slice(-MAX_HIDDEN_IDS);
}

/** تقليم reactions: ملخصات الرسائل المحفوظة بس، بشكل سليم ومسقوفة
 *  لكل رسالة — ملخص لرسالة اتحذفت/خرجت من النافذة ما يقعدش للأبد. */
function pruneReactions(
  reactions: Record<string, CachedReactionSummary[]> | undefined,
  keptMessageIds: Set<string>,
): Record<string, CachedReactionSummary[]> {
  const out: Record<string, CachedReactionSummary[]> = {};
  if (!reactions || typeof reactions !== 'object') return out;
  for (const [messageId, summaries] of Object.entries(reactions)) {
    if (!keptMessageIds.has(messageId) || !Array.isArray(summaries)) continue;
    const clean = summaries
      .filter(
        (s) =>
          s &&
          typeof s.emoji === 'string' &&
          s.emoji.length > 0 &&
          typeof s.count === 'number' &&
          Number.isFinite(s.count) &&
          s.count > 0,
      )
      .slice(0, MAX_REACTIONS_PER_MESSAGE)
      .map((s) => ({ emoji: s.emoji, count: s.count, mine: !!s.mine }));
    if (clean.length) out[messageId] = clean;
  }
  return out;
}

/**
 * مراية ذاكرة للكاش: آخر نسخة مقروءة/مكتوبة لكل محادثة، عشان
 * دخول الشات يرسم الرسايل في أول إطار متزامنًا من غير انتظار
 * قراءة AsyncStorage أصلًا — صفر ثانية انتظار. بتتعبّى من كل
 * قراءة وكتابة (ومنها تجهيز الإشعار قبل الفتح).
 */
const memoryMirror = new Map<string, ChatCacheData>();

export function peekChatCache(
  myId: string,
  conversationId: string,
): ChatCacheData | null {
  return memoryMirror.get(chatCacheKey(myId, conversationId)) ?? null;
}

export async function readChatCache(
  myId: string,
  conversationId: string,
): Promise<ChatCacheData | null> {
  const entry = await readTabCache<ChatCacheData>(chatCacheKey(myId, conversationId));
  if (!entry || !Array.isArray(entry.data?.messages)) return null;
  const hiddenIds = pruneHiddenIds(entry.data.hiddenIds);
  const hidden = new Set(hiddenIds);
  const messages = sanitizeForCache(entry.data.messages)
    .filter((m) => m && typeof m.id === 'string' && !hidden.has(m.id))
    .slice(0, MAX_CACHED_MESSAGES);
  const result: ChatCacheData = {
    ...entry.data,
    hiddenIds,
    messages,
    reactions: pruneReactions(
      entry.data.reactions,
      new Set(messages.map((m) => m.id)),
    ),
  };
  memoryMirror.set(chatCacheKey(myId, conversationId), result);
  return result;
}

/**
 * كتابة كاش الشات. بترجع true لو اتكتبت فعلًا.
 *
 * confirmedEmpty: المستدعي بيأكد صراحة إن فراغ الرسائل حقيقة
 * مؤكدة من الخادم (جلب اكتمل بلا خطأ ورجع فاضي، أو حذف/إخفاء آخر
 * رسالة نجح) — الفراغ بيتكتب فالمحذوف ما يرجعش في فتح بارد/أوفلاين.
 * من غير التأكيد ده، قائمة رسائل فاضية ما بتتكتبش أبدًا: فشل شبكة
 * بيرجع [] شبه الفراغ الحقيقي، ومسح المحفوظ بيه كان هيضيّع الشات
 * أوفلاين. استثناء محسوب: رسائل موجودة أصلًا وكلها اتفلترت
 * بالإخفاء المحلي/انتهاء مرة-واحدة — ده فراغ مؤكد بطبيعته (فعل
 * محلي/وقت عدّى) وبيتكتب حتى من غير العلم، وإلا المخفي يرجع.
 */
export async function writeChatCache(
  myId: string,
  conversationId: string,
  data: ChatCacheData,
  opts?: { confirmedEmpty?: boolean },
): Promise<boolean> {
  const hiddenIds = pruneHiddenIds(data.hiddenIds);
  const hidden = new Set(hiddenIds);
  const rawMessages = Array.isArray(data.messages) ? data.messages : [];
  const messages = sanitizeForCache(rawMessages)
    .filter((m) => m && typeof m.id === 'string' && !hidden.has(m.id))
    .slice(0, MAX_CACHED_MESSAGES);
  // المراية تتحدّث فورًا قبل أي كتابة على القرص — الدخول الجاي
  // يرسم من الذاكرة في أول إطار
  if (messages.length) {
    memoryMirror.set(chatCacheKey(myId, conversationId), {
      messages,
      other: data.other ?? null,
      otherId: data.otherId ?? null,
      reactions: data.reactions ?? {},
      hiddenIds,
    });
  }

  if (messages.length === 0) {
    const emptiedLocally = rawMessages.length > 0;
    if (!opts?.confirmedEmpty && !emptiedLocally) return false;
    // فراغ مؤكد: اكتبه فعلًا (allowEmpty) مع إبقاء other/hiddenIds
    // المسقوفة — البروفايل لسه صالح، والإخفاء لسه لازم يمنع الرجوع
    // لو جلب الرسائل نجح وجلب hidden_messages فشل.
    const emptyKey = chatCacheKey(myId, conversationId);
    const writtenEmpty = await writeTabCache(
      emptyKey,
      {
        messages: [],
        other: data.other ?? null,
        otherId: data.otherId ?? null,
        reactions: {},
        hiddenIds,
      } satisfies ChatCacheData,
      { allowEmpty: true },
    );
    if (writtenEmpty) {
      void pruneCacheKeys(
        `chatcache:${myId}:`,
        MAX_CHAT_CACHE_KEYS_PER_ACCOUNT,
        emptyKey,
      );
    }
    return writtenEmpty;
  }

  const key = chatCacheKey(myId, conversationId);
  const written = await writeTabCache(key, {
    ...data,
    hiddenIds,
    messages,
    reactions: pruneReactions(
      data.reactions,
      new Set(messages.map((m) => m.id)),
    ),
  } satisfies ChatCacheData);
  if (written) {
    void pruneCacheKeys(
      `chatcache:${myId}:`,
      MAX_CHAT_CACHE_KEYS_PER_ACCOUNT,
      key,
    );
  }
  return written;
}
