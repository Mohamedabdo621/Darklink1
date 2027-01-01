// DARKLINK — كود استرداد رسائلك: تشفير النسخة الاحتياطية محليًا
// قبل ما تطلع للسيرفر. السيرفر بيخزن ملح ونص مقفول بس، والكود
// نفسه عمره ما بيتبعت ولا بيتخزن.
import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

/** أبجدية واضحة بلا حروف بتتلخبط (لا 0/O ولا 1/I/L) */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 32;
const PBKDF2_ITERATIONS = 210_000;

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** كود استرداد 32 رمز، معروض مجموعات من 4 عشان يتنقل بسهولة. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  let raw = '';
  for (const b of bytes) raw += ALPHABET[b % ALPHABET.length];
  return raw.replace(/(.{4})(?=.)/g, '$1-');
}

/** تطبيع الكود المدخل: بلا مسافات/شرطات، حروف كبيرة. */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export function isValidRecoveryCode(code: string): boolean {
  const n = normalizeRecoveryCode(code);
  return (
    n.length === RECOVERY_CODE_LENGTH &&
    [...n].every((c) => ALPHABET.includes(c))
  );
}

function toBase64(data: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < data.length; i += 0x8000) {
    bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(code: string, salt: Uint8Array): Promise<Uint8Array> {
  return pbkdf2Async(sha256, normalizeRecoveryCode(code), salt, {
    c: PBKDF2_ITERATIONS,
    dkLen: 32,
  });
}

export interface RecoveryBlob {
  salt: string;
  /** base64(nonce || ciphertext) */
  ciphertext: string;
}

/** تشفير نص النسخة الاحتياطية بكود الاسترداد (PBKDF2 210k + AES-GCM). */
export async function encryptRecovery(
  code: string,
  plaintext: string,
): Promise<RecoveryBlob> {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await deriveKey(code, salt);
  const ct = gcm(key, nonce).encrypt(new TextEncoder().encode(plaintext));
  const packed = new Uint8Array(nonce.length + ct.length);
  packed.set(nonce);
  packed.set(ct, nonce.length);
  return { salt: toBase64(salt), ciphertext: toBase64(packed) };
}

/** فك النسخة الاحتياطية — كود غلط بيرمي خطأ (GCM بيرفض). */
export async function decryptRecovery(
  code: string,
  blob: RecoveryBlob,
): Promise<string> {
  const salt = fromBase64(blob.salt);
  const packed = fromBase64(blob.ciphertext);
  const nonce = packed.subarray(0, 12);
  const ct = packed.subarray(12);
  const key = await deriveKey(code, salt);
  const pt = gcm(key, nonce).decrypt(ct);
  return new TextDecoder().decode(pt);
}

/** اشتقاق مفتاح النسخة من الكود وملح معروف — للتحديث التلقائي:
 *  المفتاح المشتق بيتحفظ في SecureStore على الجهاز، والكود نفسه
 *  عمره ما بيتخزن. */
export async function deriveRecoveryKey(
  code: string,
  saltB64: string,
): Promise<string> {
  const key = await deriveKey(code, fromBase64(saltB64));
  return toBase64(key);
}

/** تشفير نسخة محدّثة بنفس الملح والمفتاح المشتق المحفوظ محليًا،
 *  فالاسترجاع بالكود الأصلي يفضل شغال. */
export function encryptRecoveryWithKey(
  keyB64: string,
  saltB64: string,
  plaintext: string,
): RecoveryBlob {
  const nonce = randomBytes(12);
  const ct = gcm(fromBase64(keyB64), nonce).encrypt(
    new TextEncoder().encode(plaintext),
  );
  const packed = new Uint8Array(nonce.length + ct.length);
  packed.set(nonce);
  packed.set(ct, nonce.length);
  return { salt: saltB64, ciphertext: toBase64(packed) };
}

export function newRecoverySalt(): string {
  return toBase64(randomBytes(16));
}
