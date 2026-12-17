// DARKLINK — التشفير الطرف-لطرف، المرحلة 1 (E2EE stage 1)
//
// المكتبة: tweetnacl (pure JS، متوافقة مع NaCl) + tweetnacl-util.
// ليه مش libsodium-wrappers؟ libsodium-wrappers مبنية على WebAssembly،
// وHermes (محرك React Native) مفيهوش WebAssembly أصلًا — فالمكتبة مش
// هتشتغل على الموبايل. البديل الأصلي (react-native-libsodium) وحدة
// native بـ C++/JSI بتغيّر مسار البناء (prebuild + Gradle) وبتكسر
// Expo Go — فالمرحلة 1 بتستخدم tweetnacl: نفس المنحنى (Curve25519،
// وهو نفس X25519) ونفس التصميم، باختلاف واحد موثّق: XSalsa20-Poly1305
// بدل XChaCha20-Poly1305 (نفس عائلة NaCl، nonce 24 بايت في الحالتين).
//
// التصميم (المرحلة 1 — بلا ratchet، بلا forward secrecy لكل رسالة):
// - لكل مستخدم زوج مفاتيح X25519 خاص بيه.
//   المفتاح الخاص في SecureStore بس، عمره ما بيطلع من الموبايل.
//   المفتاح العام على الخادم في جدول e2ee_keys.
// - لكل محادثة مفتاح مشترك واحد = ECDH (خاصّي + عامّ الطرف التاني)
//   + اشتقاق بـ SHA-512 مع domain separation ("darklink-e2ee-v1").
//   المفتاح المشترك بيتخزن على الجهاز بس (SecureStore + كاش ذاكرة).
//   هوية الطرف التاني بتيجي من RPC conversation_peer_identity —
//   وفك الرسايل الواصلة بيستخدم sender_id نفسه لنفس السبب.
// - الرسايل القديمة (نص عادي) بتفضل مقروءة للأبد؛ الجديدة المشفرة
//   بتتعرف من عمود enc_version=1 + الظرف (envelope) في body.
// - الوسائط: بايتات الملف بتتشفر قبل الرفع بمفتاح عشوائي لكل ملف،
//   والمفتاح نفسه بيسافر جوه body الرسالة المشفر.
// - مفيش نسخة احتياطية للمفاتيح في المرحلة 1: إعادة التثبيت أو موبايل
//   جديد = زوج مفاتيح جديد، والرسايل المشفرة القديمة مش هتتقرا.
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { File, Paths, Directory } from 'expo-file-system';
import { Platform } from 'react-native';
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, decodeUTF8 } from 'tweetnacl-util';
import { supabase } from './supabase';
import {
  decryptBackup,
  decryptTextV1,
  decryptTextV2,
  deriveLegacySecret,
  deviceSetFingerprint,
  encryptBackup,
  encryptTextV1,
  encryptTextV2,
  envelopeVersion,
  generateRecoveryCode,
  withCurrentDevice,
  MAX_ACTIVE_DEVICES_PER_IDENTITY,
  type E2EEBackupPayload,
  type E2EEEnvelopeContext,
  type E2EERecipient,
} from './e2eeCore';

export { generateRecoveryCode };
export type { E2EERecipient };

// العشوائية: Hermes مفيهوش crypto.getRandomValues مضمون —
// expo-crypto بيدّي بايتات عشوائية آمنة (sync) على كل المنصات.
nacl.setPRNG((x: Uint8Array, n: number) => {
  const r = Crypto.getRandomBytes(n);
  x.set(r);
});

const SK_PREFIX = 'darklink:e2ee:sk:';
const SECRET_PREFIX = 'darklink:e2ee:secret:';
const KDF_LABEL = 'darklink-e2ee-v1';

/** ظرف رسالة نصية/وسائط مشفرة — JSON في عمود body */
export interface E2EEEnvelope {
  v: 1;
  /** nonce 24 بايت، base64 */
  n: string;
  /** النص المشفر (box.after: XSalsa20-Poly1305 + 16 بايت tag)، base64 */
  c: string;
}

/** مفتاح ملف وسائط — بيسافر جوه body الرسالة المشفرة */
export interface MediaKeyPayload {
  /** مفتاح الوسائط 32 بايت، base64 */
  k: string;
  /** nonce 24 بايت، base64 */
  n: string;
  /** تعليق الصورة/الفيديو (اختياري) — جوه الظرف المشفر نفسه،
   *  فمبيظهرش للخادم ولا بيضيع مع تشفير الوسائط */
  cap?: string;
}

export type E2EEChatMode =
  | 'encrypted'
  | 'team'
  | 'no-key';

export interface E2EEChatState {
  mode: E2EEChatMode;
  /** الطرف التاني عنده مفتاح عام ولا لسه */
  peerHasKey: boolean;
  /** مجموعة أجهزة/مفاتيح الطرف التاني اتغيّرت عن آخر مرة شفناها */
  keyChanged?: boolean;
  /** mode='no-key' بسبب خطأ جلب/خادم مش غياب مفتاح فعلي —
   *  الواجهة والإرسال لازم يفرّقوا: «معندوش مفتاح» غير «ما قدرناش نجيب» */
  errorCode?: E2EEErrorCode;
  /** كود خطأ الخادم الخام للتسجيل (من غير أي بيانات حساسة) */
  serverCode?: string | null;
}

export type E2EEErrorCode =
  | 'no_peer_key'
  | 'no_my_key'
  | 'encrypt_failed'
  | 'fetch_failed'
  | 'device_revoked'
  | 'too_many_devices'
  | 'secure_store_failed';

export class E2EEError extends Error {
  code: E2EEErrorCode;
  /** كود PostgREST/الشبكة الخام — للتسجيل والتشخيص بس */
  serverCode: string | null;
  constructor(code: E2EEErrorCode, serverCode?: string | null) {
    super(`e2ee:${code}`);
    this.code = code;
    this.serverCode = serverCode ?? null;
  }
}

/** إعادة محاولة جلب قصيرة: خطأ شبكة عابر ما يتحولش ل«معندوش مفتاح».
 *  ٣ محاولات بتراجع ٣٠٠ ثم ٩٠٠ مللي ثانية. */
