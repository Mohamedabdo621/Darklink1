// DARKLINK E2EE core — منطق تشفير نقي (بلا React Native / Expo)
// عشان يبقى قابل للاختبار الآلي في Node (scripts/e2ee-core.test.mjs).
//
// الظرف v2: مفتاح رسالة عشوائي لكل رسالة، النص يتشفر بيه
// (XSalsa20-Poly1305)، والمفتاح نفسه يتلفّ (box) لكل جهاز مستلم نشط
// + أجهزة المرسل نفسه. مفيش مفتاح مشترك مخزّن أبدًا — فتغيّر مفتاح
// الطرف (إعادة تثبيت) ما بيكسّرش الرسايل الجديدة: كل إرسال بيجيب
// قائمة الأجهزة الحالية من الخادم ويلفّ ليها هي بس.
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, encodeUTF8, decodeUTF8 } from 'tweetnacl-util';

export interface E2EEEnvelopeV1 {
  v: 1;
  n: string;
  c: string;
  /** ربط الظرف بالمحادثة/المرسل (اختياري — أظرف قديمة بلا ربط) */
  ctx?: E2EEEnvelopeContext;
  /** وسم تحقق من الربط، base64 — النسخ القديمة تتجاهله وتفك عادي */
  tag?: string;
}

/** سياق ربط الظرف: يمنع نقل ظرف مشفر لمحادثة/مرسل آخر (transplant).
 *  التوافق الخلفي: الحقول إضافية — نسخة 1.0.0 (v1) والتجريبية (v2)
 *  تتجاهلها وتفك الرسالة، والنسخة الجديدة تتحقق منها إن وُجدت.
 *  حدّ معروف: مهاجم يقدر يشيل ctx/tag من الظرف فترجع الرسالة
 *  كظرف قديم بلا ربط؛ الإغلاق الكامل محتاج v3 بمفتاح مشتق من
 *  السياق + حد أدنى لإصدار التطبيق (قرار Alex، موثّق في التقرير). */
export interface E2EEEnvelopeContext {
  conversationId?: string;
  senderId?: string;
}

/** سقف أجهزة نشطة لكل هوية (تسجيل جهاز جديد فوقه يترفض محليًا) */
export const MAX_ACTIVE_DEVICES_PER_IDENTITY = 10;
/** سقف صلب لمستلمي ظرف واحد — بيحدّ حجم الظرف وتكلفة اللفّ */
export const MAX_E2EE_RECIPIENTS = 32;

function canonicalContext(ctx: E2EEEnvelopeContext): string {
  return `darklink-e2ee-ctx-v1|c:${ctx.conversationId ?? ''}|s:${ctx.senderId ?? ''}`;
}

function contextTag(
  keyMaterial: Uint8Array,
  ctx: E2EEEnvelopeContext,
  ciphertextB64: string,
): string {
  const label = decodeUTF8(canonicalContext(ctx));
  const cipher = decodeBase64(ciphertextB64);
  const input = new Uint8Array(keyMaterial.length + label.length + cipher.length);
  input.set(keyMaterial, 0);
  input.set(label, keyMaterial.length);
  input.set(cipher, keyMaterial.length + label.length);
  return encodeBase64(nacl.hash(input).slice(0, 16));
}

