// DARKLINK — قائمة انتظار الرسائل غير المرسلة (v1.6.0)
// لما النت يقطع، الرسالة بتتحفظ محليًا فبتفضل حتى بعد إغلاق
// التطبيق، وبتتبعت تلقائيًا بنفس الترتيب لما النت يرجع — من غير
// تكرار (كل رسالة ليها معرّف محلي فريد). الوسائط بتترفع من الملف
// المحلي لما النت يرجع، فالرسالة مش بتضيع.
//
// أمان التخزين (تدقيق ما قبل الإنتاج): قبل كده القائمة كانت نصًا
// عاديًا في AsyncStorage بمفتاح واحد لكل الحسابات وبتفضل بعد تسجيل
// الخروج — حساب تاني على نفس الجهاز كان يقدر يفلش رسايل الحساب
// الأول أو يقراها من التخزين. دلوقتي:
// - مفتاح تخزين منفصل لكل حساب، والقراءة/التفريغ للحساب الحالي بس.
// - المحتوى مشفّر (XSalsa20-Poly1305) بمفتاح عشوائي في SecureStore
//   لكل حساب؛ AsyncStorage شايل نص مشفّر بس.
// - تسجيل الخروج بيمسح قائمة الحساب ومفتاحها (clearOutboxForUser).
// - النسخة القديمة النصية (v1) بتترحّل مرة واحدة للحساب الحالي ثم
//   بتتمسح نهائيًا — عناصر حسابات تانية فيها بتتمسح معاها (ما كانش
//   المفروض تعيش بعد خروج صاحبها أصلًا).
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';
import { AppState } from 'react-native';
import { appAlert } from './dialog';
import { supabase } from './supabase';
import { uniqueToken } from './uniqueId';
import { logError } from '../services/errorLog';
import i18n from '../i18n';
import type { Message } from './types';
import {
  clearChatSendError,
  deleteChatFile,
  getLastChatSendError,
  isRateLimitError,
  MAX_VOICE_DURATION_SEC,
  rateLimitMessage,
  sendMediaMessage,
  sendTextMessage,
  sendVoiceMessage,
  uploadChatFile,
} from '../services/chat';

/** النسخة القديمة النصية — للترحيل والمسح بس، مفيش كتابة جديدة عليها */
const LEGACY_OUTBOX_KEY = 'darklink:outbox:v1';
const outboxKeyFor = (userId: string) => `darklink:outbox:v2:${userId}`;
// مفاتيح SecureStore: حروف/أرقام ونقط وشرطات بس (من غير نقطتين)
const secureKeyFor = (userId: string) => `darklink.outbox.key.${userId}`;
const MAX_ATTEMPTS = 3;
/** سقف القائمة: طابور أكبر من كده يعني عطل مزمن — الأقدم المستنفد يتشال */
const MAX_ITEMS = 200;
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
  /** مرة واحدة — وجوده في عنصر قديم يعني يتبعت مرة واحدة فعلًا،
   *  وعنصر جديد بيه بيترفض من الطابور أصلًا (enqueueOutbox) */
  viewOnce?: boolean;
  createdAt: number;
  attempts: number;
  /** آخر سبب فشل (للعرض المفهوم عند الفشل النهائي) */
  lastError?: string | null;
}

function newLocalId(): string {
  return `local-${uniqueToken()}`;
}

async function currentUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch (e) {
    void logError(e, 'outbox/session');
    return null;
  }
}

// مفتاح التشفير لكل حساب — في SecureStore، وكاش ذاكرة لعمر الجلسة
const keyCache = new Map<string, Uint8Array>();

async function keyFor(userId: string): Promise<Uint8Array> {
  const cached = keyCache.get(userId);
  if (cached) return cached;
  const existing = await SecureStore.getItemAsync(secureKeyFor(userId));
  if (existing) {
    const key = decodeBase64(existing);
    keyCache.set(userId, key);
    return key;
  }
  const key = Crypto.getRandomBytes(32);
  await SecureStore.setItemAsync(secureKeyFor(userId), encodeBase64(key));
  keyCache.set(userId, key);
  return key;
}

async function encryptItems(userId: string, items: OutboxItem[]): Promise<string> {
  const key = await keyFor(userId);
  const nonce = Crypto.getRandomBytes(24);
  const cipher = nacl.secretbox(decodeUTF8(JSON.stringify(items)), nonce, key);
  return JSON.stringify({ v: 2, n: encodeBase64(nonce), c: encodeBase64(cipher) });
}

async function decryptItems(userId: string, raw: string): Promise<OutboxItem[]> {
  const parsed = JSON.parse(raw) as { v?: number; n?: string; c?: string };
  if (parsed.v !== 2 || !parsed.n || !parsed.c) return [];
  const key = await keyFor(userId);
  const plain = nacl.secretbox.open(decodeBase64(parsed.c), decodeBase64(parsed.n), key);
  if (!plain) throw new Error('outbox decrypt failed');
  const arr = JSON.parse(encodeUTF8(plain)) as OutboxItem[];
  return Array.isArray(arr) ? arr.filter((i) => i.senderId === userId) : [];
}