async function withFetchRetry<T>(
  fn: () => Promise<{ data: T; error: { code?: string; message?: string } | null }>,
): Promise<{ data: T; error: { code?: string; message?: string } | null }> {
  let last: { data: T; error: { code?: string; message?: string } | null } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, attempt === 1 ? 300 : 900));
    }
    try {
      last = await fn();
    } catch (e) {
      last = {
        data: null as T,
        error: { code: 'network', message: e instanceof Error ? e.message : 'fetch' },
      };
    }
    if (!last.error) return last;
    // أخطاء حتمية (صلاحيات/قيود) إعادة المحاولة مش هتصلّحها
    const code = last.error.code ?? '';
    if (/^42|^23|PGRST30|42501/.test(code)) return last;
  }
  return last as { data: T; error: { code?: string; message?: string } | null };
}

// ---------------- كاش ذاكرة (بيتمسح مع إغلاق التطبيق) ----------------

const peerKeyCache = new Map<string, string | null>();
const teamCache = new Map<string, boolean>();
const secretCache = new Map<string, Uint8Array>();
const conversationPeerCache = new Map<string, string | null>();
/** هويات اترفع مفتاحها العام في الجلسة دي — عشان ensureMyKeypair
 *  ميرفعش مع كل إرسال (الرفع مرة واحدة لكل جلسة كفاية). */
const uploadedPublicKeys = new Set<string>();

/** مسح كاش الذاكرة بس (عند تسجيل الخروج) — مفاتيح SecureStore بتفضل. */
export function purgeE2EEMemory(): void {
  peerKeyCache.clear();
  teamCache.clear();
  secretCache.clear();
  conversationPeerCache.clear();
  // علامات «اترفع/اتسجل» لازم تتصفّر مع الخروج، وإلا جلسة الدخول
  // اللي بعدها تتخطى فحص إلغاء الجهاز وحالة المفتاح
  uploadedPublicKeys.clear();
  memoryDevices.clear();
}

type SecureGetResult =
  | { status: 'ok'; value: string }
  | { status: 'absent' }
  | { status: 'error' };

/** قراءة مفرّقة: غياب القيمة غير فشل القراءة — الخلط بينهم كان
 *  بيولّد مفتاح جديد فوق مفتاح موجود عند أي خطأ عابر. */
async function secureGetResult(key: string): Promise<SecureGetResult> {
  if (Platform.OS === 'web') return { status: 'absent' };
  try {
    const value = await SecureStore.getItemAsync(key);
    return value === null ? { status: 'absent' } : { status: 'ok', value };
  } catch {
    return { status: 'error' };
  }
}

async function secureGet(key: string): Promise<string | null> {
  const r = await secureGetResult(key);
  return r.status === 'ok' ? r.value : null;
}

/** كتابة موثّقة بالقراءة الراجعة — true بس لو القيمة اتحفظت فعلًا.
 *  على الويب مفيش تخزين آمن، فبنرجع false بصراحة بدل نجاح كاذب:
 *  مفتاح خاص مش محفوظ عمره ما يترفع مفتاحه العام للخادم. */
async function secureSet(key: string, value: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    await SecureStore.setItemAsync(key, value);
    return (await SecureStore.getItemAsync(key)) === value;
  } catch {
    return false;
  }
}

// ---------------- زوج المفاتيح ----------------

/** المفتاح العام (base64) لهوية — null لو لسه متولّدش أو فشل. */
export async function getMyPublicKey(identityId: string): Promise<string | null> {
  const secretB64 = await secureGet(SK_PREFIX + identityId);
  if (!secretB64) return null;
  try {
    const kp = nacl.box.keyPair.fromSecretKey(decodeBase64(secretB64));
    return encodeBase64(kp.publicKey);
  } catch {
    return null;
  }
}

/**
 * يضمن وجود زوج مفاتيح للهوية: لو موجود بيرجع المفتاح العام، ولو مش
 * موجود بيولّد واحد، يحفظ الخاص في SecureStore، ويرفع العام للخادم.
 * بترجع null لو فشل — المتصل يكمل عادي (الرسايل هتتبعت نص عادي).
 */
export async function ensureMyKeypair(identityId: string): Promise<string | null> {
  if (!identityId) return null;
  try {
    // فشل قراءة التخزين الآمن ≠ مفيش مفتاح: توليد جديد هنا كان
    // هيكتب فوق المفتاح الحقيقي ويرفع عام جديد يكسر القديم كله.
    const stored = await secureGetResult(SK_PREFIX + identityId);
    if (stored.status === 'error') throw new E2EEError('secure_store_failed');
    const existing = await getMyPublicKey(identityId);
    if (existing) {
      // المفتاح العام لازم يبقى على الخادم برضه (ممكن يكون اتولّد
      // قبل ما يترفع لو الرفع فشل قبل كده) — upsert مرة واحدة لكل
      // جلسة، مش مع كل استدعاء (الإرسال بينده ensure كتير).
      if (!uploadedPublicKeys.has(identityId)) {
        const { error } = await supabase
          .from('e2ee_keys')
          .upsert({ identity_id: identityId, public_key: existing });
        // التعليم بعد النجاح بس: فشل الرفع كان بيتلعّم كأنه نجح
        // فالمفتاح العام مبيوصلش الخادم طول الجلسة والطرف التاني
        // (خصوصًا نسخة قديمة) ميلاقيش مفتاح يشفّر/يفك بيه.
        if (!error) uploadedPublicKeys.add(identityId);
      }
      return existing;
    }
    if (stored.status === 'ok') {
      // خاص موجود بس تالف الشكل — ما نولّدش فوقه بصمت
      throw new E2EEError('secure_store_failed');
    }
    const kp = nacl.box.keyPair();
    // الخاص يتحفظ ويتأكد الأول؛ لو الحفظ فشل مفيش عام بيترفع
    // (عام بلا خاص محفوظ = رسايل بتتشفر لمفتاح ضايع للأبد).
    const saved = await secureSet(SK_PREFIX + identityId, encodeBase64(kp.secretKey));
    if (!saved) throw new E2EEError('secure_store_failed');
    const pub = encodeBase64(kp.publicKey);
    const { error } = await supabase
      .from('e2ee_keys')
      .upsert({ identity_id: identityId, public_key: pub });
    if (error) return pub; // الخاص محفوظ محليًا؛ الرفع هيتعاد المرة الجاية
    uploadedPublicKeys.add(identityId);
    return pub;
  } catch (e) {
    if (e instanceof E2EEError) throw e;
    return null;
  }
}

export type PeerKeyResult =
  | { status: 'ok'; publicKey: string }
  | { status: 'absent' }
  | { status: 'error'; serverCode: string | null };

/** مفتاح الطرف القديم مع تمييز صريح: موجود / مش موجود فعلًا /
 *  الجلب فشل. الخلط بين آخر اتنين هو اللي كان بيقول «معندوش
 *  مفتاح» لشخص عنده مفتاح عند أي خطأ شبكة/خادم. مع إعادة محاولة. */