function tagMatches(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** false لو الظرف مربوط بسياق مختلف عن المتوقع، أو الوسم غلط.
 *  ظرف بلا ربط (قديم) يعدّي — التوافق الخلفي. */
function contextOk(
  envCtx: E2EEEnvelopeContext | undefined,
  envTag: string | undefined,
  expected: E2EEEnvelopeContext | undefined,
  keyMaterial: Uint8Array,
  ciphertextB64: string,
): boolean {
  if (!envCtx) return true;
  if (expected) {
    if (
      envCtx.conversationId &&
      expected.conversationId &&
      envCtx.conversationId !== expected.conversationId
    ) return false;
    if (envCtx.senderId && expected.senderId && envCtx.senderId !== expected.senderId) {
      return false;
    }
    // الظرف مربوط بمحادثة/مرسل والمتصل ما ادّاناش المتوقع أصلًا:
    // ما نقدرش نتحقق من الوجهة — الوسم وحده بيتحقق تحت.
  }
  if (!envTag) return false; // ربط بلا وسم = ظرف معدّل
  return tagMatches(envTag, contextTag(keyMaterial, envCtx, ciphertextB64));
}

export interface E2EEWrappedKey {
  /** معرّف جهاز المستلم (أو legacy:<identityId> لمفتاح الهوية القديم) */
  d: string;
  /** nonce لفّ المفتاح، base64 */
  wn: string;
  /** مفتاح الرسالة ملفوفًا بمفتاح جهاز المستلم، base64 */
  wc: string;
}

export interface E2EEEnvelopeV2 {
  v: 2;
  /** المفتاح العام لجهاز المرسل وقت الإرسال، base64 */
  spk: string;
  n: string;
  c: string;
  keys: E2EEWrappedKey[];
  ctx?: E2EEEnvelopeContext;
  tag?: string;
}

export interface E2EERecipient {
  deviceId: string;
  publicKey: string; // base64
}

/**
 * ضمان إلزامي قبل أي إرسال v2: جهاز المرسل الحالي نفسه داخل قائمة
 * المستلمين دائمًا — حتى لو قائمة أجهزتي من الخادم رجعت ناقصة
 * (رفع الجهاز فشل/اتأخر، أو اتلغى من جهاز تاني). من غيره الرسالة
 * اللي أنا بعتها ما تتفكش عندي أنا. التكرار بيتحذف، ونسخة الجهاز
 * الحالي المحلية هي المعتمدة لو الخادم عنده مفتاح أقدم لنفس الجهاز.
 */
export function withCurrentDevice(
  recipients: E2EERecipient[],
  current: E2EERecipient,
): E2EERecipient[] {
  const rest = recipients.filter((r) => r.deviceId !== current.deviceId);
  return [...rest, current];
}

export function deriveLegacySecret(
  peerPublicKeyB64: string,
  mySecretKey: Uint8Array,
): Uint8Array {
  const raw = nacl.box.before(decodeBase64(peerPublicKeyB64), mySecretKey);
  const label = decodeUTF8('darklink-e2ee-v1');
  const input = new Uint8Array(raw.length + label.length);
  input.set(raw, 0);
  input.set(label, raw.length);
  return nacl.hash(input).slice(0, 32);
}

export function encryptTextV1(
  secret: Uint8Array,
  plaintext: string,
  ctx?: E2EEEnvelopeContext,
): string {
  const nonce = nacl.randomBytes(24);
  const cipher = nacl.box.after(decodeUTF8(plaintext), nonce, secret);
  const env: E2EEEnvelopeV1 = {
    v: 1,
    n: encodeBase64(nonce),
    c: encodeBase64(cipher),
  };
  // ترتيب الحقول v,n,c أولًا مقصود: نسخة 1.0.0 بتتعرف على الظرف
  // من البادئة الحرفية {"v":1,"n":" — الحقول الإضافية بعدها آمنة.
  if (ctx && (ctx.conversationId || ctx.senderId)) {
    env.ctx = ctx;
    env.tag = contextTag(secret, ctx, env.c);
  }
  return JSON.stringify(env);
}

export function decryptTextV1(
  secret: Uint8Array,
  body: string,
  expectedCtx?: E2EEEnvelopeContext,
): string | null {
  try {
    const parsed = JSON.parse(body) as E2EEEnvelopeV1;
    if (parsed.v !== 1 || !parsed.n || !parsed.c) return null;
    if (!contextOk(parsed.ctx, parsed.tag, expectedCtx, secret, parsed.c)) return null;
    const plain = nacl.box.open.after(
      decodeBase64(parsed.c),
      decodeBase64(parsed.n),
      secret,
    );
    return plain ? encodeUTF8(plain) : null;
  } catch {
    return null;
  }
}

/** تشفير نص لكل المستلمين (أجهزة الطرف + أجهزتي). بيرمي لو مفيش مستلم. */
export function encryptTextV2(
  senderSecretKey: Uint8Array,
  senderPublicKeyB64: string,
  recipients: E2EERecipient[],
  plaintext: string,
  ctx?: E2EEEnvelopeContext,
): string {
  if (recipients.length === 0) throw new Error('e2ee_no_recipients');
  const uniqueCount = new Set(recipients.map((r) => r.deviceId)).size;
  if (uniqueCount > MAX_E2EE_RECIPIENTS) throw new Error('e2ee_too_many_recipients');
  const messageKey = nacl.randomBytes(32);
  const nonce = nacl.randomBytes(24);
  const cipher = nacl.secretbox(decodeUTF8(plaintext), nonce, messageKey);
  const unique = [...new Map(recipients.map((r) => [r.deviceId, r])).values()];
  const keys: E2EEWrappedKey[] = unique.map((r) => {
    const wn = nacl.randomBytes(24);
    const wc = nacl.box(
      messageKey,
      wn,
      decodeBase64(r.publicKey),
      senderSecretKey,
    );
    return { d: r.deviceId, wn: encodeBase64(wn), wc: encodeBase64(wc) };
  });
  const env: E2EEEnvelopeV2 = {
    v: 2,
    spk: senderPublicKeyB64,
    n: encodeBase64(nonce),
    c: encodeBase64(cipher),
    keys,
  };
  if (ctx && (ctx.conversationId || ctx.senderId)) {
    env.ctx = ctx;
    env.tag = contextTag(messageKey, ctx, env.c);
  }
  return JSON.stringify(env);
}

/**
 * فك ظرف v2 بأي مفتاح خاص عندي (جهازي الحالي، أجهزة مستردة من
 * النسخة الاحتياطية، أو مفتاح الهوية القديم لمدخل legacy).
 * myKeys: خريطة deviceId -> secretKey.
 */
export function decryptTextV2(
  myKeys: Map<string, Uint8Array>,
  body: string,
  expectedCtx?: E2EEEnvelopeContext,
): string | null {
  try {
    const parsed = JSON.parse(body) as E2EEEnvelopeV2;
    if (parsed.v !== 2 || !parsed.spk || !parsed.n || !parsed.c || !Array.isArray(parsed.keys)) {
      return null;
    }
    const senderPk = decodeBase64(parsed.spk);
    for (const wrapped of parsed.keys) {
      const secret = myKeys.get(wrapped.d);
      if (!secret) continue;
      const messageKey = nacl.box.open(
        decodeBase64(wrapped.wc),
        decodeBase64(wrapped.wn),
        senderPk,
        secret,
      );
      if (!messageKey) continue;
      // ظرف منقول لمحادثة/مرسل تاني يترفض هنا حتى لو المفتاح صح
      if (!contextOk(parsed.ctx, parsed.tag, expectedCtx, messageKey, parsed.c)) {
        return null;
      }
      const plain = nacl.secretbox.open(
        decodeBase64(parsed.c),
        decodeBase64(parsed.n),
        messageKey,
      );
      if (plain) return encodeUTF8(plain);
    }
    return null;
  } catch {
    return null;
  }
}

export function envelopeVersion(body: string | null | undefined): 0 | 1 | 2 {
  if (!body) return 0;
  // التحقق بالبنية نفسها مش بالبادئة الحرفية: ترتيب مفاتيح/
  // مسافات مختلفة (ظرف جاي من نسخة تانية) لازم يتعرف، ونص
  // مستخدم بيبدأ بـ {"v":2, بالصدفة ميتخفيش كأنه ظرف.
  const trimmed = body.trim();
  if (!trimmed.startsWith('{')) return 0;
  try {
    const parsed = JSON.parse(trimmed) as {
      v?: unknown;
      n?: unknown;
      c?: unknown;
      spk?: unknown;
      keys?: unknown;
    };
    if (typeof parsed.n !== 'string' || typeof parsed.c !== 'string') return 0;
    if (parsed.v === 2 && typeof parsed.spk === 'string' && Array.isArray(parsed.keys)) {
      return 2;
    }
    if (parsed.v === 1) return 1;
    return 0;
  } catch {
    return 0;
  }
}

/** هل النص ده ظرف تشفير خام؟ حارس العرض: الظرف الخام مبيظهرش
 *  للمستخدم أبدًا — يا يتفك يا يتعرض كرسالة مش قادرة تتقرا. */
export function isRawEnvelope(body: string | null | undefined): boolean {
  return envelopeVersion(body) !== 0;
}

// ---------------- النسخة الاحتياطية المشفرة للمفاتيح ----------------
// PBKDF2-HMAC-SHA512 (تنفيذ يدوي فوق nacl.hash — مفيش scrypt/argon2
// في tweetnacl). تكرارات عالية عشان التخمين بره الخادم يبقى غالي،
// وعبارة المرور لازم تكون طويلة (الواجهة بتفرض حد أدنى، وكود
// الاسترداد المتولّد أطول بكتير).

export const BACKUP_KDF_ITERATIONS = 210000;

function hmacSha512(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 128;
  let k = key;
  if (k.length > blockSize) k = nacl.hash(k);
  const ipad = new Uint8Array(blockSize).fill(0x36);
  const opad = new Uint8Array(blockSize).fill(0x5c);
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i];
    opad[i] ^= k[i];
  }
  const inner = new Uint8Array(blockSize + message.length);
  inner.set(ipad, 0);
  inner.set(message, blockSize);
  const innerHash = nacl.hash(inner);
  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(opad, 0);
  outer.set(innerHash, blockSize);
  return nacl.hash(outer);
}

