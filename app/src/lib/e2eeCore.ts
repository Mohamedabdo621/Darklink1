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

export function encryptTextV1(secret: Uint8Array, plaintext: string): string {
  const nonce = nacl.randomBytes(24);
  const cipher = nacl.box.after(decodeUTF8(plaintext), nonce, secret);
  const env: E2EEEnvelopeV1 = {
    v: 1,
    n: encodeBase64(nonce),
    c: encodeBase64(cipher),
  };
  return JSON.stringify(env);
}

export function decryptTextV1(secret: Uint8Array, body: string): string | null {
  try {
    const parsed = JSON.parse(body) as E2EEEnvelopeV1;
    if (parsed.v !== 1 || !parsed.n || !parsed.c) return null;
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
): string {
  if (recipients.length === 0) throw new Error('e2ee_no_recipients');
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
