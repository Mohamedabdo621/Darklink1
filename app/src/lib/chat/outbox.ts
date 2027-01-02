// DARKLINK — قائمة انتظار الرسائل غير المرسلة (v1.6.0)
// لما النت يقطع، الرسالة بتتحفظ محليًا (AsyncStorage) فبتفضل حتى بعد
// إغلاق التطبيق، وبتتبعت تلقائيًا بنفس الترتيب لما النت يرجع —
// من غير تكرار (كل رسالة ليها معرّف محلي فريد). الوسائط بتترفع من
// الملف المحلي لما النت يرجع، فالرسالة مش بتضيع.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { supabase } from '../supabase';
import type { Message } from '../types';
import { newLocalMessageId } from './localId';
import { logError } from '../../services/errorLog';
import {
  clearChatSendError,
  getLastChatSendError,
  isRateLimitError,
  isSignalUpdateRequiredError,
  sendChatMediaFile,
  sendTextMessage,
} from '../../services/chat';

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
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 180_000, 600_000, 900_000];
/** حد المحاولات التلقائية المتتالية قبل الركن ٦ ساعات — إعادة
 *  للأبد كل ٥ ثواني/٥ دقائق كانت بتضرب الشبكة والبطارية. فتح
 *  التطبيق بعد الركن أو إعادة يدوية بيصفّر العداد. */
const MAX_AUTO_ATTEMPTS = 12;
const PARKED_RETRY_MS = 6 * 60 * 60 * 1000;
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
  /** أقرب وقت لمحاولة تلقائية جاية */
  nextRetryAt?: number | null;
  /** محاولات تلقائية متتالية (شبكة/تشفير) منذ آخر نجاح/يدوي */
  autoAttempts?: number;
}

const newLocalId = newLocalMessageId;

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

// مراية ذاكرة: فشل تخزين ما يضيّعش عناصر الجلسة، والمحاولة
// الجاية للحفظ بتعيد كتابة المراية كلها.
let memoryMirror: OutboxItem[] | null = null;

export async function loadOutbox(): Promise<OutboxItem[]> {
  if (memoryMirror) return pruneOutboxItems(memoryMirror);
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(OUTBOX_KEY);
  } catch (e) {
    void logError(e, 'outbox/load');
    return [];
  }
  if (!raw) {
    memoryMirror = [];
    return [];
  }
  try {
    const arr = JSON.parse(raw) as OutboxItem[];
    if (!Array.isArray(arr)) throw new Error('outbox_not_array');
    memoryMirror = pruneOutboxItems(arr);
    return memoryMirror;
  } catch (e) {
    // تالف: يتحجر بنسخة جانبية قبل أي كتابة فوق المفتاح الرئيسي،
    // فالمحتوى ما يتمسحش بصمت ويفضل قابل للاسترجاع/التشخيص.
    void logError(e, 'outbox/corrupt');
    try {
      await AsyncStorage.setItem(
        `${OUTBOX_KEY}:corrupt:${Date.now()}`,
        raw,
      );
    } catch (quarantineError) {
      void logError(quarantineError, 'outbox/quarantine');
    }
    memoryMirror = [];
    return [];
  }
}

async function saveOutbox(items: OutboxItem[]): Promise<void> {
  items = pruneOutboxItems(items);
  memoryMirror = items;
  try {
    await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch (e) {
    // مش ابتلاع صامت: بيتسجل، والمراية بتحفظ عناصر الجلسة
    // وبتتعاد كتابتها مع أول تعديل/تفريغ جاي.
    void logError(e, 'outbox/save');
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
export function scheduleOutboxRetry(attempts = 0, delayMs?: number): void {
  hookForegroundFlush();
  if (retryTimer) clearTimeout(retryTimer);
  const delay = delayMs ?? RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length - 1)];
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

// تقدم رفع وسائط معلّقة (صورة/فويس) — نسبة حقيقية على الفقاعة،
// النص فوري بلا نسبة. القيمة في الذاكرة بس، مش بتتخزن.
const progressByLocalId = new Map<string, number>();
type OutboxProgressListener = (localId: string, ratio: number | null) => void;
const progressListeners = new Set<OutboxProgressListener>();
export function onOutboxProgress(fn: OutboxProgressListener): () => void {
  progressListeners.add(fn);
  return () => { progressListeners.delete(fn); };
}
export function outboxProgressOf(localId: string): number | null {
  return progressByLocalId.get(localId) ?? null;
}
function emitOutboxProgress(localId: string, ratio: number | null): void {
  if (ratio === null) progressByLocalId.delete(localId);
  else progressByLocalId.set(localId, ratio);
  progressListeners.forEach((fn) => fn(localId, ratio));
}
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
        ? { ...i, attempts: 0, autoAttempts: 0, nextRetryAt: null, lastError: null, failedAt: null }
        : i,
    ),
    result: null,
  }));
  await flushOutbox();
}