export async function getPeerPublicKeyResult(
  identityId: string,
): Promise<PeerKeyResult> {
  if (!identityId) return { status: 'absent' };
  const { data, error } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_keys')
      .select('public_key')
      .eq('identity_id', identityId)
      .maybeSingle(),
  );
  if (error) return { status: 'error', serverCode: error.code ?? null };
  const pub = (data as { public_key?: string } | null)?.public_key ?? null;
  return pub ? { status: 'ok', publicKey: pub } : { status: 'absent' };
}

/** المفتاح العام لطرف تاني — null لو معندوش أو الجلب فشل
 *  (مسارات الفك بس؛ قرار الإرسال بيستخدم getPeerPublicKeyResult). */
export async function getPeerPublicKey(identityId: string): Promise<string | null> {
  const r = await getPeerPublicKeyResult(identityId);
  return r.status === 'ok' ? r.publicKey : null;
}

/** true لو الهوية دي حساب فريق DARKLINK (السيرفر هو اللي يعرف —
 *  الفريق بيتعرف بالإيميل اللي فيه ‎+team، والتطبيق مبيشوفش الإيميل). */
export async function isTeamIdentity(identityId: string): Promise<boolean> {
  const r = await isTeamIdentityResult(identityId);
  return r.status === 'ok' ? r.isTeam : false;
}

/** نسخة مفرّقة: فشل جلب «ده فريق؟» مش معناه «مش فريق» — القرار
 *  ده بيحدد التشفير من عدمه، فالفشل لازم يبان كفشل. */
export async function isTeamIdentityResult(
  identityId: string,
): Promise<
  | { status: 'ok'; isTeam: boolean }
  | { status: 'error'; serverCode: string | null }
> {
  if (!identityId) return { status: 'ok', isTeam: false };
  if (teamCache.has(identityId)) {
    return { status: 'ok', isTeam: teamCache.get(identityId) ?? false };
  }
  const { data, error } = await withFetchRetry(async () =>
    supabase.rpc('is_team_identity', { p_id: identityId }),
  );
  if (error || typeof data !== 'boolean') {
    return { status: 'error', serverCode: error?.code ?? null };
  }
  teamCache.set(identityId, data);
  return { status: 'ok', isTeam: data };
}

/** الطرف التاني في محادثة (غير هويتي) — null لو فشل الجلب.
 *  بيتنادى على RPC conversation_peer_identity (SECURITY DEFINER)
 *  وبيرجّع معرّف ملف الطرف التاني (هو اللي بيبعت بيه وبيتشفر بيه). */
export async function getConversationPeer(
  conversationId: string,
  myIdentityId: string,
): Promise<string | null> {
  const r = await getConversationPeerResult(conversationId, myIdentityId);
  return r.status === 'ok' ? r.peerId : null;
}

/** نسخة مفرّقة مع إعادة محاولة: خطأ جلب الطرف ≠ مفيش طرف/مفتاح. */
export async function getConversationPeerResult(
  conversationId: string,
  myIdentityId: string,
): Promise<
  | { status: 'ok'; peerId: string }
  | { status: 'absent' }
  | { status: 'error'; serverCode: string | null }
> {
  void myIdentityId;
  const cached = conversationPeerCache.get(conversationId);
  if (cached) return { status: 'ok', peerId: cached };
  const { data, error } = await withFetchRetry(async () =>
    supabase.rpc('conversation_peer_identity', {
      p_conversation: conversationId,
    }),
  );
  if (error) return { status: 'error', serverCode: error.code ?? null };
  const peer = (data as string | null) ?? null;
  // الفشل (خطأ أو null) ما يتخزنش: null مخزّنة كانت بتسمم المحادثة
  // طول عمر التطبيق وكل إرسال بعدها يفشل كأنه مفيش طرف تاني.
  if (!peer) return { status: 'absent' };
  conversationPeerCache.set(conversationId, peer);
  return { status: 'ok', peerId: peer };
}

// ---------------- المفتاح المشترك ----------------

function deriveSecret(rawShared: Uint8Array): Uint8Array {
  // اشتقاق بمجال منفصل: SHA-512(shared || label) وأول 32 بايت مفتاح.
  const label = decodeUTF8(KDF_LABEL);
  const input = new Uint8Array(rawShared.length + label.length);
  input.set(rawShared, 0);
  input.set(label, rawShared.length);
  return nacl.hash(input).slice(0, 32);
}

/**
 * المفتاح المشترك لمحادثة (خاصّي + عامّ الطرف التاني) — null لو الطرف
 * التاني لسه معندوش مفتاح عام أو أنا لسه معنديش زوج مفاتيح.
 * بيتخزن في SecureStore (على الجهاز بس) بعد أول اشتقاق.
 * peerIdentityId: هوية الطرف التاني الفعّالة — لو متبعتتش بتتجاب
 * من المحادثة (RPC). فك الرسايل الواصلة بيبعت sender_id هنا، لأن
 * المرسل هو اللي بيحدد الهوية اللي اتشفر بيها.
 */
export async function getSharedSecret(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId?: string | null,
): Promise<Uint8Array | null> {
  const peerId =
    peerIdentityId ?? (await getConversationPeer(conversationId, myIdentityId));
  if (!peerId) return null;
  const cacheKey = `${conversationId}:${myIdentityId}:${peerId}`;
  const mem = secretCache.get(cacheKey);
  if (mem) return mem;
  try {
    const stored = await secureGet(SECRET_PREFIX + conversationId);
    if (stored) {
      const s = decodeBase64(stored);
      secretCache.set(cacheKey, s);
      return s;
    }
    const mySecretB64 = await secureGet(SK_PREFIX + myIdentityId);
    if (!mySecretB64) return null;
    const peerPub = await getPeerPublicKey(peerId);
    if (!peerPub) return null;
    const raw = nacl.box.before(decodeBase64(peerPub), decodeBase64(mySecretB64));
    const secret = deriveSecret(raw);
    secretCache.set(cacheKey, secret);
    await secureSet(SECRET_PREFIX + conversationId, encodeBase64(secret));
    return secret;
  } catch {
    return null;
  }
}

// ---------------- تشفير/فك النص ----------------

export function isE2EEEnvelopeBody(body: string | null | undefined): boolean {
  if (!body) return false;
  if (!body.startsWith('{"v":1,"n":"')) return false;
  try {
    const parsed = JSON.parse(body) as Partial<E2EEEnvelope>;
    return parsed.v === 1 && typeof parsed.n === 'string' && typeof parsed.c === 'string';
  } catch {
    return false;
  }
}

