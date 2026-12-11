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
import { decodeBase64, encodeBase64, encodeUTF8, decodeUTF8 } from 'tweetnacl-util';
import { supabase } from './supabase';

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
}

export type E2EEChatMode =
  | 'encrypted'
  | 'team'
  | 'no-key'
  /** الطرف التاني عنده مفتاح بس المفتاح المشترك مش بيشتق عندي
   *  (مفتاح خاص مفقود/تالف أو العام المنشور مش مطابق) — اللافتة
   *  لازم تقول كده صراحة بدل ما تدّعي «مشفرة» (item 56). */
  | 'broken';

export interface E2EEChatState {
  mode: E2EEChatMode;
  /** الطرف التاني عنده مفتاح عام ولا لسه */
  peerHasKey: boolean;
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
}

async function secureGet(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return null;
    return await SecureStore.getItemAsync(key);
  } catch (e) {
    // (item 56) فشل قراءة التخزين الآمن كان بيتبلع في صمت فالسبب
    // الحقيقي لفشل التشفير ماكانش بيظهر أبدًا — سجّله في التشخيص.
    recordE2EEDiagnostic(`secureGet failed: ${key}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

async function secureSet(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') return;
    await SecureStore.setItemAsync(key, value);
  } catch (e) {
    // (item 56) زي اللي فوق: فشل الحفظ لازم يتسجّل — مفتاح خاص
    // متحفظش معناه إن التشفير هيفضل مكسور بعد إعادة التشغيل.
    recordE2EEDiagnostic(`secureSet failed: ${key}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** حفظ مُتحقَّق منه (البند 22): بيكتب وبعدين يقرا من التخزين الآمن
 *  ويقارن — لأن secureSet بيبلع الفشل في صمت، والإصلاح كان بينشر
 *  مفتاح عام جديد من غير ما يتأكد إن الخاص الجديد اتحفظ فعلًا،
 *  فالمفتاح العام المنشور مبيتطابقش مع الخاص المحفوظ أبدًا
 *  والإصلاح مبيتقاربش. بيرجع false لو الكتابة ماوصلتش. */
async function secureSetVerified(key: string, value: string): Promise<boolean> {
  await secureSet(key, value);
  const back = await secureGet(key);
  if (back !== value) {
    recordE2EEDiagnostic(`secureSet verification failed: ${key} (read-back mismatch)`);
    return false;
  }
  return true;
}

/** تحقق إن المفتاح العام المنشور على الخادم هو المتوقع بالظبط
 *  (البند 22): بيقرا الصف من الخادم متجاوزًا الكاش ويقارن —
 *  الـ upsert لوحده مش دليل إن النشر وصل (RLS/شبكة). */
async function verifyPublishedKey(identityId: string, expectedPub: string): Promise<boolean> {
  peerKeyCache.delete(identityId);
  const published = await getPeerPublicKey(identityId);
  if (published !== expectedPub) {
    recordE2EEDiagnostic(
      `published key verification failed for ${identityId} (read-back != expected)`,
    );
    return false;
  }
  return true;
}

/** آخر تشخيص E2EE (سبب فشل التخزين الآمن/الاشتقاق) — للسجلات بس،
 *  عمره ما بيحتوي مادة مفاتيح (أسماء مفاتيح ورسايل خطأ بس). */
let lastE2EEDiagnostic: string | null = null;

function recordE2EEDiagnostic(msg: string): void {
  lastE2EEDiagnostic = msg;
  console.warn('[e2ee]', msg);
}

/** آخر تشخيص مسجّل (null لو مفيش فشل متسجّل في الجلسة دي). */
export function getLastE2EEDiagnostic(): string | null {
  return lastE2EEDiagnostic;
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
 * (البند 22): المفتاح الجديد مبيتنشرش إلا بعد ما يتأكد إن الخاص
 * اتحفظ فعلًا (قراءة راجعة) وإن العام وصل الخادم (قراءة راجعة) —
 * نشر من غير تحقق كان بيخلّي الإصلاح يدور في حلقة مفرغة.
 */
export async function ensureMyKeypair(identityId: string): Promise<string | null> {
  if (!identityId) return null;
  try {
    const existing = await getMyPublicKey(identityId);
    if (existing) {
      // المفتاح العام لازم يبقى على الخادم برضه (ممكن يكون اتولّد
      // قبل ما يترفع لو الرفع فشل قبل كده) — upsert مرة واحدة لكل
      // جلسة، مش مع كل استدعاء (الإرسال بينده ensure كتير).
      // النشر هنا بيتحقق منه؛ لو فشل، الهوية متتسجلش كمرفوعة
      // عشان المحاولة الجاية تعيده (مش "الرفع هيتعاد" على أمل).
      if (!uploadedPublicKeys.has(identityId)) {
        const { error } = await supabase
          .from('e2ee_keys')
          .upsert({ identity_id: identityId, public_key: existing });
        if (!error && (await verifyPublishedKey(identityId, existing))) {
          uploadedPublicKeys.add(identityId);
        } else {
          recordE2EEDiagnostic(
            `publish of existing public key unverified for ${identityId}`,
          );
        }
      }
      return existing;
    }
    const kp = nacl.box.keyPair();
    const pub = encodeBase64(kp.publicKey);
    // الخاص لازم يتحفظ الأول — من غيره العام المنشور مالوش لازمة
    // والطرف التاني مش هيفك حاجة.
    const stored = await secureSetVerified(SK_PREFIX + identityId, encodeBase64(kp.secretKey));
    if (!stored) {
      recordE2EEDiagnostic(`new private key did not persist for ${identityId}; not publishing`);
      return null;
    }
    const { error } = await supabase
      .from('e2ee_keys')
      .upsert({ identity_id: identityId, public_key: pub });
    if (error) {
      recordE2EEDiagnostic(`public key publish failed for ${identityId}: ${error.message}`);
      return null;
    }
    if (!(await verifyPublishedKey(identityId, pub))) return null;
    uploadedPublicKeys.add(identityId);
    return pub;
  } catch {
    return null;
  }
}

/** المفتاح العام لطرف تاني (من جدول e2ee_keys) — null لو لسه معندوش. */
export async function getPeerPublicKey(identityId: string): Promise<string | null> {
  if (!identityId) return null;
  if (peerKeyCache.has(identityId)) return peerKeyCache.get(identityId) ?? null;
  try {
    const { data } = await supabase
      .from('e2ee_keys')
      .select('public_key')
      .eq('identity_id', identityId)
      .maybeSingle();
    const pub = (data as { public_key?: string } | null)?.public_key ?? null;
    peerKeyCache.set(identityId, pub);
    return pub;
  } catch {
    return null;
  }
}

/** true لو الهوية دي حساب فريق DARKLINK (السيرفر هو اللي يعرف —
 *  الفريق بيتعرف بالإيميل اللي فيه ‎+team، والتطبيق مبيشوفش الإيميل). */
export async function isTeamIdentity(identityId: string): Promise<boolean> {
  if (!identityId) return false;
  if (teamCache.has(identityId)) return teamCache.get(identityId) ?? false;
  try {
    const { data } = await supabase.rpc('is_team_identity', { p_id: identityId });
    const v = data === true;
    teamCache.set(identityId, v);
    return v;
  } catch {
    return false;
  }
}

/** الطرف التاني في محادثة (غير هويتي) — null لو فشل الجلب.
 *  بيتنادى على RPC conversation_peer_identity (SECURITY DEFINER)
 *  وبيرجّع معرّف ملف الطرف التاني (هو اللي بيبعت بيه وبيتشفر بيه). */
export async function getConversationPeer(
  conversationId: string,
  myIdentityId: string,
): Promise<string | null> {
  const cached = conversationPeerCache.get(conversationId);
  if (cached !== undefined) return cached;
  try {
    const { data } = await supabase.rpc('conversation_peer_identity', {
      p_conversation: conversationId,
    });
    const peer = (data as string | null) ?? null;
    conversationPeerCache.set(conversationId, peer);
    return peer;
  } catch {
    return null;
  }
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
    // فهرس المحادثات اللي ليها مفتاح مخزّن — التدوير بيمسحهم
    void secretIndexAdd(conversationId);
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

/** تشفير نص بالمفتاح المشترك — بيرجع الظرف JSON (أو null لو فشل). */
export function encryptText(secret: Uint8Array, plaintext: string): string | null {
  try {
    const nonce = nacl.randomBytes(24);
    const cipher = nacl.box.after(decodeUTF8(plaintext), nonce, secret);
    const env: E2EEEnvelope = {
      v: 1,
      n: encodeBase64(nonce),
      c: encodeBase64(cipher),
    };
    return JSON.stringify(env);
  } catch {
    return null;
  }
}

/** فك ظرف — null لو الظرف مش سليم أو الـ tag فشل (رسالة تالفة/مفتاح غلط). */
export function decryptText(secret: Uint8Array, body: string): string | null {
  try {
    const parsed = JSON.parse(body) as E2EEEnvelope;
    if (parsed.v !== 1 || !parsed.n || !parsed.c) return null;
    const plain = nacl.box.open.after(
      decodeBase64(parsed.c),
      decodeBase64(parsed.n),
      secret,
    );
    if (!plain) return null;
    return encodeUTF8(plain);
  } catch {
    return null;
  }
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
 *
 * (item 56) «مشفرة» بتتقال بس لو المفتاح المشترك بيشتق فعلًا
 * والمفتاح العام المنشور مطابق للمفتاح الخاص المحلي — لو أي شرط
 * منهم فشل، الوضع 'broken' مش 'encrypted'، فاللافتة عمرها ما
 * تدّعي تشفير والرسايل في الحقيقة مبتتشفرش. المطابقة بتتفحص
 * بس لما قيمة منشورة ترجع من الخادم (null = مش قادر أتحقق،
 * غالبًا أوفلاين — فمبنزلّش الوضع على أساسه).
 */
export async function getConversationE2EEState(
  conversationId: string,
  myIdentityId: string,
  peerId: string | null,
): Promise<E2EEChatState> {
  if (peerId && (await isTeamIdentity(peerId))) {
    return { mode: 'team', peerHasKey: false };
  }
  await ensureMyKeypair(myIdentityId);
  const peerHasKey = peerId ? (await getPeerPublicKey(peerId)) !== null : false;
  if (!peerHasKey) return { mode: 'no-key', peerHasKey: false };
  const secret = await getSharedSecret(conversationId, myIdentityId, peerId);
  if (!secret) {
    recordE2EEDiagnostic(
      `shared secret not derivable for conversation ${conversationId} (peer has key)`,
    );
    return { mode: 'broken', peerHasKey: true };
  }
  try {
    const myPub = await getMyPublicKey(myIdentityId);
    const published = await getPeerPublicKey(myIdentityId);
    // (البند 22): المفتاح العام لازم يكون منشور ومطابق — غيابه
    // معناه الطرف التاني مبيقدرش يفك رسايلي، فدي حالة كسر.
    if (myPub && (!published || myPub !== published)) {
      recordE2EEDiagnostic(
        published
          ? `published public key mismatch for ${myIdentityId} (local key != e2ee_keys row)`
          : `my public key is not published for ${myIdentityId}`,
      );
      return { mode: 'broken', peerHasKey: true };
    }
  } catch {
    // مش قادر أتحقق من المطابقة — متزلّش الوضع على أساسه
  }
  return { mode: 'encrypted', peerHasKey: true };
}

// ---------------- فحص صحة المفاتيح + الإصلاح (item 56) ----------------

/** نتيجة فحص صحة مفاتيح محادثة — السبب الحقيقي لفشل التشفير. */
export type E2EEKeyHealthStatus =
  | 'ok'
  | 'no-peer'
  | 'team'
  | 'no-peer-key'
  | 'no-private-key'
  | 'corrupt-private-key'
  | 'public-key-mismatch'
  | 'secret-unavailable';

export interface E2EEKeyHealth {
  ok: boolean;
  status: E2EEKeyHealthStatus;
  /** تشخيص قصير بالإنجليزي للسجلات (مش للمستخدم) */
  detail: string;
  secret: Uint8Array | null;
}

function health(
  status: E2EEKeyHealthStatus,
  detail: string,
  secret: Uint8Array | null = null,
): E2EEKeyHealth {
  return { ok: status === 'ok', status, detail, secret };
}

/**
 * فحص صحة مفاتيح محادثة 1:1 (item 56) — بالترتيب:
 * (أ) المفتاح الخاص موجود في SecureStore،
 * (ب) العام المشتق منه مطابق لصف e2ee_keys المنشور،
 * (ج) المفتاح المشترك بيشتق للمحادثة.
 * الفشل في أي خطوة بيتسجّل في التشخيص (recordE2EEDiagnostic) بدل
 * ما يتبلع في صمت. الفريق / الطرف من غير مفتاح / الطرف مش معروف
 * حالات نص عادي بالتصميم مش فشل — المتصل يفرّق بينهم بالـ status.
 */
export async function checkE2EEKeyHealth(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId?: string | null,
): Promise<E2EEKeyHealth> {
  const peerId =
    peerIdentityId ?? (await getConversationPeer(conversationId, myIdentityId));
  if (!peerId) {
    return health('no-peer', 'peer identity unknown (conversation_peer_identity returned null)');
  }
  if (await isTeamIdentity(peerId)) {
    return health('team', 'team chat is plaintext by design');
  }
  const peerPub = await getPeerPublicKey(peerId);
  if (!peerPub) {
    return health('no-peer-key', 'peer has no public key yet');
  }
  const mySecretB64 = await secureGet(SK_PREFIX + myIdentityId);
  if (!mySecretB64) {
    const d = `no private key in SecureStore for ${myIdentityId}`;
    recordE2EEDiagnostic(d);
    return health('no-private-key', d);
  }
  let myPub: string;
  try {
    const kp = nacl.box.keyPair.fromSecretKey(decodeBase64(mySecretB64));
    myPub = encodeBase64(kp.publicKey);
  } catch {
    const d = `stored private key is corrupt (cannot derive keypair) for ${myIdentityId}`;
    recordE2EEDiagnostic(d);
    return health('corrupt-private-key', d);
  }
  const published = await getPeerPublicKey(myIdentityId);
  if (!published) {
    // (البند 22): مفتاحي العام مش منشور أصلًا — الطرف التاني
    // مبيقدرش يفك رسايلي الجديدة، فدي حالة كسر مش «ok».
    const d = `my public key is not published for ${myIdentityId}`;
    recordE2EEDiagnostic(d);
    return health('public-key-mismatch', d);
  }
  if (published !== myPub) {
    const d = `published public key mismatch for ${myIdentityId} (local key != e2ee_keys row)`;
    recordE2EEDiagnostic(d);
    return health('public-key-mismatch', d);
  }
  const secret = await getSharedSecret(conversationId, myIdentityId, peerId);
  if (!secret) {
    const d = `shared secret not derivable for conversation ${conversationId}`;
    recordE2EEDiagnostic(d);
    return health('secret-unavailable', d);
  }
  return health('ok', 'keypair + published key + shared secret all good', secret);
}

/**
 * إصلاح مفاتيح محادثة (item 56 + البند 22): لو فيه مفتاح خاص بيدوّر
 * الزوج (الأرشفة + زوج جديد + نشر العام + مسح المفاتيح المشتركة
 * المخزنة — نفس مسار rotateKeypair بتاع المرحلة 2)، ولو مفيش مفتاح
 * أصلًا بيولّد واحد جديد (ensureMyKeypair). بعدها بيعيد الفحص ويرجّع
 * نتيجته — المتصل يبعت لو ok، ويفشل بصوت عالٍ لو لسه مش ok.
 * (البند 22): لو الإصلاح نفسه فشل، النتيجة بترجع الفحص الطازج
 * بالسبب الدقيق (no-private-key / mismatch / ...) بدل
 * 'secret-unavailable' العامة — عشان الدعم يعرف السبب الحقيقي.
 * ملحوظة: التدوير بيغيّر مفتاحي العام — الطرف التاني بيفك
 * رسايلي الجديدة عن طريق تحديث المفتاح المشترك عند أول فشل فك
 * (المسار الموجود في decryptTextForConversation).
 */
export async function repairE2EEKeys(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId?: string | null,
): Promise<E2EEKeyHealth> {
  const hadKey = !!(await secureGet(SK_PREFIX + myIdentityId));
  const repaired = hadKey
    ? await rotateKeypair(myIdentityId)
    : !!(await ensureMyKeypair(myIdentityId));
  if (!repaired) {
    const d = `key repair failed (hadKey=${hadKey}) for ${myIdentityId}`;
    recordE2EEDiagnostic(d);
    // الفحص الطازج بيقول السبب الدقيق للحالة الحالية — ممكن يكون
    // المفتاح القديم لسه سليم (فالفحص يرجّع ok) أو سبب محدد.
    return checkE2EEKeyHealth(conversationId, myIdentityId, peerIdentityId);
  }
  // المفتاح العام المنشور اتغيّر — امسح الكاش عشان الفحص اللي جاي
  // يقرا الصف الجديد من الخادم مش القيمة القديمة المتخزنة.
  peerKeyCache.delete(myIdentityId);
  return checkE2EEKeyHealth(conversationId, myIdentityId, peerIdentityId);
}

export type ChatSendEncryption =
  | { kind: 'encrypted'; secret: Uint8Array }
  /** نص عادي بالتصميم: فريق، أو الطرف لسه معندوش مفتاح، أو هوية
   *  الطرف مش معروفة — مش تدهور صامت، دي حالات مفيهاش تشفير أصلًا. */
  | { kind: 'plaintext'; reason: 'team' | 'no-key' | 'no-peer' }
  /** محادثة مشفرة بس التشفير مش شغال حتى بعد الإصلاح — المتصل
   *  لازم يفشل بصوت عالٍ، مش يبعت نص عادي. */
  | { kind: 'failed'; reason: string; detail: string };

/**
 * قرار التشفير قبل الإرسال (item 56) — من التوافر الفعلي للمفتاح
 * المشترك، مش من "الطرف عنده مفتاح" بس: محادثة مشفرة = فحص صحة
 * (خاص + منشور + مشترك)؛ لو الفحص فشل، محاولة إصلاح واحدة
 * (تدوير/توليد + إعادة فحص)؛ ولو لسه فاشل، 'failed' — والرفع
 * نفسه مبيتمش أصلًا فمفيش ملف مشفر يتيم على التخزين.
 */
export async function resolveChatSendEncryption(
  conversationId: string,
  senderId: string,
): Promise<ChatSendEncryption> {
  const peerId = await getConversationPeer(conversationId, senderId);
  if (!peerId) return { kind: 'plaintext', reason: 'no-peer' };
  if (await isTeamIdentity(peerId)) return { kind: 'plaintext', reason: 'team' };
  if ((await getPeerPublicKey(peerId)) === null) {
    return { kind: 'plaintext', reason: 'no-key' };
  }
  let h = await checkE2EEKeyHealth(conversationId, senderId, peerId);
  if (!h.ok) {
    // محاولة إصلاح واحدة قبل الفشل — بتغطي المفتاح المفقود/التالف/
    // المنشور الغلط (السبب الدقيق مش مثبَت من الخادم).
    h = await repairE2EEKeys(conversationId, senderId, peerId);
  }
  if (h.ok && h.secret) return { kind: 'encrypted', secret: h.secret };
  return { kind: 'failed', reason: h.status, detail: h.detail };
}

// ---------------- كاش ملفات الوسائط المفكوكة ----------------

const decryptedBlobUrls = new Map<string, string>();

function decryptedCacheFile(messageId: string, ext: string): File {
  return new File(Paths.cache, 'e2ee', `${messageId}.${ext}`);
}

/** مسح كل ملفات الوسائط المفكوكة (نص عادي على القرص) — عند تسجيل الخروج. */
export async function clearDecryptedMediaCache(): Promise<void> {
  for (const url of decryptedBlobUrls.values()) {
    try {
      URL.revokeObjectURL(url);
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
 */
export async function writeDecryptedFile(
  messageId: string,
  ext: string,
  bytes: Uint8Array,
): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      const cached = decryptedBlobUrls.get(messageId);
      if (cached) return cached;
      const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart]));
      decryptedBlobUrls.set(messageId, url);
      return url;
    }
    const file = decryptedCacheFile(messageId, ext);
    if (file.exists && file.size > 0) return file.uri;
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

/** مسح الملف المفكوك لرسالة (عرض-مرة: بعد المشاهدة بيتشال من الجهاز). */
export async function deleteDecryptedMedia(messageId: string): Promise<void> {
  if (Platform.OS === 'web') {
    const url = decryptedBlobUrls.get(messageId);
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // التجاهل آمن
      }
      decryptedBlobUrls.delete(messageId);
    }
    return;
  }
  for (const ext of ['jpg', 'mp4', 'm4a']) {
    try {
      const f = decryptedCacheFile(messageId, ext);
      if (f.exists) f.delete();
    } catch {
      // التجاهل آمن
    }
  }
}

// ---------------- المرحلة 2: نسخ احتياطي + أرقام أمان + تدوير ----------------

const OLD_SK_INDEX_KEY = (identityId: string) =>
  `darklink:e2ee:sk-old-index:${identityId}`;
const OLD_SK_KEY = (identityId: string, stamp: string) =>
  `darklink:e2ee:sk-old:${identityId}:${stamp}`;
const SECRET_INDEX_KEY = 'darklink:e2ee:secret-index';
const BACKUP_KDF_ITERATIONS = 2000;

function u8eq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function oldKeyIndexGet(identityId: string): Promise<string[]> {
  try {
    const raw = await secureGet(OLD_SK_INDEX_KEY(identityId));
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

async function secretIndexGet(): Promise<string[]> {
  try {
    const raw = await secureGet(SECRET_INDEX_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

async function secretIndexAdd(conversationId: string): Promise<void> {
  try {
    const idx = await secretIndexGet();
    if (!idx.includes(conversationId)) {
      idx.push(conversationId);
      await secureSet(SECRET_INDEX_KEY, JSON.stringify(idx));
    }
  } catch {
    // التجاهل آمن — الفهرس مساعد للتدوير بس
  }
}

/** أرشفة المفتاح الخاص الحالي (قبل استبداله) — بيرجع false لو مفيش
 *  مفتاح أصلًا. المفاتيح القديمة بتفضل عشان الرسايل القديمة تفضل
 *  بتتقرا بعد التدوير/الاستعادة. */
async function archiveCurrentSecretKey(identityId: string): Promise<boolean> {
  try {
    const current = await secureGet(SK_PREFIX + identityId);
    if (!current) return false;
    const stamp = String(Date.now());
    await secureSet(OLD_SK_KEY(identityId, stamp), current);
    const idx = await oldKeyIndexGet(identityId);
    idx.push(stamp);
    // آخر 5 مفاتيح قديمة كفاية (كل تدوير بيحتفظ باللي قبله)
    await secureSet(OLD_SK_INDEX_KEY(identityId), JSON.stringify(idx.slice(-5)));
    return true;
  } catch {
    return false;
  }
}

/** المفاتيح الخاصة المؤرشفة (base64) — أقدمها آخر واحد في القايمة. */
async function archivedSecretKeys(identityId: string): Promise<string[]> {
  const idx = await oldKeyIndexGet(identityId);
  const out: string[] = [];
  for (const stamp of idx) {
    const v = await secureGet(OLD_SK_KEY(identityId, stamp));
    if (v) out.push(v);
  }
  return out;
}

/** المفاتيح المشتركة المرشحة لمحادثة: الحالي أولًا، وبعدين المشتقة
 *  من المفاتيح الخاصة المؤرشفة (رسايل اتبعتت قبل التدوير). */
export async function getSharedSecretCandidates(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId?: string | null,
): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const cur = await getSharedSecret(conversationId, myIdentityId, peerIdentityId);
  if (cur) out.push(cur);
  const peerId =
    peerIdentityId ?? (await getConversationPeer(conversationId, myIdentityId));
  if (!peerId) return out;
  const peerPub = await getPeerPublicKey(peerId);
  if (!peerPub) return out;
  for (const oldSk of await archivedSecretKeys(myIdentityId)) {
    try {
      const raw = nacl.box.before(decodeBase64(peerPub), decodeBase64(oldSk));
      const s = deriveSecret(raw);
      if (!out.some((x) => u8eq(x, s))) out.push(s);
    } catch {
      // مفتاح مؤرشف تالف — يتخطى
    }
  }
  return out;
}

// تحديث واحد جارٍ لكل محادثة — عشان فك 100 رسالة دفعة واحدة
// (Promise.all) ما يعملش 100 تحديث متزامن لنفس المفتاح.
const refreshPromises = new Map<string, Promise<Uint8Array | null>>();

/** إعادة اشتقاق المفتاح المشترك من المفاتيح العامة الحالية على الخادم
 *  (بعد ما الطرف التاني يدوّر مفتاحه، المفتاح المخزّن بيبقى قديم —
 *  التحديث ده هو اللي بيخلي رسايله الجديدة تتفك). */
export async function refreshSharedSecret(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId?: string | null,
): Promise<Uint8Array | null> {
  const key = `${conversationId}:${myIdentityId}`;
  const existing = refreshPromises.get(key);
  if (existing) return existing;
  const p = (async () => {
    try {
      const peerId =
        peerIdentityId ?? (await getConversationPeer(conversationId, myIdentityId));
      if (!peerId) return null;
      peerKeyCache.delete(peerId);
      for (const k of [...secretCache.keys()]) {
        if (k.startsWith(`${conversationId}:`)) secretCache.delete(k);
      }
      try {
        if (Platform.OS !== 'web') {
          await SecureStore.deleteItemAsync(SECRET_PREFIX + conversationId);
        }
      } catch {
        // التجاهل آمن
      }
      return getSharedSecret(conversationId, myIdentityId, peerId);
    } catch {
      return null;
    } finally {
      refreshPromises.delete(key);
    }
  })();
  refreshPromises.set(key, p);
  return p;
}

/** فك نص مشفر بمفاتيح المحادثة المرشحة، ولو كلهم فشلوا بيحدّث
 *  المفتاح المشترك من الخادم ويحاول مرة أخيرة (تغطية تدوير الطرف
 *  التاني). بيرجع null لو الفك فشل نهائيًا. */
export async function decryptTextForConversation(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId: string | null | undefined,
  body: string,
): Promise<string | null> {
  const candidates = await getSharedSecretCandidates(
    conversationId,
    myIdentityId,
    peerIdentityId,
  );
  for (const s of candidates) {
    const p = decryptText(s, body);
    if (p !== null) return p;
  }
  const fresh = await refreshSharedSecret(conversationId, myIdentityId, peerIdentityId);
  if (fresh) {
    const p = decryptText(fresh, body);
    if (p !== null) return p;
  }
  return null;
}

/** فك مفتاح وسائط من ظرف رسالة — نفس مسار إعادة المحاولة بتاع النص. */
export async function mediaKeyFromEnvelopeForConversation(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId: string | null | undefined,
  body: string | null,
): Promise<MediaKeyPayload | null> {
  if (!body) return null;
  const json = await decryptTextForConversation(
    conversationId,
    myIdentityId,
    peerIdentityId,
    body,
  );
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<MediaKeyPayload>;
    if (typeof parsed.k !== 'string' || typeof parsed.n !== 'string') return null;
    return { k: parsed.k, n: parsed.n };
  } catch {
    return null;
  }
}

/**
 * رقم الأمان للمحادثة (زي Signal): بصمة من المفتاحين العامين +
 *  المفتاح المشترك — 12 مجموعة من 5 أرقام. الطرفين بيقارنوا الرقم
 *  (أو بيقرأوه لبعض) عشان يتأكدوا مفيش وسيط. بيرجع null لو المحادثة
 *  مش مشفرة أو المفاتيح مش متاحة.
 */
export async function computeSafetyNumber(
  conversationId: string,
  myIdentityId: string,
  peerIdentityId: string,
): Promise<string | null> {
  try {
    const myPub = await getMyPublicKey(myIdentityId);
    const peerPub = await getPeerPublicKey(peerIdentityId);
    const secret = await getSharedSecret(conversationId, myIdentityId, peerIdentityId);
    if (!myPub || !peerPub || !secret) return null;
    const a = decodeBase64(myPub);
    const b = decodeBase64(peerPub);
    const input = new Uint8Array(a.length + b.length + secret.length);
    input.set(a, 0);
    input.set(b, a.length);
    input.set(secret, a.length + b.length);
    const digest = nacl.hash(input);
    const groups: string[] = [];
    for (let i = 0; i < 12; i++) {
      let n = 0;
      for (let j = 0; j < 5; j++) n = (n * 256 + digest[i * 5 + j]) % 100000;
      groups.push(String(n).padStart(5, '0'));
    }
    return groups.join(' ');
  } catch {
    return null;
  }
}

// ---------------- النسخ الاحتياطي للمفتاح (بعبارة سرية) ----------------

/** اشتقاق مفتاح من عبارة سرية: SHA-512 متكرر مع salt (KDF بسيط —
 *  مفيش PBKDF2 في tweetnacl؛ 2000 تكرار كفاية لعملية بتتعمل مرة
 *  كل فترة). */
function deriveBackupKey(passphrase: string, salt: Uint8Array): Uint8Array {
  const pw = decodeUTF8(passphrase);
  let cur: Uint8Array = new Uint8Array(pw.length + salt.length);
  cur.set(pw, 0);
  cur.set(salt, pw.length);
  for (let i = 0; i < BACKUP_KDF_ITERATIONS; i++) cur = nacl.hash(cur);
  const out = new Uint8Array(32);
  out.set(cur.subarray(0, 32));
  return out;
}

export interface KeyBackupResult {
  ok: boolean;
  /** true = اتحفظ على الخادم (جدول e2ee_key_backups) */
  server: boolean;
}

/** نسخة احتياطية مشفرة من المفتاح الخاص — على الخادم (جدول
 *  e2ee_key_backups، RLS للمالك بس). العبارة السرية لو اتنست النسخة
 *  ملهاش لازمة. */
export async function createKeyBackup(
  identityId: string,
  passphrase: string,
): Promise<KeyBackupResult> {
  try {
    const sk = await secureGet(SK_PREFIX + identityId);
    if (!sk) return { ok: false, server: false };
    const salt = nacl.randomBytes(16);
    const nonce = nacl.randomBytes(24);
    const key = deriveBackupKey(passphrase, salt);
    const box = nacl.secretbox(decodeUTF8(sk), nonce, key);
    const blob = JSON.stringify({
      v: 1,
      salt: encodeBase64(salt),
      nonce: encodeBase64(nonce),
      box: encodeBase64(box),
    });
    const { error } = await supabase
      .from('e2ee_key_backups')
      .upsert({ user_id: identityId, encrypted_blob: blob });
    if (error) return { ok: false, server: false };
    return { ok: true, server: true };
  } catch {
    return { ok: false, server: false };
  }
}

/** استعادة المفتاح الخاص من النسخة الاحتياطية على الخادم. المفتاح
 *  الحالي بيتأرشف قبل الاستبدال فالرسايل الجديدة اللي اتبعتت
 *  بالمفتاح الحالي لسه بتتفك بالمفاتيح المؤرشفة. */
export async function restoreKeyBackup(
  identityId: string,
  passphrase: string,
): Promise<boolean> {
  try {
    const { data } = await supabase
      .from('e2ee_key_backups')
      .select('encrypted_blob')
      .eq('user_id', identityId)
      .maybeSingle();
    const blob = (data as { encrypted_blob?: string } | null)?.encrypted_blob ?? null;
    if (!blob) return false;
    const parsed = JSON.parse(blob) as {
      v?: number;
      salt: string;
      nonce: string;
      box: string;
    };
    if (parsed.v !== 1) return false;
    const key = deriveBackupKey(passphrase, decodeBase64(parsed.salt));
    const plain = nacl.secretbox.open(
      decodeBase64(parsed.box),
      decodeBase64(parsed.nonce),
      key,
    );
    if (!plain) return false;
    const sk = encodeUTF8(plain);
    try {
      nacl.box.keyPair.fromSecretKey(decodeBase64(sk));
    } catch {
      return false;
    }
    await archiveCurrentSecretKey(identityId);
    await secureSet(SK_PREFIX + identityId, sk);
    secretCache.clear();
    peerKeyCache.clear();
    uploadedPublicKeys.delete(identityId);
    return true;
  } catch {
    return false;
  }
}

/** فيه نسخة احتياطية للمفتاح على الخادم؟ */
export async function hasKeyBackup(identityId: string): Promise<boolean> {
  try {
    const { data } = await supabase
      .from('e2ee_key_backups')
      .select('user_id')
      .eq('user_id', identityId)
      .maybeSingle();
    return !!data;
  } catch {
    return false;
  }
}

/**
 * تدوير المفاتيح: المفتاح الخاص الحالي بيتأرشف، وبيتولّد زوج جديد
 *  وبيترفع العام للخادم، والمفاتيح المشتركة المخزنة بتتمسح فالرسايل
 *  الجديدة بتتشتق من المفتاح الجديد. الرسايل القديمة بتفضل بتتقرا
 *  (فكها بيجرب المفاتيح المؤرشفة)، والطرف التاني بيفك الجديد عن
 *  طريق تحديث المفتاح المشترك عند أول فشل فك.
 */
export async function rotateKeypair(identityId: string): Promise<boolean> {
  try {
    const current = await secureGet(SK_PREFIX + identityId);
    if (!current) return false;
    await archiveCurrentSecretKey(identityId);
    const kp = nacl.box.keyPair();
    const pub = encodeBase64(kp.publicKey);
    // (البند 22): الخاص الجديد لازم يتحفظ ويتأكد قبل أي حاجة تانية
    // — لو الكتابة فشلت، رجّع القديم المؤرشف عشان المحادثة تفضل
    // شغالة بالمفتاح المنشور الحالي بدل ما تتكسر خالص.
    const stored = await secureSetVerified(SK_PREFIX + identityId, encodeBase64(kp.secretKey));
    if (!stored) {
      const olds = await archivedSecretKeys(identityId);
      const last = olds[olds.length - 1];
      if (last) await secureSetVerified(SK_PREFIX + identityId, last);
      recordE2EEDiagnostic(`rotated private key did not persist for ${identityId}`);
      return false;
    }
    // المفاتيح المشتركة المخزنة اتبنت على المفتاح القديم — امسحها
    secretCache.clear();
    peerKeyCache.clear();
    const convs = await secretIndexGet();
    for (const c of convs) {
      try {
        if (Platform.OS !== 'web') {
          await SecureStore.deleteItemAsync(SECRET_PREFIX + c);
        }
      } catch {
        // التجاهل آمن
      }
    }
    await secureSet(SECRET_INDEX_KEY, '[]');
    uploadedPublicKeys.delete(identityId);
    const { error } = await supabase
      .from('e2ee_keys')
      .upsert({ identity_id: identityId, public_key: pub });
    if (error) {
      recordE2EEDiagnostic(`rotated public key publish failed for ${identityId}: ${error.message}`);
      return false;
    }
    // (البند 22): النشر مبيتأكدش إلا بقراءة راجعة من الخادم.
    if (!(await verifyPublishedKey(identityId, pub))) return false;
    uploadedPublicKeys.add(identityId);
    return true;
  } catch {
    return false;
  }
}
