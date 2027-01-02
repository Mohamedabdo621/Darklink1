// DARKLINK — بروتوكول سيجنال (تشفير طرف لطرف لرسائل النص).
// السيرفر بيخزن مفاتيح عامة وظروف مقفولة بس (signal_identities /
// signal_prekeys / signal_envelopes) وعمره ما يشوف محتوى الرسايل.
// المحتوى المفكوك بيتحفظ على الجهاز بس، معزول لكل حساب.
import 'react-native-get-random-values';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import { createSignalProtocolClient } from '@open-e2ee/signal-protocol-sdk';
import { expoStore } from '@open-e2ee/signal-protocol-sdk/local/store/expo';
import { generateCompositeSafetyNumber } from '@open-e2ee/signal-protocol-sdk/safety';
import { supabase } from '../supabase';
import { gcm } from '@noble/ciphers/aes.js';
import { base64ToBytes, bytesToBase64, randomBytes } from './cryptoUtils';


export interface DecryptedText {
  clientId: string;
  conversationId: string;
  body: string;
  replyToId: string | null;
  senderId: string;
  at: number;
  /** وسائط مشفرة: المفتاح والبيانات جوه ظرف سيجنال بس، والملف
   *  على التخزين بايتات مقفولة (AES-GCM بمفتاح عشوائي لكل ملف) */
  kind?: 'text' | 'image' | 'voice' | 'post';
  sharedPostId?: string | null;
  storyId?: string | null;
  mediaPath?: string;
  bucket?: 'chat-media' | 'voice-notes';
  mediaKey?: string;
  mediaNonce?: string;
  ext?: string;
  contentType?: string;
  durationSec?: number;
  waveform?: number[] | null;
  viewOnce?: boolean;
  caption?: string | null;
}

type Listener = (msg: DecryptedText) => void;
const listeners = new Set<Listener>();

export function onSignalDecrypted(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const storeKey = (accountId: string) =>
  `darklink:signal:decrypted:${accountId}`;
/** سقف التاريخ المفكوك المحلي: ٥٠٠٠ رسالة. كل حفظ بيعيد كتابة
 *  الخريطة المشفرة كلها، فالسقف موازنة بين تاريخ طويل وكلفة
 *  الكتابة على الجهاز؛ الأقدم بيخرج الأول عند التجاوز. */
const MAX_LOCAL = 5000;
const ENC_PREFIX = 'enc1:';
interface LocalCacheEntry {
  map: Record<string, DecryptedText>;
  /** المخزن المشفر ما اتفكش (مفتاح ضايع/تلف): ما نكتبش فوقه */
  broken?: boolean;
}
// كاش لكل حساب على حدة: تبديل الحساب أثناء قراءة/كتابة ما يبدّلش
// مرجع حساب تحت عملية حساب تاني. العمليات نفسها متسلسلة تحت.
const localCaches = new Map<string, LocalCacheEntry>();
let localStoreChain: Promise<unknown> = Promise.resolve();
function serializeLocalStore<T>(fn: () => Promise<T>): Promise<T> {
  const run = localStoreChain.then(fn, fn);
  localStoreChain = run.catch(() => {});
  return run;
}

// مفتاح تشفير المخزن المحلي لكل حساب، في SecureStore (كيشين
// الجهاز). على الويب مفيش SecureStore، فالمفتاح في AsyncStorage
// منفصل عن المحتوى — أضعف، وده حد منصة الويب المعلن.
const storeKeyCache = new Map<string, Promise<Uint8Array>>();
function getStoreKey(accountId: string): Promise<Uint8Array> {
  let pending = storeKeyCache.get(accountId);
  if (!pending) {
    pending = (async () => {
      const name = `darklink-signal-store-${accountId}`;
      try {
        if (Platform.OS !== 'web') {
          const existing = await SecureStore.getItemAsync(name);
          if (existing) return fromBase64(existing);
          const key = randomBytes(32);
          await SecureStore.setItemAsync(name, toBase64(key));
          return key;
        }
        throw new Error('web');
      } catch {
        const fallbackKey = `darklink:signal:storekey:${accountId}`;
        const existing = await AsyncStorage.getItem(fallbackKey);
        if (existing) return fromBase64(existing);
        const key = randomBytes(32);
        await AsyncStorage.setItem(fallbackKey, toBase64(key));
        return key;
      }
    })();
    storeKeyCache.set(accountId, pending);
    // فشل جلب/إنشاء المفتاح ما يتحبسش للأبد في الكاش
    pending.catch(() => {
      if (storeKeyCache.get(accountId) === pending) {
        storeKeyCache.delete(accountId);
      }
    });
  }
  return pending;
}

async function persistLocal(
  accountId: string,
  map: Record<string, DecryptedText>,
): Promise<void> {
  if (localCaches.get(accountId)?.broken) {
    throw new Error('signal_store_unreadable');
  }
  const key = await getStoreKey(accountId);
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce).encrypt(
    new TextEncoder().encode(JSON.stringify(map)),
  );
  const packed = new Uint8Array(nonce.length + ct.length);
  packed.set(nonce);
  packed.set(ct, nonce.length);
  await AsyncStorage.setItem(storeKey(accountId), ENC_PREFIX + toBase64(packed));
}

async function loadLocal(
  accountId: string,
): Promise<Record<string, DecryptedText>> {
  const cached = localCaches.get(accountId);
  if (cached) return cached.map;
  let map: Record<string, DecryptedText> = {};
  let broken = false;
  try {
    const raw = await AsyncStorage.getItem(storeKey(accountId));
    if (raw?.startsWith(ENC_PREFIX)) {
      const packed = fromBase64(raw.slice(ENC_PREFIX.length));
      const key = await getStoreKey(accountId);
      const pt = gcm(key, packed.subarray(0, 12)).decrypt(packed.subarray(12));
      map = JSON.parse(new TextDecoder().decode(pt)) as Record<
        string,
        DecryptedText
      >;
    } else if (raw) {
      // مخزن قديم بنص عادي: يقرأ مرة، ويتكتب مشفرًا فورًا
      // فالنص العادي يتمسح من الجهاز (هجرة صامتة).
      map = JSON.parse(raw) as Record<string, DecryptedText>;
      localCaches.set(accountId, { map });
      try {
        await persistLocal(accountId, map);
      } catch {
        // الهجرة تتعاد مع أول حفظ جاي
      }
      return map;
    }
  } catch {
    // مخزن ما اتفكش: يتحجر زي ما هو بمفتاح جانبي بدل ما يتكتب
    // فوقه أو يعلّق حفظ الرسائل الجديدة، ونبدأ خريطة جديدة.
    try {
      const raw = await AsyncStorage.getItem(storeKey(accountId));
      if (raw) {
        await AsyncStorage.setItem(
          `${storeKey(accountId)}:quarantine:${Date.now()}`,
          raw,
        );
        await AsyncStorage.removeItem(storeKey(accountId));
      }
    } catch {
      broken = true;
    }
    map = {};
  }
  localCaches.set(accountId, { map, broken });
  return map;
}