export function encryptText(secret: Uint8Array, plaintext: string): string | null {
  try {
    return encryptTextV1(secret, plaintext);
  } catch {
    return null;
  }
}

export function decryptText(secret: Uint8Array, body: string): string | null {
  return decryptTextV1(secret, body);
}

// ---------------- تشفير/فك الوسائط ----------------

/** تشفير بايتات ملف قبل الرفع — مفتاح عشوائي جديد لكل ملف. */
export function encryptMediaBytes(bytes: Uint8Array): {
  ciphertext: Uint8Array;
  payload: MediaKeyPayload;
} {
  const key = nacl.randomBytes(32);
  const nonce = nacl.randomBytes(24);
  const ciphertext = nacl.secretbox(bytes, nonce, key);
  return {
    ciphertext,
    payload: { k: encodeBase64(key), n: encodeBase64(nonce) },
  };
}

export function decryptMediaBytes(
  ciphertext: Uint8Array,
  payload: MediaKeyPayload,
): Uint8Array | null {
  try {
    const plain = nacl.secretbox.open(
      ciphertext,
      decodeBase64(payload.n),
      decodeBase64(payload.k),
    );
    return plain ?? null;
  } catch {
    return null;
  }
}

/** فك مفتاح الوسائط من body الرسالة المشفرة — null لو فشل. */
export function mediaKeyFromEnvelope(
  secret: Uint8Array,
  body: string | null,
): MediaKeyPayload | null {
  if (!body) return null;
  const json = decryptText(secret, body);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<MediaKeyPayload>;
    if (typeof parsed.k !== 'string' || typeof parsed.n !== 'string') return null;
    return { k: parsed.k, n: parsed.n };
  } catch {
    return null;
  }
}

// ---------------- حالة تشفير المحادثة ----------------

/**
 * حالة تشفير محادثة 1:1 من وجهة نظر المرسل: مشفرة، ولا شات فريق
 * (مش مشفر بالتصميم — الفريق بيقرا الرسايل من الخادم)، ولا الطرف
 * التاني لسه معندوش مفتاح (فالرسالة هتتبعت نص عادي).
 */
export async function getConversationE2EEState(
  conversationId: string,
  myIdentityId: string,
  peerId: string | null,
): Promise<E2EEChatState> {
  void conversationId;
  if (peerId) {
    const team = await isTeamIdentityResult(peerId);
    if (team.status === 'error') {
      // ما عرفناش ده فريق ولا لأ — ما نخمّنش «معندوش مفتاح»
      return {
        mode: 'no-key',
        peerHasKey: false,
        errorCode: 'fetch_failed',
        serverCode: team.serverCode,
      };
    }
    if (team.isTeam) return { mode: 'team', peerHasKey: false };
  }
  try {
    await ensureMyKeypair(myIdentityId);
  } catch (e) {
    if (e instanceof E2EEError) {
      return { mode: 'no-key', peerHasKey: false, errorCode: e.code, serverCode: e.serverCode };
    }
    return { mode: 'no-key', peerHasKey: false, errorCode: 'encrypt_failed' };
  }
  let myDevice: { deviceId: string; publicKey: string } | null = null;
  try {
    myDevice = await ensureMyDevice(myIdentityId);
  } catch (e) {
    // جهازي ملغي/التخزين فشل/الجلب فشل: حالة واضحة، مش «الطرف معندوش مفتاح»
    if (e instanceof E2EEError) {
      return { mode: 'no-key', peerHasKey: false, errorCode: e.code, serverCode: e.serverCode };
    }
    return { mode: 'no-key', peerHasKey: false, errorCode: 'encrypt_failed' };
  }
  if (!peerId) return { mode: 'no-key', peerHasKey: false, errorCode: 'fetch_failed' };
  try {
    const { keyChanged } = await resolveRecipients(
      myIdentityId,
      peerId,
      myDevice ?? undefined,
    );
    return { mode: 'encrypted', peerHasKey: true, keyChanged };
  } catch (e) {
    if (e instanceof E2EEError) {
      return {
        mode: 'no-key',
        peerHasKey: false,
        errorCode: e.code,
        serverCode: e.serverCode,
      };
    }
    return { mode: 'no-key', peerHasKey: false, errorCode: 'encrypt_failed' };
  }
}


// ---------------- أجهزة مستقلة + ظرف v2 + نسخة احتياطية ----------------
// إصلاح 2026-12-16: كل جهاز له زوج مفاتيحه، وكل رسالة جديدة ظرف v2
// ملفوف للأجهزة النشطة الحالية بس (بلا مفتاح مشترك مخزّن يبوظ مع
// إعادة التثبيت). النسخة الاحتياطية المشفرة بعبارة مرور/كود استرداد
// بتحفظ مفتاح الهوية + مفاتيح الأجهزة على الخادم كنص مشفر بس.

const DEVICE_PREFIX = 'darklink:e2ee:device:';
const RESTORED_PREFIX = 'darklink:e2ee:restored:';
const PEER_FP_PREFIX = 'darklink:e2ee:peerfp:';

interface StoredDevice {
  deviceId: string;
  secret: string; // base64
  label?: string;
}

const memoryDevices = new Map<string, StoredDevice>();

function newDeviceId(): string {
  const bytes = Crypto.getRandomBytes(16);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function loadMyDevice(identityId: string): Promise<StoredDevice | null> {
  const mem = memoryDevices.get(identityId);
  if (mem) return mem;
  const stored = await secureGetResult(DEVICE_PREFIX + identityId);
  if (stored.status === 'error') throw new E2EEError('secure_store_failed');
  const raw = stored.status === 'ok' ? stored.value : null;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredDevice;
    if (parsed.deviceId && parsed.secret) {
      memoryDevices.set(identityId, parsed);
      return parsed;
    }
  } catch {
    // تالف — هيتولّد جهاز جديد
  }
  return null;
}

/** يضمن جهازًا مسجلًا لهذا التثبيت.
 *  - الخاص يتحفظ ويتأكد قبل أي رفع للعام.
 *  - جهاز اتلغى (revoked_at) عمره ما يرجع نشط تلقائيًا: الإلغاء
 *    قرار أمني، وإحياؤه كل جلسة كان بيبطله. بنرمي device_revoked
 *    والمستخدم يسجّل جهاز جديد صراحة من الإعدادات (قرار واجهة).
 *  - سقف أجهزة نشطة لكل هوية عند تسجيل جهاز جديد.
 *  - خطأ جلب حالة الجهاز ≠ الجهاز مش موجود: ما نرفعش أعمى. */
