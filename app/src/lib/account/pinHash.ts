import { sha256 } from '@noble/hashes/sha2.js';

// PIN ما يتخزنش نص صريح أبدًا — حتى في SecureStore. بيتخزن
// ملح عشوائي + SHA-256 مكرر، والتحقق بمقارنة ثابتة الزمن.
// الصيغة: v1:<saltHex>:<hashHex>

const ROUNDS = 10000;

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function derive(pin: string, salt: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  let cur = sha256(new Uint8Array([...salt, ...enc.encode(pin)]));
  for (let i = 1; i < ROUNDS; i++) {
    cur = sha256(new Uint8Array([...cur, ...salt]));
  }
  return cur;
}

export function hashPin(pin: string, salt?: Uint8Array): string {
  const s = salt ?? globalThis.crypto.getRandomValues(new Uint8Array(16));
  return `v1:${toHex(s)}:${toHex(derive(pin, s))}`;
}

export function isHashedPin(stored: string | null): boolean {
  return !!stored && /^v1:[0-9a-f]+:[0-9a-f]{64}$/i.test(stored);
}

export function verifyPinHash(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const salt = fromHex(parts[1]);
  const expected = fromHex(parts[2]);
  if (!salt || !expected) return false;
  const actual = derive(pin, salt);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}