export function pbkdf2Sha512(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  keyLen = 32,
): Uint8Array {
  const password = decodeUTF8(passphrase);
  const out = new Uint8Array(keyLen);
  let written = 0;
  let blockIndex = 1;
  while (written < keyLen) {
    const first = new Uint8Array(salt.length + 4);
    first.set(salt, 0);
    first[salt.length + 3] = blockIndex & 0xff;
    first[salt.length + 2] = (blockIndex >> 8) & 0xff;
    first[salt.length + 1] = (blockIndex >> 16) & 0xff;
    first[salt.length] = (blockIndex >> 24) & 0xff;
    let u = hmacSha512(password, first);
    const t = new Uint8Array(u);
    for (let i = 1; i < iterations; i++) {
      u = hmacSha512(password, u);
      for (let j = 0; j < t.length; j++) t[j] ^= u[j];
    }
    const take = Math.min(t.length, keyLen - written);
    out.set(t.slice(0, take), written);
    written += take;
    blockIndex++;
  }
  return out;
}

export interface E2EEBackupPayload {
  v: 1;
  identitySecret: string | null; // base64
  devices: { deviceId: string; secret: string; label?: string }[];
}

export interface E2EEBackupBlob {
  salt: string;
  nonce: string;
  ciphertext: string;
  iterations: number;
}