function saveLocal(accountId: string, msg: DecryptedText): Promise<void> {
  return serializeLocalStore(() => saveLocalNow(accountId, msg));
}

async function saveLocalNow(accountId: string, msg: DecryptedText): Promise<void> {
  const map = await loadLocal(accountId);
  map[msg.clientId] = msg;
  const keys = Object.keys(map);
  if (keys.length > MAX_LOCAL) {
    keys
      .sort((a, b) => map[a].at - map[b].at)
      .slice(0, keys.length - MAX_LOCAL)
      .forEach((k) => delete map[k]);
  }
  // فشل الحفظ بيرمي: الظرف ما يتمسحش من السيرفر قبل ما المحتوى
  // يتأكد حفظه محليًا، وإعادة المحاولة بتجيبه تاني.
  await persistLocal(accountId, map);
}

/** نصوص مفكوكة محليًا لمجموعة client_id (لملء body عند الجلب). */
export async function getDecryptedTexts(
  accountId: string,
  clientIds: string[],
): Promise<Map<string, DecryptedText>> {
  return serializeLocalStore(async () => {
    const map = await loadLocal(accountId);
    const out = new Map<string, DecryptedText>();
    for (const id of clientIds) if (map[id]) out.set(id, map[id]);
    return out;
  });
}

// ---------- ترميز الظروف ----------
function toBase64(data: string | Uint8Array): string {
  return typeof data === 'string' ? data : bytesToBase64(data);
}
const fromBase64 = base64ToBytes;

// ---------- حماية هوية الجهاز الأساسي ----------
// كل تثبيت بيستخدم device 1. من غير الحارس ده موبايل تاني/إعادة
// تثبيت بيكتب فوق هوية الجهاز الأول ويسابق ظروفه. الاستبدال
// المشروع الوحيد هو استرجاع صريح بكود الاسترداد (importDecryptedStore
// بيمنح إذن مرة واحدة)، أو جهاز قديم قاعدة هويته موجودة فعلًا.
const replacementAllowed = new Set<string>();
const provisionedMarker = (accountId: string) =>
  `darklink-signal-provisioned-${accountId}`;

function signalDbExists(accountId: string): boolean {
  if (Platform.OS === 'web') return false;
  try {
    return new File(
      Paths.document,
      'SQLite',
      `darklink-signal-${accountId}.db`,
    ).exists;
  } catch {
    return false;
  }
}

async function hasProvisionedMarker(accountId: string): Promise<boolean> {
  try {
    if (Platform.OS !== 'web') {
      return !!(await SecureStore.getItemAsync(provisionedMarker(accountId)));
    }
  } catch {
    // نكمل لفحص AsyncStorage
  }
  try {
    return !!(await AsyncStorage.getItem(provisionedMarker(accountId)));
  } catch {
    return false;
  }
}

async function setProvisionedMarker(accountId: string): Promise<void> {
  try {
    if (Platform.OS !== 'web') {
      await SecureStore.setItemAsync(provisionedMarker(accountId), '1');
      return;
    }
    throw new Error('web');
  } catch {
    await AsyncStorage.setItem(provisionedMarker(accountId), '1').catch(
      () => {},
    );
  }
}

async function clearProvisionedMarker(accountId: string): Promise<void> {
  await AsyncStorage.removeItem(provisionedMarker(accountId)).catch(() => {});
  if (Platform.OS !== 'web') {
    await SecureStore.deleteItemAsync(provisionedMarker(accountId)).catch(
      () => {},
    );
  }
}

const signedOutMarker = (accountId: string) =>
  `darklink-signal-signed-out-${accountId}`;

async function setSignedOutMarker(accountId: string): Promise<void> {
  try {
    if (Platform.OS !== 'web') {
      await SecureStore.setItemAsync(signedOutMarker(accountId), '1');
      return;
    }
    throw new Error('web');
  } catch {
    await AsyncStorage.setItem(signedOutMarker(accountId), '1').catch(() => {});
  }
}

async function hasSignedOutMarker(accountId: string): Promise<boolean> {
  try {
    if (Platform.OS !== 'web') {
      return !!(await SecureStore.getItemAsync(signedOutMarker(accountId)));
    }
  } catch {
    // نكمل
  }
  try {
    return !!(await AsyncStorage.getItem(signedOutMarker(accountId)));
  } catch {
    return false;
  }
}

async function clearSignedOutMarker(accountId: string): Promise<void> {
  await AsyncStorage.removeItem(signedOutMarker(accountId)).catch(() => {});
  if (Platform.OS !== 'web') {
    await SecureStore.deleteItemAsync(signedOutMarker(accountId)).catch(
      () => {},
    );
  }
}

/** قبل إنشاء/مزامنة عميل: لو السيرفر عنده هوية والجهاز ده مالوش
 *  قاعدة هوية ولا علامة تجهيز ولا إذن استرجاع، ده جهاز تاني —
 *  نوقف بدل الكتابة فوق هوية الجهاز الأول. */