export async function ensureMyDevice(
  identityId: string,
): Promise<{ deviceId: string; publicKey: string }> {
  if (!identityId) throw new E2EEError('no_my_key');
  let device = await loadMyDevice(identityId);
  if (!device) {
    const kp = nacl.box.keyPair();
    device = {
      deviceId: newDeviceId(),
      secret: encodeBase64(kp.secretKey),
      label: Platform.OS,
    };
    const saved = await secureSet(DEVICE_PREFIX + identityId, JSON.stringify(device));
    if (!saved) throw new E2EEError('secure_store_failed');
    memoryDevices.set(identityId, device);
  }
  const publicKey = encodeBase64(
    nacl.box.keyPair.fromSecretKey(decodeBase64(device.secret)).publicKey,
  );
  const sessionKey = `device:${identityId}:${device.deviceId}`;
  if (uploadedPublicKeys.has(sessionKey)) {
    return { deviceId: device.deviceId, publicKey };
  }
  // حالة الجهاز على الخادم أولًا (مع إعادة محاولة) — قبل أي كتابة
  const { data: existingRow, error: fetchError } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_devices')
      .select('device_id, revoked_at')
      .eq('identity_id', identityId)
      .eq('device_id', device.deviceId)
      .maybeSingle(),
  );
  if (fetchError) throw new E2EEError('fetch_failed', fetchError.code ?? null);
  const existing = existingRow as { revoked_at: string | null } | null;
  if (existing?.revoked_at) {
    // ملغي: ما نلمسش الصف، ما نسجلش بديل تلقائيًا (موبايل مسروق
    // كان هيرجع يسجل نفسه ويفك الرسايل الجديدة)
    throw new E2EEError('device_revoked');
  }
  if (!existing) {
    // جهاز جديد على الخادم: سقف الأجهزة النشطة
    const active = await fetchActiveDevices(identityId);
    if (active.length >= MAX_ACTIVE_DEVICES_PER_IDENTITY) {
      throw new E2EEError('too_many_devices');
    }
    const { error } = await supabase.from('e2ee_devices').insert({
      identity_id: identityId,
      device_id: device.deviceId,
      public_key: publicKey,
      label: device.label ?? Platform.OS,
      last_seen_at: new Date().toISOString(),
      revoked_at: null,
    });
    if (error) {
      // سباق تسجيل مزدوج: الصف ظهر بين الجلب والإدخال — اتأكد إنه
      // مش ملغي قبل ما نعتبر نفسنا مسجلين
      const { data: raced } = await supabase
        .from('e2ee_devices')
        .select('revoked_at')
        .eq('identity_id', identityId)
        .eq('device_id', device.deviceId)
        .maybeSingle();
      const racedRow = raced as { revoked_at: string | null } | null;
      if (!racedRow) throw new E2EEError('fetch_failed', error.code ?? null);
      if (racedRow.revoked_at) throw new E2EEError('device_revoked');
    }
  } else {
    // موجود ونشط: تحديث آخر ظهور/المفتاح بشرط لسه مش ملغي —
    // revoked_at عمره ما بيتصفّر من هنا
    const { data: updated, error } = await supabase
      .from('e2ee_devices')
      .update({
        public_key: publicKey,
        label: device.label ?? Platform.OS,
        last_seen_at: new Date().toISOString(),
      })
      .eq('identity_id', identityId)
      .eq('device_id', device.deviceId)
      .is('revoked_at', null)
      .select('device_id');
    if (error) throw new E2EEError('fetch_failed', error.code ?? null);
    if (!updated || (updated as unknown[]).length === 0) {
      throw new E2EEError('device_revoked');
    }
  }
  uploadedPublicKeys.add(sessionKey);
  return { deviceId: device.deviceId, publicKey };
}

async function loadRestoredDevices(identityId: string): Promise<StoredDevice[]> {
  const raw = await secureGet(RESTORED_PREFIX + identityId);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as StoredDevice[];
    return Array.isArray(parsed) ? parsed.filter((d) => d.deviceId && d.secret) : [];
  } catch {
    return [];
  }
}

/** كل المفاتيح الخاصة اللي أقدر أفك بيها: جهازي + المستردة + الهوية. */
export async function getMyDecryptKeys(
  identityId: string,
): Promise<Map<string, Uint8Array>> {
  const keys = new Map<string, Uint8Array>();
  // خطأ تخزين هنا = فك فاشل واضح للرسالة، مش سقوط قائمة الرسايل
  const device = await loadMyDevice(identityId).catch(() => null);
  if (device) keys.set(device.deviceId, decodeBase64(device.secret));
  for (const d of await loadRestoredDevices(identityId)) {
    keys.set(d.deviceId, decodeBase64(d.secret));
  }
  const identitySecret = await secureGet(SK_PREFIX + identityId);
  if (identitySecret) {
    keys.set(`legacy:${identityId}`, decodeBase64(identitySecret));
  }
  return keys;
}

export interface E2EEDeviceRow {
  device_id: string;
  public_key: string;
  label: string | null;
  created_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

export async function fetchActiveDevices(
  identityId: string,
): Promise<E2EEDeviceRow[]> {
  const { data, error } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_devices')
      .select('device_id, public_key, label, created_at, last_seen_at, revoked_at')
      .eq('identity_id', identityId)
      .is('revoked_at', null)
      .order('last_seen_at', { ascending: false }),
  );
  // خطأ الجلب يبان كخطأ جلب بكود الخادم — مش «مفيش أجهزة/مفتاح»
  if (error) throw new E2EEError('fetch_failed', error.code ?? null);
  return (data ?? []) as E2EEDeviceRow[];
}

/**
 * مستلمو رسالة جديدة: أجهزة الطرف النشطة (طازجة من الخادم) + أجهزتي
 * النشطة. لو الطرف لسه بلا أجهزة مسجلة بس عنده مفتاح هوية قديم،
 * المستلم هو مدخل legacy. لو مفيش أي مفتاح للطرف: E2EEError —
 * فشل واضح، عمرنا ما نرجع لنص عادي بصمت.
 * كمان بيكشف تغيّر مجموعة مفاتيح الطرف عن آخر مرة (keyChanged).
 */
