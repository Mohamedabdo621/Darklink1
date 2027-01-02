// DARKLINK — حماية رسائلك: حفظ واسترجاع بكود الاسترداد.
// النسخة الاحتياطية بتتشفر على الجهاز قبل ما تطلع، والسيرفر
// بيخزن ملح ونص مقفول بس. الاسترجاع بيرجع تاريخ الرسائل المفكوكة
// على الجهاز الجديد وبيسجل هويته من جديد — حالة بروتوكول سيجنال
// نفسها (المفاتيح والجلسات) المكتبة ما بتسمحش بتصديرها، فالرسائل
// اللي وصلت ولسه ما اتفكتش على الجهاز القديم مش في النسخة.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../supabase';
import {
  exportDecryptedStore,
  importDecryptedStore,
  initSignal,
  onSignalDecrypted,
  type DecryptedText,
} from './signal';
import {
  decryptRecovery,
  deriveRecoveryKey,
  encryptRecoveryWithKey,
  generateRecoveryCode,
  isValidRecoveryCode,
  newRecoverySalt,
} from './signalRecoveryCrypto';

interface RecoveryPayload {
  v: 1;
  exportedAt: number;
  messages: DecryptedText[];
}

export interface RecoveryStatus {
  hasBackup: boolean;
  updatedAt: string | null;
}

export async function recoveryStatus(
  accountId: string,
): Promise<RecoveryStatus> {
  const { data } = await supabase
    .from('signal_recovery')
    .select('updated_at')
    .eq('user_id', accountId)
    .maybeSingle();
  return { hasBackup: !!data, updatedAt: data?.updated_at ?? null };
}

/** حفظ نسخة احتياطية جديدة بكود جديد — الكود بيظهر مرة واحدة
 *  للمستخدم يحفظه، وعمره ما بيتبعت للسيرفر. */
// دوسة واحدة = كود واحد: طلبات الحفظ المتزامنة بترجع نفس الوعد
// ونفس الكود، وكل كتابات النسخة (يدوي + تحديث تلقائي) بتتسلسل
// على سلسلة واحدة فمفيش سباق كتابة يمسح كود لسه ظاهر للمستخدم.
let saveInFlight: Promise<{ code: string; count: number } | null> | null = null;
let saveInFlightAccount: string | null = null;
let writeChain: Promise<unknown> = Promise.resolve();
function serializeRecoveryWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => {});
  return run;
}

export type RecoveryProgress = (pct: number) => void;

export function saveRecoveryBackup(
  accountId: string,
  onProgress?: RecoveryProgress,
): Promise<{ code: string; count: number } | null> {
  if (saveInFlight && saveInFlightAccount === accountId) return saveInFlight;
  saveInFlightAccount = accountId;
  saveInFlight = serializeRecoveryWrite(() =>
    saveRecoveryBackupOnce(accountId, onProgress),
  ).finally(() => {
    saveInFlight = null;
    saveInFlightAccount = null;
  });
  return saveInFlight;
}

async function saveRecoveryBackupOnce(
  accountId: string,
  onProgress?: RecoveryProgress,
): Promise<{ code: string; count: number } | null> {
  // نسبة مرحلية صادقة: كل رقم بعد إنجاز مرحلته فعلًا،
  // و100 بس لما النسخة تترفع والمفتاح يتحفظ.
  onProgress?.(5);
  const messages = await exportDecryptedStore(accountId);
  onProgress?.(25);
  const code = generateRecoveryCode();
  const payload: RecoveryPayload = {
    v: 1,
    exportedAt: Date.now(),
    messages,
  };
  const salt = newRecoverySalt();
  const key = await deriveRecoveryKey(code, salt);
  onProgress?.(55);
  const blob = encryptRecoveryWithKey(key, salt, JSON.stringify(payload));
  onProgress?.(75);
  const { error } = await supabase.from('signal_recovery').upsert({
    user_id: accountId,
    salt: blob.salt,
    ciphertext: blob.ciphertext,
    updated_at: new Date().toISOString(),
  });
  if (error) return null;
  onProgress?.(90);
  // المفتاح المشتق في SecureStore عشان النسخة تتحدث لوحدها مع
  // الرسائل الجديدة؛ الكود نفسه ما بيتخزنش أبدًا.
  await storeRecoveryKey(accountId, salt, key);
  onProgress?.(100);
  return { code, count: messages.length };
}

/** استرجاع على جهاز جديد: تنزيل النسخة، فكها بالكود، استيراد
 *  التاريخ، وتسجيل هوية الجهاز ده من جديد عشان الرسائل الجاية
 *  توصله. كود غلط أو مفيش نسخة بيرجع null بلا أي تغيير. */
