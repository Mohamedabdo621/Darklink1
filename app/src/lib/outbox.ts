// DARKLINK — قائمة انتظار الرسائل غير المرسلة (v1.6.0)
// لما النت يقطع، الرسالة بتتحفظ محليًا (AsyncStorage) فبتفضل حتى بعد
// إغلاق التطبيق، وبتتبعت تلقائيًا بنفس الترتيب لما النت يرجع —
// من غير تكرار (كل رسالة ليها معرّف محلي فريد). الوسائط بتترفع من
// الملف المحلي لما النت يرجع، فالرسالة مش بتضيع.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { appAlert } from './dialog';
import i18n from '../i18n';
import { VIDEO_ENABLED } from './featureFlags';
import { supabase } from './supabase';
import type { Message } from './types';
import {
  clearChatSendError,
  deleteChatFile,
  getLastChatSendError,
  isRateLimitError,
  rateLimitMessage,
  sendMediaMessage,
  sendTextMessage,
  sendVoiceMessage,
  uploadChatFile,
} from '../services/chat';

const OUTBOX_KEY = 'darklink:outbox:v1';
const MAX_ATTEMPTS = 3;
/** سقف عدد عناصر الطابور (كل الحسابات — مفتاح واحد). عند تجاوزه
 *  بيُخلى الأقدم المستنفد أولًا ثم الأقدم عمومًا، فالطابور ما
 *  ينموش بلا حد على الجهاز. */
export const OUTBOX_MAX_ITEMS = 200;
/** عنصر استنفد محاولاته واتنبّه عنه المستخدم (إعادة/حذف/لاحقًا):
 *  بعد ٧ أيام من استنفاده بيتنضف من الطابور بدل ما يقعد للأبد —
 *  إعادة المحاولة اليدوية قبل كده بتصفّر العداد والانتهاء معًا. */
const EXHAUSTED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** تراجع إعادة المحاولة التلقائية: ٥ ثم ١٥ ثم ٦٠ ثانية */
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000];
export const OUTBOX_MAX_ATTEMPTS = MAX_ATTEMPTS;

export type OutboxItemType = 'text' | 'image' | 'video' | 'voice';

export interface OutboxItem {
  localId: string;
  conversationId: string;
  senderId: string;
  type: OutboxItemType;
  body?: string | null;
  /** مسار الملف المحلي (للوسائط والفويس) — يُرفع لما النت يرجع */
  localUri?: string | null;
  ext?: string;
  contentType?: string;
  bucket?: 'chat-media' | 'voice-notes';
  durationSec?: number;
  /** موجة صوتية حقيقية للفويس (عينات 0..1) — بتتبعت مع الفلاش */
  waveform?: number[] | null;
  replyToId?: string | null;
  createdAt: number;
  attempts: number;
  /** آخر سبب فشل (للعرض المفهوم عند الفشل النهائي) */
  lastError?: string | null;
  /** وقت استنفاد المحاولات — منه بيتحسب انتهاء العنصر المستنفد */
  failedAt?: number | null;
}

function newLocalId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** عنصر مستنفد عدّى عمره؟ (٧ أيام من failedAt، أو من إنشائه
 *  لعناصر قديمة قبل failedAt) — بيتنضف بدل ما يقعد للأبد. */
function isExpiredExhausted(item: OutboxItem, now: number): boolean {
  if (item.attempts < MAX_ATTEMPTS) return false;
  const since = item.failedAt ?? item.createdAt;
  return now - since > EXHAUSTED_TTL_MS;
}

/** تنضيف قائمة الطابور: شكل سليم بس، بلا مستنفد منتهي، وبسقف
 *  العدد (إخلاء الأقدم المستنفد أولًا ثم الأقدم عمومًا). */
function pruneOutboxItems(items: OutboxItem[], now = Date.now()): OutboxItem[] {
  const valid = items.filter(
    (i) =>
      i &&
      typeof i.localId === 'string' &&
      typeof i.conversationId === 'string' &&
      typeof i.senderId === 'string' &&
      typeof i.createdAt === 'number' &&
      Number.isFinite(i.createdAt) &&
      !isExpiredExhausted(i, now),
  );
  if (valid.length <= OUTBOX_MAX_ITEMS) return valid;
  const byAge = [...valid].sort((a, b) => a.createdAt - b.createdAt);
  const evict = new Set<string>();
  for (const i of byAge) {
    if (valid.length - evict.size <= OUTBOX_MAX_ITEMS) break;
    if (i.attempts >= MAX_ATTEMPTS) evict.add(i.localId);
  }
  for (const i of byAge) {
    if (valid.length - evict.size <= OUTBOX_MAX_ITEMS) break;
    evict.add(i.localId);
  }
  return valid.filter((i) => !evict.has(i.localId));
}