// قفل تسلسلي لعمليات القراءة-التعديل-الكتابة: إرسال متزامن مع
// تفريغ كان ممكن يمسح عناصر لسه داخلة (آخر كاتب بيكسب).
let storageChain: Promise<unknown> = Promise.resolve();
function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = storageChain.then(fn, fn);
  storageChain = run.catch(() => {});
  return run;
}

/** ترحيل النسخة النصية القديمة مرة واحدة: عناصر الحساب الحالي بس
 *  بتتنقل مشفّرة، والمفتاح القديم بيتمسح في كل الحالات. */
async function migrateLegacy(userId: string): Promise<OutboxItem[]> {
  const raw = await AsyncStorage.getItem(LEGACY_OUTBOX_KEY);
  if (!raw) return [];
  await AsyncStorage.removeItem(LEGACY_OUTBOX_KEY);
  try {
    const arr = JSON.parse(raw) as OutboxItem[];
    return Array.isArray(arr) ? arr.filter((i) => i.senderId === userId) : [];
  } catch (e) {
    void logError(e, 'outbox/legacy-parse');
    return [];
  }
}

async function loadForUser(userId: string): Promise<OutboxItem[]> {
  const raw = await AsyncStorage.getItem(outboxKeyFor(userId));
  if (raw) {
    try {
      return await decryptItems(userId, raw);
    } catch (e) {
      // مفتاح ضاع/بيانات تالفة: ما نمسحش النص المشفّر (يمكن يتصلّح)
      // بس ما نرجّعش حاجة — وسجّل عشان العطل يبقى مرئي.
      void logError(e, 'outbox/decrypt');
      return [];
    }
  }
  const legacy = await migrateLegacy(userId);
  if (legacy.length > 0) await saveForUser(userId, legacy);
  return legacy;
}

async function saveForUser(userId: string, items: OutboxItem[]): Promise<void> {
  try {
    if (items.length === 0) {
      await AsyncStorage.removeItem(outboxKeyFor(userId));
      return;
    }
    await AsyncStorage.setItem(outboxKeyFor(userId), await encryptItems(userId, items));
  } catch (e) {
    // التخزين/التشفير فشل — الرسالة هتضيع لو اتقفل التطبيق، ولازم يبان
    void logError(e, 'outbox/save');
  }
}

/** تعديل ذرّي على قائمة حساب: قراءة طازجة جوه القفل ثم كتابة. */
async function mutateForUser(
  userId: string,
  fn: (items: OutboxItem[]) => OutboxItem[],
): Promise<OutboxItem[]> {
  return withStorageLock(async () => {
    const next = fn(await loadForUser(userId));
    await saveForUser(userId, next);
    return next;
  });
}

/** قائمة الحساب الحالي بس — من غير جلسة مفيش قراءة أصلًا. */
export async function loadOutbox(): Promise<OutboxItem[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  return withStorageLock(() => loadForUser(userId));
}

/** مسح قائمة حساب ومفتاح تشفيرها — عند تسجيل الخروج. الرسايل
 *  المعلّقة بتضيع قصدًا: ما تعيشش على جهاز بعد خروج صاحبها. */
export async function clearOutboxForUser(userId: string): Promise<void> {
  keyCache.delete(userId);
  await withStorageLock(async () => {
    await AsyncStorage.multiRemove([outboxKeyFor(userId), LEGACY_OUTBOX_KEY]).catch(
      (e) => void logError(e, 'outbox/clear'),
    );
    await SecureStore.deleteItemAsync(secureKeyFor(userId)).catch((e) =>
      void logError(e, 'outbox/clear-key'),
    );
  });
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
  // مرة واحدة عمرها ما تدخل الطابور: التخزين المحلي + الإرسال
  // المتأخر كان بيحوّلها رسالة عادية. الرفض صريح والمتصل يعرض
  // السبب ويخلي المستخدم يعيد المحاولة وهو متصل.
  if (item.viewOnce) throw new Error('view_once_not_queued');
  if (
    item.type === 'voice' &&
    item.durationSec != null &&
    item.durationSec > MAX_VOICE_DURATION_SEC
  ) {
    throw new Error('voice_too_long');
  }
  const full: OutboxItem = {
    ...item,
    localId: newLocalId(),
    createdAt: Date.now(),
    attempts: 0,
  };
  await mutateForUser(item.senderId, (items) => {
    const next = [...items, full];
    if (next.length <= MAX_ITEMS) return next;
    // فوق السقف: شيل الأقدم المستنفد الأول، وبعده الأقدم عمومًا
    const exhausted = next.findIndex((i) => i.attempts >= MAX_ATTEMPTS);
    next.splice(exhausted >= 0 ? exhausted : 0, 1);
    void logError(new Error('outbox cap trimmed'), 'outbox/cap');
    return next;
  });
  // إعادة محاولة تلقائية بعد ٥ ثوانٍ حتى لو مفيش فتح شات/تغيّر شبكة
  scheduleOutboxRetry(0);
  return full;
}