export async function resolveRecipients(
  myIdentityId: string,
  peerId: string,
  currentDevice?: E2EERecipient,
): Promise<{
  recipients: E2EERecipient[];
  keyChanged: boolean;
  /** الطرف على نسخة قديمة: مفيش أجهزة مسجلة، مفتاح هوية بس.
   *  الإرسال له لازم يبقى ظرف v1 (اللي نسخته تعرف تفكه)، مش v2. */
  peerLegacyOnly: boolean;
  peerLegacyPublicKey: string | null;
}> {
  const [peerDevices, myDevices] = await Promise.all([
    fetchActiveDevices(peerId),
    fetchActiveDevices(myIdentityId),
  ]);
  const peerRecipients: E2EERecipient[] = peerDevices.map((d) => ({
    deviceId: d.device_id,
    publicKey: d.public_key,
  }));
  // سقف مستقبلين: أحدث أجهزة نشطة بس (القائمة مرتبة last_seen)
  const cappedPeer = peerRecipients.slice(0, MAX_ACTIVE_DEVICES_PER_IDENTITY);
  peerRecipients.length = 0;
  peerRecipients.push(...cappedPeer);
  let peerLegacyPublicKey: string | null = null;
  if (peerRecipients.length === 0) {
    const legacy = await getPeerPublicKeyResult(peerId);
    if (legacy.status === 'error') {
      // عنده مفتاح قديم ولا لأ؟ ما عرفناش — ده خطأ جلب مش غياب مفتاح
      throw new E2EEError('fetch_failed', legacy.serverCode);
    }
    peerLegacyPublicKey = legacy.status === 'ok' ? legacy.publicKey : null;
    if (peerLegacyPublicKey) {
      peerRecipients.push({
        deviceId: `legacy:${peerId}`,
        publicKey: peerLegacyPublicKey,
      });
    }
  }
  if (peerRecipients.length === 0) throw new E2EEError('no_peer_key');
  const peerLegacyOnly = peerLegacyPublicKey !== null;

  const fingerprint = deviceSetFingerprint(peerRecipients);
  const fpKey = PEER_FP_PREFIX + peerId;
  const previous = await secureGet(fpKey);
  const keyChanged = previous !== null && previous !== fingerprint;
  if (previous !== fingerprint) await secureSet(fpKey, fingerprint);

  const mine: E2EERecipient[] = myDevices
    .slice(0, MAX_ACTIVE_DEVICES_PER_IDENTITY)
    .map((d) => ({
      deviceId: d.device_id,
      publicKey: d.public_key,
    }));
  const seen = new Set<string>();
  let recipients = [...peerRecipients, ...mine].filter((r) => {
    if (seen.has(r.deviceId)) return false;
    seen.add(r.deviceId);
    return true;
  });
  // جهازي الحالي دائمًا مستلم — من الجهاز نفسه مش من قائمة الخادم
  // (اللي ممكن ترجع ناقصة لو الرفع فشل أو الجهاز اتلغى من مكان تاني)،
  // وإلا رسالتي أنا ما تتفكش عندي وتظهر كأنها مش قادرة تتقرا.
  if (currentDevice) recipients = withCurrentDevice(recipients, currentDevice);
  return { recipients, keyChanged, peerLegacyOnly, peerLegacyPublicKey };
}

/** تشفير نص لمحادثة بظرف v2 — بيرمي E2EEError عند أي فشل. */
export async function encryptForPeer(
  myIdentityId: string,
  peerId: string,
  plaintext: string,
  /** ربط الظرف بالمحادثة/المرسل — يمنع نقله لمحادثة تانية */
  conversationId?: string,
): Promise<{ body: string; keyChanged: boolean; encVersion: 1 | 2 }> {
  const ctx: E2EEEnvelopeContext = { conversationId, senderId: myIdentityId };
  await ensureMyKeypair(myIdentityId);
  const myDevice = await ensureMyDevice(myIdentityId);
  const { recipients, keyChanged, peerLegacyOnly, peerLegacyPublicKey } =
    await resolveRecipients(myIdentityId, peerId, myDevice);
  const device = await loadMyDevice(myIdentityId);
  if (!device) throw new E2EEError('no_my_key');
  try {
    if (peerLegacyOnly && peerLegacyPublicKey) {
      // توافق النسخة القديمة: الطرف معندوش أجهزة (نسخته قبل v2)،
      // فالظرف v2 كان هيظهر عنده كنص مشفر خام. بنبعت ظرف v1
      // بالمفتاح المشترك المشتق من مفتاحي الهوية — نفس اللي نسخته
      // بتفك بيه، وأنا أفكه بنفس الاشتقاق. أول ما يحدّث ويسجل
      // جهاز، الإرسال اللي بعده يبقى v2 تلقائيًا.
      const identitySecret = await secureGet(SK_PREFIX + myIdentityId);
      if (!identitySecret) throw new E2EEError('no_my_key');
      const secret = deriveLegacySecret(
        peerLegacyPublicKey,
        decodeBase64(identitySecret),
      );
      return { body: encryptTextV1(secret, plaintext, ctx), keyChanged, encVersion: 1 };
    }
    const body = encryptTextV2(
      decodeBase64(device.secret),
      myDevice.publicKey,
      recipients,
      plaintext,
      ctx,
    );
    return { body, keyChanged, encVersion: 2 };
  } catch (e) {
    if (e instanceof E2EEError) throw e;
    throw new E2EEError('encrypt_failed');
  }
}

/**
 * فك جسم رسالة مشفرة (v2 بأجهزة، أو v1 قديمة بالمفتاح المشترك
 * المخزّن/المشتق من مفتاح الطرف الحالي). null = فشل واضح للواجهة.
 */
export async function decryptEnvelope(
  body: string,
  myIdentityId: string,
  conversationId?: string,
  peerId?: string | null,
  /** مرسل الرسالة الفعلي لربط الظرف — الافتراضي: peerId أو أنا */
  senderId?: string | null,
): Promise<string | null> {
  const version = envelopeVersion(body);
  const ctx: E2EEEnvelopeContext = {
    conversationId,
    senderId: senderId ?? peerId ?? myIdentityId,
  };
  if (version === 2) {
    return decryptTextV2(await getMyDecryptKeys(myIdentityId), body, ctx);
  }
  if (version === 1) {
    if (conversationId) {
      const stored = await secureGet(SECRET_PREFIX + conversationId);
      if (stored) {
        const plain = decryptTextV1(decodeBase64(stored), body, ctx);
        if (plain !== null) return plain;
      }
    }
    // رسالتي أنا (v1 لطرف قديم): peerId مبيتبعتش من الشاشة، فبنجيب
    // الطرف من المحادثة عشان نشتق نفس المفتاح المشترك ونفكها عندي.
    const effectivePeerId =
      peerId ??
      (conversationId
        ? await getConversationPeer(conversationId, myIdentityId)
        : null);
    const identitySecret = await secureGet(SK_PREFIX + myIdentityId);
    if (identitySecret && effectivePeerId) {
      const peerPub = await getPeerPublicKey(effectivePeerId);
      if (peerPub) {
        const secret = deriveLegacySecret(peerPub, decodeBase64(identitySecret));
        return decryptTextV1(secret, body, ctx);
      }
    }
    return null;
  }
  return null;
}