export function encryptBackup(
  passphrase: string,
  payload: E2EEBackupPayload,
  iterations = BACKUP_KDF_ITERATIONS,
): E2EEBackupBlob {
  // نسخة فاضية عمرها ما تكتب فوق نسخة سليمة على الخادم
  if (!payload.identitySecret && payload.devices.length === 0) {
    throw new Error('e2ee_backup_empty');
  }
  if (payload.devices.length > 50) throw new Error('e2ee_backup_too_many_devices');
  const salt = nacl.randomBytes(32);
  const nonce = nacl.randomBytes(24);
  const key = pbkdf2Sha512(passphrase, salt, iterations);
  const ciphertext = nacl.secretbox(
    decodeUTF8(JSON.stringify(payload)),
    nonce,
    key,
  );
  return {
    salt: encodeBase64(salt),
    nonce: encodeBase64(nonce),
    ciphertext: encodeBase64(ciphertext),
    iterations,
  };
}

/** null لو عبارة المرور غلط أو النسخة تالفة — فشل واضح، بلا تخمين. */
export function decryptBackup(
  passphrase: string,
  blob: E2EEBackupBlob,
): E2EEBackupPayload | null {
  try {
    const key = pbkdf2Sha512(
      passphrase,
      decodeBase64(blob.salt),
      blob.iterations,
    );
    const plain = nacl.secretbox.open(
      decodeBase64(blob.ciphertext),
      decodeBase64(blob.nonce),
      key,
    );
    if (!plain) return null;
    const parsed = JSON.parse(encodeUTF8(plain)) as E2EEBackupPayload;
    if (parsed.v !== 1 || !Array.isArray(parsed.devices)) return null;
    if (parsed.devices.length > 50) return null;
    // كل سر لازم يبقى مفتاح X25519 صالح الشكل (32 بايت) قبل ما
    // يلمس التخزين الآمن أو الخادم — نسخة تالفة ما تدمرش الحالية
    const validSecret = (b64: unknown): boolean => {
      if (typeof b64 !== 'string') return false;
      try {
        return decodeBase64(b64).length === 32;
      } catch {
        return false;
      }
    };
    if (parsed.identitySecret !== null && !validSecret(parsed.identitySecret)) return null;
    for (const d of parsed.devices) {
      if (!d || typeof d.deviceId !== 'string' || !d.deviceId || !validSecret(d.secret)) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

/** كود استرداد طويل عشوائي (بديل عبارة المرور الضعيفة). */
export function generateRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = nacl.randomBytes(32);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) {
    groups.push(chars.slice(i, i + 4).join(''));
  }
  return groups.join('-');
}

/** بصمة مجموعة أجهزة الطرف — لكشف تغيّر المفاتيح وإعلانه. */
export function deviceSetFingerprint(recipients: E2EERecipient[]): string {
  const joined = recipients
    .map((r) => `${r.deviceId}:${r.publicKey}`)
    .sort()
    .join('|');
  return encodeBase64(nacl.hash(decodeUTF8(joined)).slice(0, 16));
}