export async function removeOutbox(localId: string): Promise<void> {
  const userId = await currentUserId();
  if (!userId) return;
  await mutateForUser(userId, (items) => items.filter((i) => i.localId !== localId));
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
  const userId = await currentUserId();
  if (!userId) return;
  await mutateForUser(userId, (items) =>
    items.map((i) =>
      i.localId === localId ? { ...i, attempts: 0, lastError: null } : i,
    ),
  );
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
        null,
        // عنصر قديم معلّم مرة واحدة يتبعت مرة واحدة، مش عادي
        !!item.viewOnce,
      );
      // الرفع نجح بس الإدخال فشل — امسح الملف من التخزين (يتيم)،
      // والملف المحلي بيفضل في القائمة عشان إعادة المحاولة ترفعه تاني.
      if (!msg) await deleteChatFile(item.bucket, path);
      return msg;
    }
    case 'voice': {
      if (!item.localUri) return null;
      if ((item.durationSec ?? 0) > MAX_VOICE_DURATION_SEC) return null;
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
        !!item.viewOnce,
      );
      if (!msg) await deleteChatFile('voice-notes', path);
      return msg;
    }
  }
}

let flushing = false;

/** يبعت كل عناصر القائمة بنفس الترتيب. عند أول فشل (شبكة) يوقف (عشان
 *  الترتيب يفضل). العنصر اللي يستنفد 3 محاولات بيفضل في القائمة
 *  (مش حذف صامت) والمستخدم بيتنبّه مع عرض إعادة المحاولة — والعناصر
 *  اللي بعده بتكمل عشان القائمة متقفش للأبد. حد السرعة (20/دقيقة أو
 *  300/يوم) مش بيستهلك محاولة: الإرسال بيوقف والتنبيه بيطلع مرة. */
export async function flushOutbox(): Promise<void> {
  hookForegroundFlush();
  if (flushing) return;
  flushing = true;
  try {
    // التفريغ مربوط بالحساب الحالي بس: عناصر حساب تاني ما بتتقراش
    // أصلًا، ولو الحساب اتبدّل في النص التفريغ بيقف قبل العنصر الجاي.
    const userId = await currentUserId();
    if (!userId) return;
    const items = (await loadOutbox())
      .filter((i) => i.senderId === userId)
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const item of items) {
      if ((await currentUserId()) !== userId) break;
      // مركون بعد استنفاد المحاولات — اتنبّه عنه قبل كده، مستني المستخدم
      if (item.attempts >= MAX_ATTEMPTS) continue;
      let msg: Message | null = null;
      try {
        msg = await sendOutboxItem(item);
      } catch (e) {
        // النوع بس في السجل — جسم الرسالة عمره ما يطلع في لوج
        void logError(e, `outbox/send-${item.type}`);
        msg = null;
      }
      if (!msg) {
        const err = getLastChatSendError();
        // حد السرعة: مش فشل شبكة — لا محاولة بتتحسب ولا القائمة بتتقدم،
        // والرسالة بتفضل في مكانها لحد ما المستخدم يعيد المحاولة.
        if (isRateLimitError(err)) {
          notifyRateLimited(item);
          break;
        }
        const next = item.attempts + 1;
        const failedItem: OutboxItem = {
          ...item,
          attempts: Math.min(next, MAX_ATTEMPTS),
          lastError: err,
        };
        await mutateForUser(userId, (all) =>
          all.map((i) => (i.localId === item.localId ? failedItem : i)),
        );
        if (next >= MAX_ATTEMPTS) {
          notifyFailed(failedItem);
          continue;
        }
        // فشل شبكي (أو رفع بلا خطأ خادم): وقّف حفاظًا على الترتيب
        // وجدول إعادة تلقائية بتراجع ١٥ ثم ٦٠ ثانية.
        const networkish =
          !err ||
          err === 'e2ee:fetch_failed' ||
          /network|fetch|timeout|timed out|connection/i.test(err);
        if (networkish) {
          scheduleOutboxRetry(next);
          break;
        }
        // خطأ خادم/تشفير غير شبكي: ما يحبسش الطابور كله — كمّل للي بعده
        // والعنصر ده هيتعاد تلقائيًا برضه.
        scheduleOutboxRetry(next);
        continue;
      }
      await removeOutbox(item.localId);
      rateLimitNotified = false;
      listeners.forEach((fn) => fn(msg as Message, item.localId));
    }
  } finally {
    flushing = false;
  }
}