export async function loadOutbox(): Promise<OutboxItem[]> {
  try {
    const raw = await AsyncStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as OutboxItem[];
    // القراءة بترجع المنضّف (بلا مستنفد منتهي/تالف) — الحفظ الفعلي
    // للتنضيف بيحصل مع أول تعديل على الطابور (mutateOutbox)
    return Array.isArray(arr) ? pruneOutboxItems(arr) : [];
  } catch {
    return [];
  }
}

async function saveOutbox(items: OutboxItem[]): Promise<void> {
  try {
    await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch {
    // التخزين المحلي غير متاح — الرسالة هتضيع لو اتقفل التطبيق
  }
}

/** قفل تسلسلي لقراءة/كتابة الطابور: إرسالين سريعين ورا بعض
 *  (أو إدخال أثناء تفريغ شغال) كانوا ممكن يقرأوا نفس القائمة
 *  والكتابة التانية تمسح الأولى — الرسالة تضيع بصمت. كل تعديل
 *  بيعدّي هنا في دوره، والإرسال نفسه بره القفل. */
let mutateChain: Promise<unknown> = Promise.resolve();
function mutateOutbox<T>(
  fn: (items: OutboxItem[]) => { items: OutboxItem[]; result: T },
): Promise<T> {
  const run = mutateChain.then(async () => {
    const { items, result } = fn(await loadOutbox());
    // كل تعديل بيعدّي على التنضيف/السقف قبل الحفظ
    await saveOutbox(pruneOutboxItems(items));
    return result;
  });
  mutateChain = run.catch(() => {});
  return run;
}

/** جيل الطابور — بيزيد مع كل مسح خروج (clearOutboxForAccount).
 *  تفريغ بدأ قبل المسح بيقف عند أول فحص بعده بدل ما يكمل إرسال/
 *  تنبيه لحساب خرج، وتعديلات الطابور نفسها متسلسلة مع المسح على
 *  نفس القفل فما بترجّعش عنصر اتمسح (التعديل اللي بعد المسح
 *  بيقرأ القائمة بعد المسح ويطبّق عليها). ملحوظة: الحماية دي
 *  بتشتغل بس لو مسح الخروج عدّى من هنا؛ تعديل مفتاح الطابور من
 *  AsyncStorage مباشرة بيعدّي القفل ويرجّع السباق. */
let outboxGeneration = 0;

/**
 * مسح عناصر حساب واحد من الطابور عند الخروج (طابور حساب تاني ما
 * يتمسش). من غير معرّف معروف بنمسح الكل: الخروج أهم من الاحتفاظ.
 * بيعدّي على نفس قفل تعديل الطابور ويرفع الجيل، فتعديل/تفريغ
 * شغال ما يرجّعش عنصر اتمسح. ده البديل الآمن عن تعديل مفتاح
 * الطابور من بره الملف ده.
 */
export async function clearOutboxForAccount(
  accountId: string | null,
): Promise<void> {
  outboxGeneration++;
  await mutateOutbox((items) => ({
    items: accountId ? items.filter((i) => i.senderId !== accountId) : [],
    result: null,
  }));
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let foregroundHooked = false;

/** عودة التطبيق للمقدمة تفرّغ الطابور — مش بس فتح الشات/تغيّر الشبكة */
function hookForegroundFlush(): void {
  if (foregroundHooked) return;
  foregroundHooked = true;
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void flushOutbox();
  });
}

/** جدولة تفريغ تلقائي بتراجع زمني — أي فشل عابر ما يبقاش تعليقًا دائمًا */
export function scheduleOutboxRetry(attempts = 0): void {
  hookForegroundFlush();
  if (retryTimer) clearTimeout(retryTimer);
  const delay = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length - 1)];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOutbox();
  }, delay);
}

export async function enqueueOutbox(
  item: Omit<OutboxItem, 'localId' | 'createdAt' | 'attempts'>,
): Promise<OutboxItem> {
  const full: OutboxItem = {
    ...item,
    localId: newLocalId(),
    createdAt: Date.now(),
    attempts: 0,
  };
  await mutateOutbox((items) => ({ items: [...items, full], result: null }));
  // إعادة محاولة تلقائية بعد ٥ ثوانٍ حتى لو مفيش فتح شات/تغيّر شبكة
  scheduleOutboxRetry(0);
  return full;
}