/** عنصر تعثّر كذا مرة: بيتحل تلقائيًا في الخلفية بإعادة محاولة
 *  متباعدة — بلا تنبيه وبلا ما المستخدم يحس أو يتدخل. */
function notifyFailed(item: OutboxItem): void {
  failedListeners.forEach((fn) => fn(item));
}

function notifyRateLimited(item: OutboxItem): void {
  rateLimitedListeners.forEach((fn) => fn(item));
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
        null,
        item.localId,
      );
    case 'image':
    case 'video': {
      if (!item.localUri || item.type === 'video') return null;
      return sendChatMediaFile({
        conversationId: item.conversationId,
        senderId: item.senderId,
        kind: 'image',
        localUri: item.localUri,
        ext: item.ext ?? 'jpg',
        contentType: item.contentType ?? 'image/jpeg',
        replyToId: item.replyToId,
        clientId: item.localId,
        onProgress: (r) => emitOutboxProgress(item.localId, r),
      });
    }
    case 'voice': {
      if (!item.localUri) return null;
      return sendChatMediaFile({
        conversationId: item.conversationId,
        senderId: item.senderId,
        kind: 'voice',
        localUri: item.localUri,
        ext: 'm4a',
        contentType: 'audio/mp4',
        replyToId: item.replyToId,
        durationSec: item.durationSec ?? 0,
        waveform: item.waveform ?? null,
        clientId: item.localId,
        onProgress: (r) => emitOutboxProgress(item.localId, r),
      });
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
  if (item.attempts === 0 && !(item.autoAttempts ?? 0)) return null;
  try {
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('sender_id', item.senderId)
      .eq('client_id', item.localId)
      .maybeSingle();
    const hit = (data as Message | null) ?? null;
    return hit && !sentMessageIds.has(hit.id) ? hit : null;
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
  // إعادة حفظ المراية لو حفظ سابق فشل تخزينيًا
  if (memoryMirror) await saveOutbox(memoryMirror);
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
    const now = Date.now();
    const items = (await loadOutbox())
      .sort((a, b) => a.createdAt - b.createdAt)
      .filter(
        (i) =>
          !attempted.has(i.localId) &&
          !(i.nextRetryAt && i.nextRetryAt > now),
      );
    if (!items.length) break;
    let stopped = false;
    const blockedConversations = new Set<string>();
    for (const item of items) {
      if (blockedConversations.has(item.conversationId)) continue;
      // مسح خروج حصل أثناء التفريغ — وقّف: لا إرسال ولا تنبيه
      // لحساب خرج، والعناصر الممسوحة ما ترجعش
      if (generationAtStart !== outboxGeneration) {
        stopped = true;
        break;
      }
      attempted.add(item.localId);
      if (!sessionUserId || item.senderId !== sessionUserId) continue;
      // الفيديو اتشال نهائيًا من نسخة النشر: أي عنصر فيديو معلّق
      // من نسخة قديمة يتمسح بصمت بدل ما يفضل مركون للأبد.
      if (item.type === 'video') {
        await removeOutbox(item.localId);
        continue;
      }
      // تعثّر قبل كده كذا مرة: بيتحاول تاني تلقائيًا في الخلفية،
      // بلا تنبيه وبلا انتظار تدخل المستخدم
      let msg: Message | null = null;
      try {
        msg = (await findAlreadySent(item)) ?? (await sendOutboxItem(item));
      } catch {
        msg = null;
      }
      emitOutboxProgress(item.localId, null);
      if (!msg) {
        const err = getLastChatSendError();
        // حد السرعة: مش فشل شبكة — لا محاولة بتتحسب ولا القائمة بتتقدم،
        // والرسالة بتفضل في مكانها لحد ما المستخدم يعيد المحاولة.
        if (isRateLimitError(err)) {
          if (generationAtStart === outboxGeneration) notifyRateLimited(item);
          const delay = err?.includes('rate_limit_day') ? 60 * 60_000 : 65_000;
          await mutateOutbox((all) => ({
            items: all.map((i) =>
              i.localId === item.localId
                ? { ...i, lastError: err, nextRetryAt: Date.now() + delay }
                : i,
            ),
            result: null,
          }));
          scheduleOutboxRetry(2, delay);
          stopped = true;
          break;
        }
        // الطرف لازم يحدّث: حالة نهائية لحد ما يحدّث — تتركن
        // ٦ ساعات وتتنبّه الشاشة، بلا إعادة ضرب ولا نص عادي.
        if (isSignalUpdateRequiredError(err)) {
          const parked: OutboxItem = {
            ...item,
            attempts: MAX_ATTEMPTS,
            autoAttempts: MAX_AUTO_ATTEMPTS,
            lastError: err,
            failedAt: Date.now(),
            nextRetryAt: Date.now() + PARKED_RETRY_MS,
          };
          await mutateOutbox((all) => ({
            items: all.map((i) => (i.localId === item.localId ? parked : i)),
            result: null,
          }));
          if (generationAtStart === outboxGeneration) notifyFailed(parked);
          blockedConversations.add(item.conversationId);
          continue;
        }
        // فشل شبكة/أوفلاين: مش بيستهلك محاولة ومش بيتحول «فشل» —
        // الرسالة بتستنى النت وبتتبعت لوحدها أول ما يرجع.
        const networkish =
          !err || /network|fetch|timeout|timed out|connection|signal:/i.test(err);
        if (networkish) {
          const auto = (item.autoAttempts ?? 0) + 1;
          const exhausted = auto >= MAX_AUTO_ATTEMPTS;
          const delay = exhausted
            ? PARKED_RETRY_MS
            : RETRY_DELAYS_MS[Math.min(auto - 1, RETRY_DELAYS_MS.length - 1)];
          const parked: OutboxItem = {
            ...item,
            autoAttempts: exhausted ? 0 : auto,
            lastError: err,
            nextRetryAt: Date.now() + delay,
            failedAt: exhausted ? Date.now() : item.failedAt ?? null,
          };
          await mutateOutbox((all) => ({
            items: all.map((i) => (i.localId === item.localId ? parked : i)),
            result: null,
          }));
          if (exhausted && generationAtStart === outboxGeneration) {
            notifyFailed(parked);
          }
          blockedConversations.add(item.conversationId);
          if (!exhausted) scheduleOutboxRetry(auto - 1, delay);
          continue;
        }
        const next = item.attempts + 1;
        const failedItem: OutboxItem = {
          ...item,
          attempts: Math.min(next, MAX_ATTEMPTS),
          autoAttempts: 0,
          lastError: err,
          failedAt: next >= MAX_ATTEMPTS ? Date.now() : item.failedAt ?? null,
          nextRetryAt:
            Date.now() +
            (next >= MAX_ATTEMPTS
              ? PARKED_RETRY_MS
              : RETRY_DELAYS_MS[Math.min(next - 1, RETRY_DELAYS_MS.length - 1)]),
        };
        await mutateOutbox((all) => ({
          items: all.map((i) => (i.localId === item.localId ? failedItem : i)),
          result: null,
        }));
        if (next >= MAX_ATTEMPTS) {
          if (generationAtStart === outboxGeneration) notifyFailed(failedItem);
          continue;
        }
        scheduleOutboxRetry(
          next - 1,
          RETRY_DELAYS_MS[Math.min(next - 1, RETRY_DELAYS_MS.length - 1)],
        );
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
          listeners.forEach((fn) => fn(msg as Message, item.localId));
    }
    if (stopped) break;
    }
  } finally {
    flushing = false;
  }
}