// ---------------- النسخة الاحتياطية + الأجهزة (إعدادات) ----------------

export async function hasKeyBackup(identityId: string): Promise<boolean> {
  const { data, error } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_key_backup')
      .select('identity_id')
      .eq('identity_id', identityId)
      .maybeSingle(),
  );
  if (error) throw new E2EEError('fetch_failed', error.code ?? null);
  return !!data;
}

/** إنشاء/تحديث النسخة الاحتياطية المشفرة بعبارة مرور أو كود استرداد. */
export async function createKeyBackup(
  identityId: string,
  passphrase: string,
): Promise<void> {
  await ensureMyKeypair(identityId);
  await ensureMyDevice(identityId);
  const device = await loadMyDevice(identityId);
  const restored = await loadRestoredDevices(identityId);
  const devices: E2EEBackupPayload['devices'] = [];
  if (device) {
    devices.push({ deviceId: device.deviceId, secret: device.secret, label: device.label });
  }
  for (const d of restored) {
    if (!devices.some((x) => x.deviceId === d.deviceId)) {
      devices.push({ deviceId: d.deviceId, secret: d.secret, label: d.label });
    }
  }
  const identityStored = await secureGetResult(SK_PREFIX + identityId);
  if (identityStored.status === 'error') {
    throw new E2EEError('secure_store_failed');
  }
  const payload: E2EEBackupPayload = {
    v: 1,
    identitySecret: identityStored.status === 'ok' ? identityStored.value : null,
    devices,
  };
  if (!payload.identitySecret && payload.devices.length === 0) {
    // نسخة فاضية فوق نسخة سليمة = تدمير الاسترداد بخطأ واحد
    throw new E2EEError('no_my_key');
  }
  // اتأكد إن الخادم بيرد قبل الكتابة فوق النسخة الحالية: خطأ جلب
  // هنا بيوقف العملية والنسخة القديمة بتفضل زي ما هي.
  // (إصدارات متعددة للنسخة محتاجة تغيير خادم — موثّق كقرار.)
  const { error: probeError } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_key_backup')
      .select('identity_id')
      .eq('identity_id', identityId)
      .maybeSingle(),
  );
  if (probeError) throw new E2EEError('fetch_failed', probeError.code ?? null);
  const blob = encryptBackup(passphrase, payload);
  const { error } = await supabase.from('e2ee_key_backup').upsert({
    identity_id: identityId,
    salt: blob.salt,
    nonce: blob.nonce,
    ciphertext: blob.ciphertext,
    kdf_iterations: blob.iterations,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

/**
 * استرداد المفاتيح من النسخة الاحتياطية. false = عبارة مرور غلط أو
 * مفيش نسخة. الأجهزة المستردة بتتسجل من جديد وبتتفك بيها الرسايل
 * القديمة؛ الجهاز الحالي بيبقى هو الأساسي للإرسال.
 */
export async function restoreKeyBackup(
  identityId: string,
  passphrase: string,
): Promise<boolean> {
  const { data, error: fetchError } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_key_backup')
      .select('salt, nonce, ciphertext, kdf_iterations')
      .eq('identity_id', identityId)
      .maybeSingle(),
  );
  // خطأ جلب ≠ مفيش نسخة/كلمة سر غلط — يبان كخطأ جلب
  if (fetchError) throw new E2EEError('fetch_failed', fetchError.code ?? null);
  if (!data) return false;
  const row = data as {
    salt: string;
    nonce: string;
    ciphertext: string;
    kdf_iterations: number;
  };
  const payload = decryptBackup(passphrase, {
    salt: row.salt,
    nonce: row.nonce,
    ciphertext: row.ciphertext,
    iterations: row.kdf_iterations,
  });
  if (!payload) return false;
  const current = await loadMyDevice(identityId).catch(() => null);
  const restored: StoredDevice[] = payload.devices
    .filter((d) => d.deviceId !== current?.deviceId)
    .map((d) => ({ deviceId: d.deviceId, secret: d.secret, label: d.label }));
  // الحفظ المحلي الموثّق الأول كله، وبعدين أي رفع للخادم:
  // فشل حفظ في النص ما يسيبش عام مرفوع بلا خاص، ولا يدمرش
  // قائمة المستردة الحالية بنص عملية.
  if (restored.length > 0) {
    const savedRestored = await secureSet(
      RESTORED_PREFIX + identityId,
      JSON.stringify(restored),
    );
    if (!savedRestored) throw new E2EEError('secure_store_failed');
  }
  if (payload.identitySecret) {
    const savedIdentity = await secureSet(SK_PREFIX + identityId, payload.identitySecret);
    if (!savedIdentity) throw new E2EEError('secure_store_failed');
    const pub = encodeBase64(
      nacl.box.keyPair.fromSecretKey(decodeBase64(payload.identitySecret)).publicKey,
    );
    await supabase
      .from('e2ee_keys')
      .upsert({ identity_id: identityId, public_key: pub });
  }
  // إعادة تسجيل الأجهزة المستردة: الملغي يفضل ملغي (سرّه المحلي
  // بيفك القديم بس)، والسقف بيتحترم، وخطأ جلب جهاز بيعدّيه
  // بدل ما يصحّيه أعمى.
  let activeCount = -1;
  for (const d of payload.devices) {
    const { data: rowData, error: rowError } = await withFetchRetry(async () =>
      supabase
        .from('e2ee_devices')
        .select('revoked_at')
        .eq('identity_id', identityId)
        .eq('device_id', d.deviceId)
        .maybeSingle(),
    );
    if (rowError) continue;
    const existing = rowData as { revoked_at: string | null } | null;
    if (existing?.revoked_at) continue;
    if (!existing) {
      if (activeCount < 0) {
        activeCount = (await fetchActiveDevices(identityId).catch(() => [])).length;
      }
      if (activeCount >= MAX_ACTIVE_DEVICES_PER_IDENTITY) continue;
      activeCount += 1;
    }
    const pub = encodeBase64(
      nacl.box.keyPair.fromSecretKey(decodeBase64(d.secret)).publicKey,
    );
    if (existing) {
      await supabase
        .from('e2ee_devices')
        .update({ public_key: pub, last_seen_at: new Date().toISOString() })
        .eq('identity_id', identityId)
        .eq('device_id', d.deviceId)
        .is('revoked_at', null);
    } else {
      await supabase.from('e2ee_devices').insert({
        identity_id: identityId,
        device_id: d.deviceId,
        public_key: pub,
        label: d.label ?? null,
        last_seen_at: new Date().toISOString(),
        revoked_at: null,
      });
    }
  }
  secretCache.clear();
  uploadedPublicKeys.delete(identityId);
  return true;
}

export async function listMyDevices(
  identityId: string,
): Promise<(E2EEDeviceRow & { isCurrent: boolean })[]> {
  const current = await loadMyDevice(identityId).catch(() => null);
  const { data, error } = await withFetchRetry(async () =>
    supabase
      .from('e2ee_devices')
      .select('device_id, public_key, label, created_at, last_seen_at, revoked_at')
      .eq('identity_id', identityId)
      .order('created_at', { ascending: true }),
  );
  if (error) throw new E2EEError('fetch_failed', error.code ?? null);
  return ((data ?? []) as E2EEDeviceRow[]).map((d) => ({
    ...d,
    isCurrent: d.device_id === current?.deviceId,
  }));
}

/** إلغاء جهاز: الرسايل الجديدة ما تتلفّش ليه تاني. */
export async function revokeDevice(
  identityId: string,
  deviceId: string,
): Promise<void> {
  const { error } = await supabase
    .from('e2ee_devices')
    .update({ revoked_at: new Date().toISOString() })
    .eq('identity_id', identityId)
    .eq('device_id', deviceId);
  if (error) throw new Error(error.message);
  // الجلسة دي لازم تعيد فحص الإلغاء بدل اعتبار الجهاز مسجل
  uploadedPublicKeys.delete(`device:${identityId}:${deviceId}`);
}

// ---------------- كاش ملفات الوسائط المفكوكة ----------------
// ملفات مفكوكة = نص عادي على القرص، فعمرها محدود: ٢٤ ساعة ثم
// تتمسح وتتفك من جديد عند الحاجة (المشفر الأصلي على الخادم).
// المسح بيحصل عند الكتابة/الوصول وبمسح دوري للمجلد، وكلها عند
// تسجيل الخروج (clearDecryptedMediaCache).

export const DECRYPTED_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;

const decryptedBlobUrls = new Map<string, { url: string; at: number }>();
let lastDecryptedSweep = 0;

function decryptedCacheFile(messageId: string, ext: string): File {
  // معرّف الرسالة بس اسم ملف — أي رموز مسار تتشال احتياطًا
  const safe = messageId.replace(/[^A-Za-z0-9_-]/g, '_');
  const safeExt = ext.replace(/[^A-Za-z0-9]/g, '') || 'bin';
  return new File(Paths.cache, 'e2ee', `${safe}.${safeExt}`);
}

/** مسح المفكوك المنتهي (ملفات + Blob URLs) — خفيف ومخنوق زمنيًا. */
export async function purgeExpiredDecryptedMedia(
  force = false,
): Promise<void> {
  const now = Date.now();
  if (!force && now - lastDecryptedSweep < 10 * 60 * 1000) return;
  lastDecryptedSweep = now;
  for (const [id, entry] of decryptedBlobUrls) {
    if (now - entry.at > DECRYPTED_MEDIA_TTL_MS) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // التجاهل آمن
      }
      decryptedBlobUrls.delete(id);
    }
  }
  if (Platform.OS === 'web') return;
  try {
    const dir = new Directory(Paths.cache, 'e2ee');
    if (!dir.exists) return;
    for (const entry of dir.list()) {
      try {
        const modified = (entry as File).modificationTime;
        // بلا وقت تعديل معروف: ما نمسحش أعمى، الوصول الفردي بيحسم
        if (modified && now - modified > DECRYPTED_MEDIA_TTL_MS) entry.delete();
      } catch {
        // ملف واحد فشل مسحه ما يوقفش الباقي
      }
    }
  } catch {
    // التجاهل آمن — ملفات الكاش هتتمسح مع الكاش
  }
}