export async function removeOutbox(localId: string): Promise<void> {
  await mutateOutbox((items) => ({
    items: items.filter((i) => i.localId !== localId),
    result: null,
  }));
}

export async function loadOutboxFor(
  conversationId: string,
): Promise<OutboxItem[]> {
  const items = await loadOutbox();
  return items
    .filter((i) => i.conversationId === conversationId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

// ---------- إشعار الشاشات المفتوحة بنجاح الإرسال ----------

type OutboxSentListener = (msg: Message, localId: string) => void;
const listeners = new Set<OutboxSentListener>();

export function onOutboxSent(fn: OutboxSentListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// ---------- إشعار فشل الإرسال النهائي / حد السرعة ----------

type OutboxFailedListener = (item: OutboxItem) => void;
const failedListeners = new Set<OutboxFailedListener>();

/** مستمع لما عنصر يستنفد محاولاته (3) — عشان شاشة الشات تعرض زر إعادة
 *  محاولة دائم جنب الرسالة المعلّقة (الحوار نفسه بيطلع من هنا برضه). */
export function onOutboxFailed(fn: OutboxFailedListener): () => void {
  failedListeners.add(fn);
  return () => {
    failedListeners.delete(fn);
  };
}

type OutboxRateLimitedListener = (item: OutboxItem) => void;
const rateLimitedListeners = new Set<OutboxRateLimitedListener>();

/** مستمع لما الإرسال يترفض من حد السرعة على السيرفر (20/دقيقة أو 300/يوم)
 *  — عشان شاشة الشات تقدر تعرض الرسالة العربية جوّه المحادثة نفسها. */
export function onOutboxRateLimited(fn: OutboxRateLimitedListener): () => void {
  rateLimitedListeners.add(fn);
  return () => {
    rateLimitedListeners.delete(fn);
  };
}

/** إعادة محاولة عنصر معلّق يدويًا (بتصفّر عداد المحاولات وبتبعت القائمة). */
export async function retryOutboxItem(localId: string): Promise<void> {
  await mutateOutbox((items) => ({
    items: items.map((i) =>
      i.localId === localId
        ? { ...i, attempts: 0, lastError: null, failedAt: null }
        : i,
    ),
    result: null,
  }));
  rateLimitNotified = false;
  await flushOutbox();
}

function describeItem(item: OutboxItem): string {
  switch (item.type) {
    case 'text':
      return item.body ? `«${item.body.slice(0, 40)}»` : i18n.t('misc.textMessage');
    case 'image':
      return i18n.t('misc.photo');
    case 'video':
      return i18n.t('misc.video');
    case 'voice':
      return i18n.t('misc.voiceMessage');
  }
}

/** عنصر استنفد 3 محاولات: بيفضل في القائمة (مش حذف صامت) والمستخدم
 *  بيتنبّه مع عرض إعادة المحاولة أو الحذف. */
function notifyFailed(item: OutboxItem): void {
  failedListeners.forEach((fn) => fn(item));
  const reason = item.lastError
    ? `\n${i18n.t('chat.sendFailedRetry')}: ${item.lastError}`
    : '';
  appAlert(i18n.t('misc.sendFailedTitle'), i18n.t('misc.sendFailedBody', { desc: describeItem(item) }) + reason, [
    {
      text: i18n.t('misc.retrySend'),
      onPress: () => void retryOutboxItem(item.localId),
    },
    {
      text: i18n.t('misc.deleteMessage'),
      style: 'destructive',
      onPress: () => void removeOutbox(item.localId),
    },
    { text: i18n.t('misc.later'), style: 'cancel' },
  ]);
}

/** اتنبّهنا عن حد السرعة في الحلقة دي ولا لسه — بيتفك لما إرسال ينجح
 *  أو المستخدم يعيد المحاولة يدويًا، عشان التنبيه يطلع مرة لكل واقعة. */
let rateLimitNotified = false;

function notifyRateLimited(item: OutboxItem): void {
  rateLimitedListeners.forEach((fn) => fn(item));
  if (rateLimitNotified) return;
  rateLimitNotified = true;
  appAlert(
    i18n.t('misc.sendingTooFast'),
    rateLimitMessage(getLastChatSendError()) ??
      i18n.t('misc.sendingTooFastBody'),
    [
      {
        text: i18n.t('common.retry'),
        onPress: () => void retryOutboxItem(item.localId),
      },
      { text: i18n.t('misc.later'), style: 'cancel' },
    ],
  );
}

// ---------- إرسال عنصر واحد ----------

async function sendOutboxItem(item: OutboxItem): Promise<Message | null> {
  // صفّر خطأ الإرسال قبل المحاولة — عشان فشل الرفع (من غير إدخال)
  // ميتفسّرش غلط على إنه حد سرعة من محاولة سابقة.
  clearChatSendError();
  switch (item.type) {
    case 'text':
      return sendTextMessage(
        item.conversationId,
        item.senderId,
        item.body ?? '',
        item.replyToId,
      );
    case 'image':
    case 'video': {
      if (!item.localUri || !item.bucket) return null;
      const path = await uploadChatFile(
        item.bucket,
        item.conversationId,
        item.senderId,
        item.localUri,
        item.ext ?? 'jpg',
        item.contentType ?? 'image/jpeg',
      );
      if (!path) return null;
      const msg = await sendMediaMessage(
        item.conversationId,
        item.senderId,
        item.type,
        path,
        item.replyToId,
      );
      // الرفع نجح بس الإدخال فشل — امسح الملف من التخزين (يتيم)،
      // والملف المحلي بيفضل في القائمة عشان إعادة المحاولة ترفعه تاني.
      if (!msg) await deleteChatFile(item.bucket, path);
      return msg;
    }
    case 'voice': {
      if (!item.localUri) return null;
      const path = await uploadChatFile(
        'voice-notes',
        item.conversationId,
        item.senderId,
        item.localUri,
        'm4a',
        'audio/mp4',
      );
      if (!path) return null;
      const msg = await sendVoiceMessage(
        item.conversationId,
        item.senderId,
        path,
        item.durationSec ?? 0,
        item.replyToId,
        item.waveform ?? null,
      );
      if (!msg) await deleteChatFile('voice-notes', path);
      return msg;
    }
  }
}

let flushing = false;

/** معرّفات رسائل اتبعتت في الجلسة دي — فحص عدم التكرار ما يطابقش
 *  رسالة توأم اتبعتت قصدًا قبلها. */
const sentMessageIds = new Set<string>();

/**
 * منع التكرار عند رجوع النت: محاولة سابقة ممكن تكون وصلت الخادم
 * والرد ضاع، فإعادة الإرسال تعمل نسخة تانية. قبل إعادة نص حاول
 * قبل كده، ندوّر على نفس النص مني في نفس المحادثة من وقت كتابته —
 * لو موجود، هو ده المرسل ونعتبر العنصر خلص من غير إرسال جديد.
 */
async function findAlreadySent(item: OutboxItem): Promise<Message | null> {
  if (item.type !== 'text' || item.attempts === 0 || !item.body) return null;
  try {
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', item.conversationId)
      .eq('sender_id', item.senderId)
      .eq('body', item.body.trim())
      .gte('created_at', new Date(item.createdAt - 5_000).toISOString())
      .order('created_at', { ascending: true })
      .limit(5);
    const hit = ((data ?? []) as Message[]).find(
      (m) =>
        !sentMessageIds.has(m.id) &&
        (m.reply_to_id ?? null) === (item.replyToId ?? null),
    );
    return hit ?? null;
  } catch {
    return null;
  }
}

/** يبعت كل عناصر القائمة بنفس الترتيب. عند أول فشل (شبكة) يوقف (عشان
 *  الترتيب يفضل). العنصر اللي يستنفد 3 محاولات بيفضل في القائمة
 *  (مش حذف صامت) والمستخدم بيتنبّه مع عرض إعادة المحاولة — والعناصر
 *  اللي بعده بتكمل عشان القائمة متقفش للأبد. حد السرعة (20/دقيقة أو
 *  300/يوم) مش بيستهلك محاولة: الإرسال بيوقف والتنبيه بيطلع مرة. */
export async function flushOutbox(): Promise<void> {
  hookForegroundFlush();
  if (flushing) return;
  flushing = true;
  const generationAtStart = outboxGeneration;
  // عناصر اتحاولت في الجولة دي — عشان رسالة تدخل أثناء التفريغ
  // تتبعت في نفس الجولة فورًا (مش تستنى مؤقت إعادة المحاولة)،
  // واللي فشل ما يتعادش في حلقة لا نهائية.
  const attempted = new Set<string>();
  // عزل الحسابات: طابور حساب ما يتبعتش من جلسة حساب تاني — يفضل
  // مركون لحد ما صاحبه يرجع، بلا استهلاك محاولات
  let sessionUserId: string | null = null;
  try {
    const { data } = await supabase.auth.getSession();
    sessionUserId = data.session?.user.id ?? null;
  } catch {
    sessionUserId = null;
  }
  try {
    for (;;) {
    const items = (await loadOutbox())
      .sort((a, b) => a.createdAt - b.createdAt)
      .filter((i) => !attempted.has(i.localId));
    if (!items.length) break;
    let stopped = false;
    for (const item of items) {
      // مسح خروج حصل أثناء التفريغ — وقّف: لا إرسال ولا تنبيه
      // لحساب خرج، والعناصر الممسوحة ما ترجعش
      if (generationAtStart !== outboxGeneration) {
        stopped = true;
        break;
      }
      attempted.add(item.localId);
      // الفيديو متوقف مؤقتًا: فيديو معلّق من قبل التعطيل يفضل مركون
      // في الطابور كما هو (بلا حذف وبلا استهلاك محاولات) لحد ما
      // الفيديو يرجع، وباقي الرسايل بتكمل عادي.
      if (!sessionUserId || item.senderId !== sessionUserId) continue;
      if (!VIDEO_ENABLED && item.type === 'video') continue;
      // مركون بعد استنفاد المحاولات — اتنبّه عنه قبل كده، مستني المستخدم
      if (item.attempts >= MAX_ATTEMPTS) continue;
      let msg: Message | null = null;
      try {
        msg = (await findAlreadySent(item)) ?? (await sendOutboxItem(item));
      } catch {
        msg = null;
      }
      if (!msg) {
        const err = getLastChatSendError();
        // حد السرعة: مش فشل شبكة — لا محاولة بتتحسب ولا القائمة بتتقدم،
        // والرسالة بتفضل في مكانها لحد ما المستخدم يعيد المحاولة.
        if (isRateLimitError(err)) {
          if (generationAtStart === outboxGeneration) notifyRateLimited(item);
          // إعادة تلقائية بعد دقيقة (حد الدقيقة بيعدّي) بدل ما
          // الرسالة تستنى فتح الشات/رجوع المقدمة — التنبيه مرة واحدة
          scheduleOutboxRetry(2);
          stopped = true;
          break;
        }
        const next = item.attempts + 1;
        const failedItem: OutboxItem = {
          ...item,
          attempts: Math.min(next, MAX_ATTEMPTS),
          lastError: err,
          // ختم الاستنفاد — منه بيتحسب انتهاء العنصر بعد ٧ أيام
          failedAt: next >= MAX_ATTEMPTS ? Date.now() : item.failedAt ?? null,
        };
        await mutateOutbox((all) => ({
          items: all.map((i) => (i.localId === item.localId ? failedItem : i)),
          result: null,
        }));
        if (next >= MAX_ATTEMPTS) {
          // بلا تنبيه لو الطابور اتمسح (خروج) أثناء المحاولة
          if (generationAtStart === outboxGeneration) notifyFailed(failedItem);
          continue;
        }
        // فشل شبكي (أو رفع بلا خطأ خادم): وقّف حفاظًا على الترتيب
        // وجدول إعادة تلقائية بتراجع ١٥ ثم ٦٠ ثانية.
        const networkish =
          !err || /network|fetch|timeout|timed out|connection/i.test(err);
        if (networkish) {
          scheduleOutboxRetry(next);
          stopped = true;
          break;
        }
        // خطأ خادم/تشفير غير شبكي: ما يحبسش الطابور كله — كمّل للي بعده
        // والعنصر ده هيتعاد تلقائيًا برضه.
        scheduleOutboxRetry(next);
        continue;
      }
      await removeOutbox(item.localId);
      // اتمسح الطابور (خروج) أثناء إرسال العنصر ده — الرسالة وصلت
      // الخادم خلاص، بس ما ننبّهش شاشات حساب خرج
      if (generationAtStart !== outboxGeneration) {
        stopped = true;
        break;
      }
      sentMessageIds.add((msg as Message).id);
      // سقف ذاكرة منع التكرار في الجلسة — الأقدم بيخرج
      if (sentMessageIds.size > 500) {
        const oldest = sentMessageIds.values().next().value;
        if (oldest) sentMessageIds.delete(oldest);
      }
      rateLimitNotified = false;
      listeners.forEach((fn) => fn(msg as Message, item.localId));
    }
    if (stopped) break;
    }
  } finally {
    flushing = false;
  }
}