async function assertDeviceMayProvision(accountId: string): Promise<void> {
  if (replacementAllowed.has(accountId)) return;
  // خروج صريح سابق من الجهاز ده نفسه: إعادة الدخول مسموحة بهوية
  // جديدة، عكس موبايل تاني ما عندوش العلامة دي.
  if (await hasSignedOutMarker(accountId)) {
    replacementAllowed.add(accountId);
    return;
  }
  if (signalDbExists(accountId)) return;
  const { data, error } = await supabase
    .from('signal_identities')
    .select('user_id')
    .eq('user_id', accountId)
    .eq('device_id', 1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  // علامة بلا قاعدة = القاعدة اتمسحت/تثبيت جديد نقل العلامة بس؛
  // برضه ما نكتبش فوق هوية قائمة من غير استرجاع صريح.
  void (await hasProvisionedMarker(accountId));
  throw new Error('signal_identity_conflict');
}

// ---------- التقاط ظروف الإرسال للإرسال الذرّي ----------
// الظرف ما بيتحطش في signal_envelopes لوحده بعد كده: أثناء c.send
// بنلتقط ظروف الطرف التاني في الذاكرة، وchat.ts بيبعتها مع صف
// الرسالة في RPC واحد (send_signal_message) — يا الاتنين يتحفظوا
// يا ولا واحد. الحفظ المحلي المفكوك بيحصل بس بعد نجاح الـ RPC
// (commitLocal)، فمفيش رسالة «وصلت» عندي وهي ما اتحفظتش خادميًا.
/** ظرف جاهز للإرسال جوّه p_envelopes في send_signal_message. */
export interface SignalEnvelopePayload {
  target_user_id: string;
  target_device_id: number;
  sender_device_id: number;
  ciphertext: string;
  message_type: string;
  delivery_class: string | null;
  content_kind: string | null;
  /** فريد لكل جهاز مستهدف: client_id + رقم الجهاز — إعادة
   *  المحاولة بنفس client_id ما تكررش ظرف جهاز، والخادم بيدخل
   *  الناقص بس. */
  client_message_id: string;
  envelope_timestamp: number;
}

/** نتيجة تجهيز إرسال مشفر: الظروف الملتقطة + حفظ محلي مؤجل
 *  لحد ما الـ RPC الذرّي ينجح. */
export interface PreparedEncryptedSend {
  envelopes: SignalEnvelopePayload[];
  commitLocal: () => Promise<void>;
}

interface EnvelopeCapture {
  myId: string;
  peerId: string;
  clientId: string;
  /** ظرف واحد لكل جهاز مستهدف — آخر نسخة تكسب: لو SDK أعاد
   *  الإرسال لجهاز بعد تحديث جلسة قديمة، الظرف الأحدث هو اللي
   *  يوصل، مش الأول اللي الـ RPC كان هيحفظه ويتجاهل التاني
   *  بتكرار client_message_id. */
  byDevice: Map<number, SignalEnvelopePayload>;
}
let activeCapture: EnvelopeCapture | null = null;
// تسلسل تجهيز الإرسالات: التقاط واحد بس في المرة، فظروف رسالتين
// متزامنتين ما تختلطش. الـ RPC نفسه برّه السلسلة (الظروف بقت
// في كائن مستقل) فإرسال تاني يقدر يتجهز أثناء ما الأول بيتحفظ.
let encryptedSendChain: Promise<unknown> = Promise.resolve();
function serializeEncryptedSend<T>(fn: () => Promise<T>): Promise<T> {
  const run = encryptedSendChain.then(fn, fn);
  encryptedSendChain = run.catch(() => {});
  return run;
}

/** لو الظرف ده ظرف رسالة الطرف التاني في الإرسال الجاري، يلتقطه
 *  ويرجّعه؛ غير كده null والريلاي بيبعته عادي (إيصالات/كتابة/
 *  نسخ مزامنة لأجهزتي التانية ما تدخلش الـ RPC أصلًا). */
function captureEnvelope(envelope: any): SignalEnvelopePayload | null {
  const cap = activeCapture;
  if (!cap) return null;
  if (
    envelope.targetUserId !== cap.peerId ||
    envelope.senderUserId !== cap.myId
  )
    return null;
  // ظرف الرسالة user-visible؛ الإيصالات والمزامنة background-sync
  // والكتابة ephemeral — دول يروحوا للريلاي زي ما هما.
  if (
    envelope.deliveryClass === 'ephemeral' ||
    envelope.deliveryClass === 'background-sync' ||
    envelope.contentKind === 'receipt'
  )
    return null;
  const payload: SignalEnvelopePayload = {
    target_user_id: envelope.targetUserId,
    target_device_id: envelope.targetDeviceId,
    sender_device_id: envelope.senderDeviceId ?? 1,
    ciphertext: toBase64(envelope.ciphertext),
    message_type: envelope.messageType,
    delivery_class: envelope.deliveryClass ?? null,
    content_kind: envelope.contentKind ?? null,
    client_message_id: `${cap.clientId}:${envelope.targetDeviceId}`,
    envelope_timestamp: envelope.timestamp,
  };
  cap.byDevice.set(payload.target_device_id, payload);
  return payload;
}

// ---------- Relay على Supabase (نفس أشكال تجربة spike) ----------
function makeRelay(myId: string) {
  const relay: any = {
    // تسجيل جهاز على الريلاي بتاعنا (Supabase) بيحصل فعليًا في
    // provisionIdentityKey + uploadPreKeys وقت syncToServer، لأن
    // صف الهوية محتاج مادة المفتاح العام (NOT NULL) ومفيش جدول
    // أجهزة منفصل. الدالة دي بتتحقق من الطلب وترجع الرقم المؤكد:
    // الجهاز الأساسي ١ دايمًا، وأي جهاز مربوط (٢-٥) لازم يكون
    // مسجل أصلًا بهوية الحساب نفسها — ربط جهاز جديد محتاج نقل
    // هوية الحساب له بقناة مشفرة بين الجهازين (SDK: transfer /
    // hosted link)، وده مش متاح على الريلاي المخصص ده، فبنرفض
    // بصوت عالي بدل ما ندّعي إن الجهاز اتسجل.
    async registerDevice(userId: string, device: any) {
      if (userId !== myId) throw new Error('signal_device_not_own_account');
      const deviceId = device?.deviceId ?? 1;
      if (!Number.isInteger(deviceId) || deviceId < 1 || deviceId > 5) {
        throw new Error('signal_device_id_out_of_range');
      }
      if (deviceId === 1) return 1;
      const { data, error } = await supabase
        .from('signal_identities')
        .select('device_id')
        .eq('user_id', userId)
        .eq('device_id', deviceId)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('signal_linked_device_not_provisioned');
      return deviceId;
    },
    async getDevices(userId: string) {
      // خطأ الشبكة بيرمي: قائمة فاضية كاذبة ممكن تخلي الإرسال
      // يتخطى أجهزة حقيقية أو يأرشف جلساتها.
      const { data, error } = await supabase
        .from('signal_identities')
        .select('device_id,created_at,updated_at')
        .eq('user_id', userId)
        .order('device_id', { ascending: true });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        deviceId: r.device_id,
        registered: true,
        linked: r.device_id !== 1,
        enabled: true,
        createdAt: r.created_at ? new Date(r.created_at).getTime() : undefined,
        lastSeenAt: r.updated_at ? new Date(r.updated_at).getTime() : null,
      }));
    },
    async getActiveDevices(userId: string) {
      const devices = await relay.getDevices(userId);
      return devices.map((d: any) => ({ userId, deviceId: d.deviceId }));
    },
    // إزالة حقيقية: الظروف المعلقة والمفاتيح العامة والهوية
    // للجهاز ده تتمسح، فمحدش يقدر يبعتله ولا هو يستقبل جديد.
    // الجهاز الأساسي (١) ما بيتمسحش من هنا — مسحه = مسح هوية
    // الحساب كلها، وده قرار حذف حساب مش إزالة جهاز. ملحوظة
    // صادقة (نفس حد SDK): الإزالة إلغاء من السيرفر بس؛ الجهاز
    // نفسه بيحتفظ بمفاتيحه المحلية والرسائل اللي عنده.
    async removeDevice(userId: string, deviceId: number) {
      if (userId !== myId) throw new Error('signal_device_not_own_account');
      if (deviceId === 1) throw new Error('signal_primary_device_removal');
      const ok = await removeSignalDevice(userId, deviceId);
      if (!ok) throw new Error('signal_device_removal_failed');
    },
    async provisionIdentityKey(req: any) {
      if (req.userId !== myId) throw new Error('signal_device_not_own_account');
      if (
        !Number.isInteger(req.deviceId) ||
        req.deviceId < 1 ||
        req.deviceId > 5
      ) {
        throw new Error('signal_device_id_out_of_range');
      }
      if (req.deviceId !== 1) {
        // جهاز مربوط لازم يحمل هوية الحساب نفسها بالضبط (عقد
        // SDK): هوية مختلفة لكل جهاز تكسر رقم الأمان والثقة.
        const { data: primary, error: primaryError } = await supabase
          .from('signal_identities')
          .select('identity')
          .eq('user_id', req.userId)
          .eq('device_id', 1)
          .maybeSingle();
        if (primaryError) throw primaryError;
        if (
          !primary ||
          JSON.stringify(primary.identity) !== JSON.stringify(req.identity)
        ) {
          throw new Error('signal_linked_device_identity_mismatch');
        }
      }
      if (req.deviceId === 1) {
        const { data: existing, error: existingError } = await supabase
          .from('signal_identities')
          .select('identity')
          .eq('user_id', req.userId)
          .eq('device_id', 1)
          .maybeSingle();
        if (existingError) throw existingError;
        if (
          existing &&
          JSON.stringify(existing.identity) !== JSON.stringify(req.identity) &&
          !replacementAllowed.has(req.userId) &&
          !signalDbExists(req.userId)
        ) {
          throw new Error('signal_identity_conflict');
        }
      }
      const { error } = await supabase.from('signal_identities').upsert({
        user_id: req.userId,
        device_id: req.deviceId,
        identity: req.identity,
        registration_id: req.registrationId,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      if (req.deviceId === 1) {
        replacementAllowed.delete(req.userId);
        await clearSignedOutMarker(req.userId);
        await setProvisionedMarker(req.userId);
      }
    },
    async rotateIdentityKey(req: any) {
      await relay.provisionIdentityKey(req);
    },
    async getIdentityKey(userId: string) {
      const { data } = await supabase
        .from('signal_identities')
        .select('identity')
        .eq('user_id', userId)
        .eq('device_id', 1)
        .maybeSingle();
      return data?.identity ?? null;
    },
    async uploadPreKeys(userId: string, deviceId: number, keys: any[]) {
      for (const k of keys) {
        if (k.type === 'ecSignedPreKey' || k.type === 'kemLastResortPreKey') {
          await supabase
            .from('signal_prekeys')
            .delete()
            .eq('user_id', userId)
            .eq('device_id', deviceId)
            .eq('type', k.type);
        }
      }
      const { error } = await supabase.from('signal_prekeys').upsert(
        keys.map((k) => ({
          user_id: userId,
          device_id: deviceId,
          type: k.type,
          key_id: k.keyId,
          public_key: k.publicKey,
          signature: k.signature ?? null,
        })),
      );
      if (error) throw error;
    },
    async publishPlannedPreKeys(userId: string, deviceId: number, plan: any) {
      const inventory = await relay.getPreKeyInventory(userId, deviceId);
      const uploads = await plan(inventory);
      if (uploads?.length) await relay.uploadPreKeys(userId, deviceId, uploads);
    },
    async getPreKeyInventory(userId: string, deviceId: number) {
      const { data } = await supabase
        .from('signal_prekeys')
        .select('type,key_id,public_key,created_at')
        .eq('user_id', userId)
        .eq('device_id', deviceId);
      const rows = data ?? [];
      const meta = (type: string) => {
        const r = rows.find((x: any) => x.type === type);
        return r
          ? {
              keyId: r.key_id,
              createdAt: new Date(r.created_at).getTime(),
              expiresAt: new Date(r.created_at).getTime() + 7 * 864e5,
              publicKey: r.public_key,
            }
          : null;
      };
      return {
        ecSignedPreKey: meta('ecSignedPreKey'),
        kemLastResortPreKey: meta('kemLastResortPreKey'),
        ecOneTimePreKeyCount: rows.filter((r: any) => r.type === 'ecPreKey')
          .length,
        kemOneTimePreKeyCount: rows.filter(
          (r: any) => r.type === 'kemOneTimePreKey',
        ).length,
      };
    },
    async getPreKeyCount(userId: string, deviceId: number, type: string) {
      const inv = await relay.getPreKeyInventory(userId, deviceId);
      return type === 'ec' ? inv.ecOneTimePreKeyCount : inv.kemOneTimePreKeyCount;
    },
    async getEcSignedPreKeyMetadata(userId: string, deviceId: number) {
      return (await relay.getPreKeyInventory(userId, deviceId)).ecSignedPreKey;
    },
    async getKemLastResortPreKeyMetadata(userId: string, deviceId: number) {
      return (await relay.getPreKeyInventory(userId, deviceId))
        .kemLastResortPreKey;
    },
    async clearStaleKemPreKeys() {
      return { cleared: 0 };
    },
    async fetchPreKeyBundle(userId: string, deviceId: number) {
      const { data: idRow } = await supabase
        .from('signal_identities')
        .select('identity,registration_id')
        .eq('user_id', userId)
        .eq('device_id', deviceId)
        .maybeSingle();
      if (!idRow) return null;
      const { data: rows } = await supabase
        .from('signal_prekeys')
        .select('type,key_id,public_key,signature')
        .eq('user_id', userId)
        .eq('device_id', deviceId);
      const all = rows ?? [];
      const signed = all.find((r: any) => r.type === 'ecSignedPreKey');
      if (!signed) return null;
      const lastResort = all.find((r: any) => r.type === 'kemLastResortPreKey');
      // مطالبة ذرّية على السيرفر بالمفاتيح أحادية الاستخدام:
      // مرسلان متزامنان ما ياخدوش نفس المفتاح أبدًا
      const claim = async (type: string) => {
        const { data } = await supabase.rpc('claim_signal_prekey', {
          p_user_id: userId,
          p_device_id: deviceId,
          p_type: type,
        });
        const row = Array.isArray(data) ? data[0] : null;
        return row
          ? { key_id: row.key_id, public_key: row.public_key, signature: row.signature }
          : null;
      };
      const ec = await claim('ecPreKey');
      const kem = await claim('kemOneTimePreKey');
      return {
        registrationId: idRow.registration_id,
        deviceId,
        identity: idRow.identity,
        ecSignedPreKey: {
          keyId: signed.key_id,
          publicKey: signed.public_key,
          signature: signed.signature,
        },
        ecOneTimePreKey: ec
          ? { keyId: ec.key_id, publicKey: ec.public_key }
          : null,
        kemLastResortPreKey: lastResort
          ? {
              keyId: lastResort.key_id,
              publicKey: lastResort.public_key,
              signature: lastResort.signature,
            }
          : null,
        kemOneTimePreKey: kem
          ? { keyId: kem.key_id, publicKey: kem.public_key, signature: kem.signature }
          : null,
      };
    },
    async send(envelope: any) {
      // ظرف رسالة في إرسال ذرّي جارٍ: يتلتقط بدل ما يتحط لوحده،
      // وSDK بياخد قبولًا مؤقتًا — القبول الحقيقي هو نجاح RPC
      // send_signal_message اللي chat.ts بيناديه بالظروف دي. لو
      // الـ RPC فشل، إعادة المحاولة بتشفّر من جديد (clientMessageId
      // بتاع SDK مش ثابت عندنا) والخادم بيمنع التكرار بـ client_id.
      const captured = captureEnvelope(envelope);
      if (captured) {
        return {
          messageId: captured.client_message_id,
          serverTimestamp: Date.now(),
          deviceSetChecked: true,
        };
      }
      const row = {
        target_user_id: envelope.targetUserId,
        target_device_id: envelope.targetDeviceId,
        sender_user_id: envelope.senderUserId,
        sender_device_id: envelope.senderDeviceId,
        ciphertext: toBase64(envelope.ciphertext),
        message_type: envelope.messageType,
        delivery_class: envelope.deliveryClass ?? null,
        content_kind: envelope.contentKind ?? null,
        client_message_id: envelope.clientMessageId ?? null,
        envelope_timestamp: envelope.timestamp,
      };
      const { data, error } = await supabase
        .from('signal_envelopes')
        .insert(row)
        .select('id,created_at')
        .single();
      if (error) {
        // تكرار صامت: نفس الظرف اتخزن قبل كده والرد ضاع
        if (error.code === '23505' && row.client_message_id) {
          const { data: existing } = await supabase
            .from('signal_envelopes')
            .select('id,created_at')
            .eq('sender_user_id', row.sender_user_id)
            .eq('client_message_id', row.client_message_id)
            .maybeSingle();
          if (existing) {
            return {
              messageId: existing.id,
              serverTimestamp: new Date(existing.created_at).getTime(),
              duplicate: true,
              deviceSetChecked: true,
            };
          }
        }
        throw error;
      }
      return {
        messageId: data.id,
        serverTimestamp: new Date(data.created_at).getTime(),
        deviceSetChecked: true,
      };
    },
    subscribe(userId: string, deviceId: number, onEnvelope: any) {
      let stopped = false;
      const seen = new Set<string>();
      const attempts = new Map<string, number>();
      let queue: Promise<void> = Promise.resolve();
      const deliver = (row: any) => {
        if (stopped || seen.has(row.id)) return;
        // الاشتراك مفلتر بالمستخدم بس؛ ظرف جهاز مربوط تاني مش بتاعنا
        if (row.target_device_id !== deviceId) return;
        seen.add(row.id);
        queue = queue.then(async () => {
          if (stopped) return;
          await onEnvelope({
            id: row.id,
            targetUserId: row.target_user_id,
            targetDeviceId: row.target_device_id,
            senderUserId: row.sender_user_id,
            senderDeviceId: row.sender_device_id,
            ciphertext: fromBase64(row.ciphertext),
            messageType: row.message_type,
            deliveryClass: row.delivery_class ?? undefined,
            contentKind: row.content_kind ?? undefined,
            clientMessageId: row.client_message_id ?? undefined,
            timestamp: Number(row.envelope_timestamp),
            serverTimestamp: new Date(row.created_at).getTime(),
          });
          // اتسلّم واتفك واتحفظ محليًا — الظرف يتمسح من السيرفر.
          // فشل المسح ما يعيدش الفك (seen بيحمي الجلسة)؛ الظرف
          // الباقي هيتحاول مسحه/تسليمه في فتح جاي من غير حذف محتوى.
          await supabase.from('signal_envelopes').delete().eq('id', row.id);
        }).catch(() => {
          // فشل حفظ/فك: الظرف يفضل على السيرفر للأبد لحد ما ينجح
          // أو المستخدم يحذف حسابه — ممنوع حذفه بعد عدد محاولات،
          // ده كان بيضيّع رسائل. إعادة بتراجع متصاعد بسقف ساعة.
          const n = (attempts.get(row.id) ?? 0) + 1;
          attempts.set(row.id, n);
          seen.delete(row.id);
          if (!stopped) {
            const delay = Math.min(30_000 * 2 ** Math.min(n - 1, 7), 3_600_000);
            setTimeout(() => deliver(row), delay);
          }
        });
      };
      const channel = supabase
        .channel(`signal-envelopes-${userId}-${deviceId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'signal_envelopes',
            filter: `target_user_id=eq.${userId}`,
          },
          (payload: any) => deliver(payload.new),
        )
        .subscribe();
      // اللي وصل وأنا أوفلاين
      supabase
        .from('signal_envelopes')
        .select('*')
        .eq('target_user_id', userId)
        .eq('target_device_id', deviceId)
        .order('created_at', { ascending: true })
        // أقدم ٥٠٠ ظرف معلّق في الدفعة — الباقي بيوصل ريلتايم/فتح جاي
        .limit(500)
        .then(({ data }) => (data ?? []).forEach(deliver));
      return () => {
        stopped = true;
        void supabase.removeChannel(channel);
      };
    },
    subscribeRelayConnectionState(listener: any) {
      listener('connected');
      return () => {};
    },
    async markDelivered(envelopeId: string) {
      await supabase.from('signal_envelopes').delete().eq('id', envelopeId);
    },
  };
  void myId;
  return relay;
}

// ---------- العميل ----------
let client: any = null;
let clientUserId: string | null = null;
let initPromise: Promise<boolean> | null = null;
let initUserId: string | null = null;
// جيل العميل: كل تبديل/خروج يرفعه، فتهيئة بدأت لحساب قديم
// وخلصت متأخر ما تركّبش عميلها فوق جلسة الحساب الجديد.
let clientGeneration = 0;
let lastSignalInitError: string | null = null;

/** تهيئة سيجنال لحساب مسجل. فشلها بيرجع false والمتصل بيوقف
 *  الإرسال — مفيش جسر نص عادي بعد نسخة النشر. */
export function initSignal(userId: string): Promise<boolean> {
  if (client && clientUserId === userId) return Promise.resolve(true);
  if (initPromise && initUserId === userId) return initPromise;
  const generation = ++clientGeneration;
  const previous = client;
  client = null;
  clientUserId = userId;
  initUserId = userId;
  const isCurrent = () =>
    generation === clientGeneration && clientUserId === userId;
  initPromise = (async () => {
    let created: any = null;
    try {
      if (previous) {
        try {
          await previous.stop();
        } catch {
          // أفضل جهد
        }
      }
      if (!isCurrent()) return false;
      await assertDeviceMayProvision(userId);
      if (!isCurrent()) return false;
      const storage = await expoStore({ name: `darklink-signal-${userId}.db` });
      if (!isCurrent()) return false;
      const c = await createSignalProtocolClient({
        identity: { userId, deviceId: 1 },
        adapters: { storage, relay: makeRelay(userId) },
      } as any);
      created = c;
      if (!isCurrent()) {
        try { await c.stop(); } catch { /* أفضل جهد */ }
        return false;
      }
      c.registerHook('onMessageDecrypted', async (m: any) => {
        let content: any;
        try {
          content =
            typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
        } catch {
          return;
        }
        if (
          !content?.clientId ||
          !['text', 'image', 'voice', 'post'].includes(content.kind)
        )
          return;
        const msg: DecryptedText = {
          clientId: content.clientId,
          conversationId: content.conversationId,
          body: content.body ?? content.caption ?? '',
          replyToId: content.replyToId ?? null,
          senderId: m.senderId,
          at: Date.now(),
          kind: content.kind,
          sharedPostId: content.sharedPostId ?? null,
          storyId: content.storyId ?? null,
          mediaPath: content.mediaPath,
          bucket: content.bucket,
          mediaKey: content.key,
          mediaNonce: content.nonce,
          ext: content.ext,
          contentType: content.contentType,
          durationSec: content.durationSec,
          waveform: content.waveform ?? null,
          viewOnce: !!content.viewOnce,
          caption: content.caption ?? null,
        };
        await saveLocal(userId, msg);
        if (isCurrent()) listeners.forEach((fn) => fn(msg));
      });
      await c.syncToServer();
      if (!isCurrent()) {
        try { await c.stop(); } catch { /* أفضل جهد */ }
        return false;
      }
      await setProvisionedMarker(userId);
      lastSignalInitError = null;
      c.startRelaySubscription();
      client = c;
      return true;
    } catch (e) {
      lastSignalInitError =
        e instanceof Error ? e.message : 'signal_init_failed';
      if (created && created !== client) {
        try { await created.stop(); } catch { /* أفضل جهد */ }
      }
      if (isCurrent()) client = null;
      return false;
    } finally {
      if (generation === clientGeneration) {
        initPromise = null;
        initUserId = null;
      }
    }
  })();
  return initPromise;
}

export function signalReady(userId: string): boolean {
  return !!client && clientUserId === userId;
}

/** الطرف التاني عنده هوية سيجنال منشورة؟ بيرمي لو الفحص فشل —
 *  «الفحص فشل» مش «مفيش هوية»، وممنوع أي رجوع لنص عادي. */
export async function peerHasSignal(peerId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('signal_identities')
    .select('user_id')
    .eq('user_id', peerId)
    .eq('device_id', 1)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/** إيقاف عميل سيجنال واشتراكه — عند الخروج/تبديل الحساب. */
export async function stopSignal(accountId?: string): Promise<void> {
  if (accountId && clientUserId && clientUserId !== accountId) return;
  clientGeneration++;
  const c = client;
  client = null;
  clientUserId = null;
  initPromise = null;
  initUserId = null;
  if (accountId) localCaches.delete(accountId);
  else localCaches.clear();
  if (c) {
    try {
      await c.stop();
    } catch {
      // الإيقاف أفضل جهد
    }
  }
}

async function deleteSignalIdentityDb(accountId: string): Promise<void> {
  if (Platform.OS === 'web') return;
  const name = `darklink-signal-${accountId}.db`;
  try {
    const sqlite = (await import('expo-sqlite')) as any;
    if (typeof sqlite.deleteDatabaseAsync === 'function') {
      await sqlite.deleteDatabaseAsync(name);
    }
  } catch {
    // نكمل لمسح الملفات مباشرة
  }
  try {
    const dir = new Directory(Paths.document, 'SQLite');
    if (!dir.exists) return;
    for (const entry of dir.list()) {
      if (
        entry instanceof File &&
        (entry.name === name ||
          entry.name === `${name}-wal` ||
          entry.name === `${name}-shm` ||
          entry.name === `${name}-journal`)
      ) {
        try { entry.delete(); } catch { /* أفضل جهد */ }
      }
    }
  } catch {
    // فشل المسح مش حاجب للخروج
  }
}

/** مسح محلي سيجنال لحساب عند الخروج: العميل يقف، المخزن المفكوك
 *  ومفتاحه وقاعدة الهوية والعلامة يتمسحوا. */
export async function clearSignalLocalData(
  accountId: string | null,
): Promise<void> {
  await stopSignal(accountId ?? undefined);
  try {
    if (accountId) {
      replacementAllowed.delete(accountId);
      await AsyncStorage.removeItem(storeKey(accountId));
      await AsyncStorage.removeItem(`darklink:signal:storekey:${accountId}`);
      if (Platform.OS !== 'web') {
        await SecureStore.deleteItemAsync(
          `darklink-signal-store-${accountId}`,
        ).catch(() => {});
      }
      storeKeyCache.delete(accountId);
      await clearProvisionedMarker(accountId);
      await setSignedOutMarker(accountId);
      await deleteSignalIdentityDb(accountId);
      localCaches.delete(accountId);
    } else {
      const keys = await AsyncStorage.getAllKeys();
      const mine = keys.filter(
        (k) =>
          k.startsWith('darklink:signal:decrypted:') ||
          k.startsWith('darklink:signal:storekey:') ||
          k.startsWith('darklink-signal-provisioned-'),
      );
      if (mine.length) await AsyncStorage.multiRemove(mine);
      storeKeyCache.clear();
      localCaches.clear();
      replacementAllowed.clear();
    }
  } catch {
    // فشل المسح مش حاجب للخروج
  }
}

async function clientFor(
  myId: string,
  throwOnFailure = false,
): Promise<any | null> {
  if (!(await initSignal(myId))) {
    if (throwOnFailure) {
      throw new Error(lastSignalInitError ?? 'signal_unavailable');
    }
    return null;
  }
  return client && clientUserId === myId ? client : null;
}

/** تجهيز إرسال مشفر واحد متسلسلًا: تشفير والتقاط ظروف الطرف
 *  التاني من غير أي كتابة خادمية. بيرمي لو سيجنال مش جاهز أو
 *  الإرسال ما طلّعش ولا ظرف (مفيش جهاز مستهدف) — مفيش إرسال
 *  نصفي يتحفظ. الحفظ المحلي مؤجل في commitLocal لما بعد الـ RPC. */
async function prepareEncryptedSend(
  myId: string,
  peerId: string,
  clientId: string,
  contentJson: string,
  mine: DecryptedText,
): Promise<PreparedEncryptedSend> {
  return serializeEncryptedSend(async () => {
    const c = await clientFor(myId, true);
    if (!c) throw new Error('signal_unavailable');
    const capture: EnvelopeCapture = {
      myId,
      peerId,
      clientId,
      byDevice: new Map(),
    };
    activeCapture = capture;
    try {
      await c.send(peerId, contentJson);
    } finally {
      if (activeCapture === capture) activeCapture = null;
    }
    const envelopes = [...capture.byDevice.values()].sort(
      (a, b) => a.target_device_id - b.target_device_id,
    );
    if (!envelopes.length) throw new Error('signal_no_envelopes');
    let committed = false;
    return {
      envelopes,
      commitLocal: async () => {
        if (committed) return;
        await saveLocal(myId, mine);
        committed = true;
        if (clientUserId === myId) listeners.forEach((fn) => fn(mine));
      },
    };
  });
}

export async function sendEncryptedText(
  myId: string,
  peerId: string,
  conversationId: string,
  clientId: string,
  body: string,
  replyToId: string | null,
  storyId?: string | null,
): Promise<PreparedEncryptedSend> {
  const content = {
    v: 1,
    kind: 'text',
    conversationId,
    clientId,
    body,
    replyToId,
    storyId: storyId ?? null,
  };
  const mine: DecryptedText = {
    clientId,
    conversationId,
    body,
    replyToId,
    senderId: myId,
    at: Date.now(),
    kind: 'text',
    storyId: storyId ?? null,
  };
  return prepareEncryptedSend(
    myId,
    peerId,
    clientId,
    JSON.stringify(content),
    mine,
  );
}

export async function sendEncryptedContent(
  myId: string,
  peerId: string,
  content: Record<string, unknown> & {
    kind: 'text' | 'image' | 'voice' | 'post';
    conversationId: string;
    clientId: string;
  },
  local: Omit<DecryptedText, 'senderId' | 'at'>,
): Promise<PreparedEncryptedSend> {
  const mine: DecryptedText = { ...local, senderId: myId, at: Date.now() };
  return prepareEncryptedSend(
    myId,
    peerId,
    content.clientId,
    JSON.stringify({ v: 1, ...content }),
    mine,
  );
}

// ---------- تشفير بايتات الوسائط (AES-GCM، مفتاح لكل ملف) ----------
export function encryptMediaBytes(bytes: Uint8Array): {
  ciphertext: Uint8Array;
  key: string;
  nonce: string;
} {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const ciphertext = gcm(key, nonce).encrypt(bytes);
  return { ciphertext, key: toBase64(key), nonce: toBase64(nonce) };
}

export function decryptMediaBytes(
  ciphertext: Uint8Array,
  keyB64: string,
  nonceB64: string,
): Uint8Array {
  return gcm(fromBase64(keyB64), fromBase64(nonceB64)).decrypt(ciphertext);
}

// ---------- حماية رسائلك: نسخة احتياطية وأجهزة ----------
/** كل الرسائل المفكوكة المحفوظة على الجهاز ده (للنسخة الاحتياطية). */
export async function exportDecryptedStore(
  accountId: string,
): Promise<DecryptedText[]> {
  return serializeLocalStore(async () => {
    const map = await loadLocal(accountId);
    return Object.values(map).sort((a, b) => a.at - b.at);
  });
}

/** استيراد رسائل مفكوكة من نسخة احتياطية — الدمج بالمعرّف،
 *  والموجود على الجهاز ما بيتمسحش. بيرجع عدد اللي اتضاف. */
export async function importDecryptedStore(
  accountId: string,
  messages: DecryptedText[],
): Promise<number> {
  replacementAllowed.add(accountId);
  return serializeLocalStore(() => importDecryptedStoreNow(accountId, messages));
}

async function importDecryptedStoreNow(
  accountId: string,
  messages: DecryptedText[],
): Promise<number> {
  const map = await loadLocal(accountId);
  let added = 0;
  for (const m of messages) {
    if (!m?.clientId || map[m.clientId]) continue;
    map[m.clientId] = m;
    added++;
  }
  const keys = Object.keys(map);
  if (keys.length > MAX_LOCAL) {
    keys
      .sort((a, b) => map[a].at - map[b].at)
      .slice(0, keys.length - MAX_LOCAL)
      .forEach((k) => delete map[k]);
  }
  try {
    await persistLocal(accountId, map);
  } catch {
    // التخزين المحلي غير متاح — المستورد يفضل في الذاكرة للجلسة دي
  }
  messages.forEach((m) => listeners.forEach((fn) => fn(m)));
  return added;
}

export interface SignalDevice {
  deviceId: number;
  /** الموبايل ده هو الجهاز الأساسي (١) دايمًا في البنية الحالية:
   *  التطبيق بيهيئ عميل سيجنال برقم ١ ومخزن لكل حساب، فمفيش ربط
   *  جهاز تاني من الواجهة لحد ما يتنفذ نقل هوية مشفر بين
   *  الجهازين وموافقة الجهاز الأساسي (حد SDK على ريلاي مخصص:
   *  الربط الجاهز hosted-relay بس). الإرسال نفسه بيوزع على كل
   *  الأجهزة المسجلة (getDevices) لو وجدت. */
  isCurrent: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

/** الأجهزة اللي تقدر تقرا رسائلك (هويات سيجنال المنشورة لحسابك).
 *  خطأ الجلب بيرمي عشان الواجهة ما تعرضش «مفيش أجهزة» كذبًا. */
export async function listSignalDevices(
  accountId: string,
): Promise<SignalDevice[]> {
  const { data, error } = await supabase
    .from('signal_identities')
    .select('device_id,created_at,updated_at')
    .eq('user_id', accountId)
    .order('device_id', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    deviceId: r.device_id,
    isCurrent: r.device_id === 1,
    createdAt: r.created_at ?? null,
    updatedAt: r.updated_at ?? null,
  }));
}

/** إزالة جهاز: ظروفه المعلقة ومفاتيحه العامة وهويته تتمسح،
 *  فمحدش يقدر يبعتله رسائل جديدة ولا اللي مستنيه يوصله.
 *  الجهاز الحالي (١) ما بيتمسحش من هنا. بيرجع true بس لو صف
 *  الهوية اتمسح فعلًا (RLS ممكن يخلي الحذف صفر صفوف بصمت).
 *  الإزالة من السيرفر بس: الجهاز نفسه بيحتفظ برسائله المحلية. */
export async function removeSignalDevice(
  accountId: string,
  deviceId: number,
): Promise<boolean> {
  if (deviceId === 1) return false;
  const { error: e0 } = await supabase
    .from('signal_envelopes')
    .delete()
    .eq('target_user_id', accountId)
    .eq('target_device_id', deviceId);
  const { error: e1 } = await supabase
    .from('signal_prekeys')
    .delete()
    .eq('user_id', accountId)
    .eq('device_id', deviceId);
  const { data: removed, error: e2 } = await supabase
    .from('signal_identities')
    .delete()
    .eq('user_id', accountId)
    .eq('device_id', deviceId)
    .select('device_id');
  return !e0 && !e1 && !e2 && (removed?.length ?? 0) > 0;
}

// ---------- رقم الأمان ----------
export interface SafetyPeer {
  id: string;
  name: string;
  username: string | null;
}

/** الناس اللي بتكلمهم وعندهم هوية سيجنال منشورة (رقم أمانهم
 *  قابل للمقارنة). اللي لسه على الجسر المؤقت مش بيظهروا. */
export async function listSafetyPeers(
  accountId: string,
): Promise<SafetyPeer[]> {
  const { data: convs, error: convError } = await supabase
    .from('conversations')
    .select('user_a,user_b,last_message_at')
    .order('last_message_at', { ascending: false })
    .limit(200);
  if (convError) throw convError;
  const peerIds: string[] = [];
  for (const c of convs ?? []) {
    const peerId = c.user_a === accountId ? c.user_b : c.user_a;
    if (peerId && peerId !== accountId && !peerIds.includes(peerId)) {
      peerIds.push(peerId);
    }
  }
  if (!peerIds.length) return [];
  const { data: identities, error: idError } = await supabase
    .from('signal_identities')
    .select('user_id')
    .eq('device_id', 1)
    .in('user_id', peerIds);
  if (idError) throw idError;
  const withSignal = new Set((identities ?? []).map((r: any) => r.user_id));
  const ids = peerIds.filter((id) => withSignal.has(id)).slice(0, 50);
  if (!ids.length) return [];
  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('id,display_name,username')
    .in('id', ids);
  if (profileError) throw profileError;
  const byId = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  return ids.map((id) => {
    const p = byId.get(id);
    return {
      id,
      name: p?.display_name || p?.username || 'مستخدم DARKLINK',
      username: p?.username ?? null,
    };
  });
}

export type SafetyNumberResult =
  | {
      status: 'ok';
      /** ٦٠ رقم في مجموعات من ٥ — نفس الرقم عند الطرفين */
      numeric: string;
      /** pinned: من الهوية المثبتة محليًا (قابل للتأكيد)؛
       *  published: من المفاتيح المنشورة قبل أول رسالة مشفرة */
      source: 'pinned' | 'published';
      verified: boolean;
    }
  | { status: 'mismatch' }
  | { status: 'unavailable' };

// رمز تأكيد الرقم المعروض بيقعد هنا بس، ما بيطلعش للواجهة:
// التأكيد بيتم على نفس القيمة اللي اتعرضت بالضبط (عقد SDK).
const pendingConfirmations = new Map<string, unknown>();

/** رقم الأمان بيني وبين شخص: بيشتق من هويتينا المركبتين
 *  (X25519 + Ed25519). لو الهوية المنشورة اختلفت عن المثبتة
 *  عندي من محادثاتنا، بنرجع mismatch من غير رقم — دي علامة
 *  تغيير موبايل أو عبث، والمستخدم لازم يعرف قبل ما يثق. */
export async function getSafetyNumber(
  accountId: string,
  peerId: string,
): Promise<SafetyNumberResult> {
  const c = await clientFor(accountId);
  if (!c) return { status: 'unavailable' };
  try {
    const sn = await c.verify(peerId);
    pendingConfirmations.set(`${accountId}:${peerId}`, sn.confirmation);
    return {
      status: 'ok',
      numeric: sn.numeric,
      source: 'pinned',
      verified: sn.trustState === 'VERIFIED',
    };
  } catch (e: any) {
    if (e?.code === 'IDENTITY_MISMATCH') return { status: 'mismatch' };
    if (e?.code !== 'UNTRUSTED_IDENTITY') return { status: 'unavailable' };
    // لسه مفيش هوية مثبتة (ما تبادلناش رسائل مشفرة): الرقم من
    // المفاتيح المنشورة للطرفين، قابل للمقارنة بره التطبيق،
    // بس ما يتأكدش كثقة لحد ما تتثبت الهوية بمحادثة حقيقية.
    const { data, error } = await supabase
      .from('signal_identities')
      .select('user_id,identity')
      .eq('device_id', 1)
      .in('user_id', [accountId, peerId]);
    if (error) return { status: 'unavailable' };
    const mine = (data ?? []).find((r: any) => r.user_id === accountId);
    const theirs = (data ?? []).find((r: any) => r.user_id === peerId);
    if (!mine?.identity || !theirs?.identity) {
      return { status: 'unavailable' };
    }
    try {
      const sn = generateCompositeSafetyNumber(
        mine.identity,
        theirs.identity,
        accountId,
        peerId,
      );
      return {
        status: 'ok',
        numeric: sn.numeric,
        source: 'published',
        verified: false,
      };
    } catch {
      return { status: 'unavailable' };
    }
  }
}

/** المستخدم قارن الرقم بره التطبيق ولقاه متطابق: نثبت الثقة
 *  على نفس القيمة المعروضة. من غير عرض سابق بيرجع false. */
export async function confirmSafetyNumber(
  accountId: string,
  peerId: string,
): Promise<boolean> {
  const confirmation = pendingConfirmations.get(`${accountId}:${peerId}`);
  const c = confirmation ? await clientFor(accountId) : null;
  if (!confirmation || !c) return false;
  try {
    await c.confirmSafetyNumber(confirmation);
    pendingConfirmations.delete(`${accountId}:${peerId}`);
    return true;
  } catch {
    return false;
  }
}