export async function restoreRecoveryBackup(
  accountId: string,
  code: string,
  onProgress?: RecoveryProgress,
): Promise<{ count: number } | null> {
  if (!isValidRecoveryCode(code)) return null;
  onProgress?.(5);
  const { data } = await supabase
    .from('signal_recovery')
    .select('salt,ciphertext')
    .eq('user_id', accountId)
    .maybeSingle();
  if (!data) return null;
  onProgress?.(30);
  let payload: RecoveryPayload;
  try {
    const text = await decryptRecovery(code, {
      salt: data.salt,
      ciphertext: data.ciphertext,
    });
    payload = JSON.parse(text) as RecoveryPayload;
  } catch {
    return null;
  }
  if (payload?.v !== 1 || !Array.isArray(payload.messages)) return null;
  onProgress?.(60);
  const count = await importDecryptedStore(accountId, payload.messages);
  onProgress?.(80);
  // تفعيل التحديث التلقائي على الجهاز الجديد بنفس الكود والملح
  try {
    const key = await deriveRecoveryKey(code, data.salt);
    await storeRecoveryKey(accountId, data.salt, key);
  } catch {
    // التحديث التلقائي تحسين، الاسترجاع نفسه نجح خلاص
  }
  onProgress?.(90);
  // تسجيل هوية الجهاز الجديد ونشر مفاتيحه للرسائل الجاية
  await initSignal(accountId);
  onProgress?.(100);
  return { count };
}

// ---------- تحديث تلقائي للنسخة الاحتياطية ----------
const recoveryKeyName = (accountId: string) =>
  `darklink-signal-recovery-${accountId}`;

async function storeRecoveryKey(
  accountId: string,
  salt: string,
  key: string,
): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(
      recoveryKeyName(accountId),
      JSON.stringify({ salt, key }),
    );
  } catch {
    // بلا مفتاح محفوظ مفيش تحديث تلقائي، والنسخة اليدوية شغالة
  }
}

/** مسح مفتاح التحديث التلقائي عند الخروج. */
export async function clearRecoveryAutoRefresh(
  accountId: string | null,
): Promise<void> {
  stopRecoveryAutoRefresh();
  if (!accountId || Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(recoveryKeyName(accountId)).catch(
    () => {},
  );
}

let autoRefreshOff: (() => void) | null = null;
let autoRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let autoRefreshAccount: string | null = null;
let refreshing = false;

export function stopRecoveryAutoRefresh(): void {
  autoRefreshOff?.();
  autoRefreshOff = null;
  autoRefreshAccount = null;
  if (autoRefreshTimer) clearTimeout(autoRefreshTimer);
  autoRefreshTimer = null;
}

/** كل رسالة مفكوكة جديدة بتجدول تحديث النسخة بعد دقيقة هدوء،
 *  لو الاسترداد مفعّل (فيه مفتاح محفوظ). فشل التحديث صامت
 *  وبيتعاد مع الرسالة الجاية. */
export function startRecoveryAutoRefresh(accountId: string): () => void {
  if (autoRefreshAccount === accountId && autoRefreshOff) {
    return stopRecoveryAutoRefresh;
  }
  stopRecoveryAutoRefresh();
  autoRefreshAccount = accountId;
  autoRefreshOff = onSignalDecrypted(() => {
    if (autoRefreshTimer) clearTimeout(autoRefreshTimer);
    autoRefreshTimer = setTimeout(() => {
      void refreshRecoveryBackup(accountId);
    }, 60_000);
  });
  return stopRecoveryAutoRefresh;
}

async function refreshRecoveryBackup(accountId: string): Promise<void> {
  if (refreshing || Platform.OS === 'web') return;
  refreshing = true;
  // يتسلسل مع الحفظ اليدوي: ما يكتبش فوق كود جديد لسه بيتولد
  await serializeRecoveryWrite(() => refreshRecoveryBackupOnce(accountId));
}

async function refreshRecoveryBackupOnce(accountId: string): Promise<void> {
  try {
    const raw = await SecureStore.getItemAsync(recoveryKeyName(accountId));
    if (!raw) return;
    const { salt, key } = JSON.parse(raw) as { salt: string; key: string };
    const messages = await exportDecryptedStore(accountId);
    const payload: RecoveryPayload = {
      v: 1,
      exportedAt: Date.now(),
      messages,
    };
    const blob = encryptRecoveryWithKey(key, salt, JSON.stringify(payload));
    await supabase.from('signal_recovery').upsert({
      user_id: accountId,
      salt: blob.salt,
      ciphertext: blob.ciphertext,
      updated_at: new Date().toISOString(),
    });
  } catch {
    // صامت: المحاولة الجاية مع رسالة جديدة
  } finally {
    refreshing = false;
  }
}