/** مسح كل ملفات الوسائط المفكوكة (نص عادي على القرص) — عند تسجيل الخروج. */
export async function clearDecryptedMediaCache(): Promise<void> {
  for (const entry of decryptedBlobUrls.values()) {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // التجاهل آمن
    }
  }
  decryptedBlobUrls.clear();
  if (Platform.OS === 'web') return;
  try {
    const dir = new Directory(Paths.cache, 'e2ee');
    if (dir.exists) dir.delete();
  } catch {
    // التجاهل آمن — ملفات الكاش هتتمسح مع الكاش
  }
}

/**
 * كتابة بايتات مفكوكة لملف كاش (native) أو Blob URL (web) —
 * بيرجع الـ uri اللي يتعرض/يتشغل منه، أو null لو فشل.
 * ملف منتهي العمر بيتمسح ويتكتب من جديد بدل ما يعيش للأبد.
 */
export async function writeDecryptedFile(
  messageId: string,
  ext: string,
  bytes: Uint8Array,
): Promise<string | null> {
  try {
    void purgeExpiredDecryptedMedia();
    if (Platform.OS === 'web') {
      const cached = decryptedBlobUrls.get(messageId);
      if (cached && Date.now() - cached.at <= DECRYPTED_MEDIA_TTL_MS) {
        return cached.url;
      }
      if (cached) {
        try {
          URL.revokeObjectURL(cached.url);
        } catch {
          // التجاهل آمن
        }
      }
      const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart]));
      decryptedBlobUrls.set(messageId, { url, at: Date.now() });
      return url;
    }
    const file = decryptedCacheFile(messageId, ext);
    if (file.exists && (file.size ?? 0) > 0) {
      const modified = file.modificationTime;
      if (modified && Date.now() - modified > DECRYPTED_MEDIA_TTL_MS) {
        try {
          file.delete();
        } catch {
          return null;
        }
      } else {
        return file.uri;
      }
    }
    try {
      file.parentDirectory.create();
    } catch {
      // المجلد موجود أصلًا
    }
    const writer = file.writableStream().getWriter();
    await writer.write(bytes as unknown as Uint8Array<ArrayBufferLike>);
    await writer.close();
    return file.uri;
  } catch {
    return null;
  }
}
