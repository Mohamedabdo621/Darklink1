// DARKLINK — قفل التطبيق (v1.6.0)
// بصمة/وجه (expo-local-authentication) + رمز PIN احتياطي (4 أرقام).
// الـ PIN بيتخزن في SecureStore على الموبايل، وفي AsyncStorage على الويب
// (مفيش SecureStore على الويب — أقل أمانًا لكنه بديل مقبول).
// لو البصمة مش متاحة ومفيش PIN متعيّن، الميزة بتفضل مقفولة —
// مستحيل يتقفل التطبيق على المستخدم من غير طريقة فتح.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';

const ENABLED_KEY = 'darklink:applock:enabled';
const PIN_KEY = 'darklink:applock:pin';
const FAILS_KEY = 'darklink:applock:fails';
const LOCK_UNTIL_KEY = 'darklink:applock:lock-until';
/** بعد 5 محاولات غلط: قفل مؤقت بيزيد مع كل محاولة بعدها */
const MAX_FAILS_BEFORE_LOCK = 5;

export async function isLockEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ENABLED_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function setLockEnabled(v: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(ENABLED_KEY, v ? '1' : '0');
  } catch {
    // تجاهل
  }
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPin(pin: string, salt: string): Promise<string> {
  // تجزئة مكررة (1000 دورة SHA-256) — PIN قصير، فالتكلفة
  // المتعمدة بتصعّب التخمين لو التخزين اتسرّب.
  let h = `${salt}:${pin}`;
  for (let i = 0; i < 1000; i++) {
    h = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, h);
  }
  return h;
}

/** الـ PIN مبيتخزّنش خام أبدًا: v2:<salt>:<hash> بس. */
async function storePin(pin: string): Promise<void> {
  const salt = toHex(Crypto.getRandomBytes(16));
  const value = `v2:${salt}:${await hashPin(pin, salt)}`;
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(PIN_KEY, value);
    return;
  }
  await SecureStore.setItemAsync(PIN_KEY, value);
}

async function readPin(): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return await AsyncStorage.getItem(PIN_KEY);
    return await SecureStore.getItemAsync(PIN_KEY);
  } catch {
    return null;
  }
}

export async function hasPin(): Promise<boolean> {
  return (await readPin()) !== null;
}

export async function setPin(pin: string): Promise<void> {
  await storePin(pin);
}

export async function clearPin(): Promise<void> {
  await clearPinFailures();
  try {
    if (Platform.OS === 'web') await AsyncStorage.removeItem(PIN_KEY);
    else await SecureStore.deleteItemAsync(PIN_KEY);
  } catch {
    // تجاهل
  }
}

/** باقي مدة القفل المؤقت بعد محاولات غلط (0 = مفيش قفل) */
export async function pinLockoutRemainingMs(): Promise<number> {
  try {
    const until = Number((await AsyncStorage.getItem(LOCK_UNTIL_KEY)) ?? 0);
    return Math.max(0, until - Date.now());
  } catch {
    return 0;
  }
}

async function recordPinFailure(): Promise<void> {
  try {
    const fails = Number((await AsyncStorage.getItem(FAILS_KEY)) ?? 0) + 1;
    await AsyncStorage.setItem(FAILS_KEY, String(fails));
    if (fails >= MAX_FAILS_BEFORE_LOCK) {
      const lockMs = Math.min(30_000 * (fails - MAX_FAILS_BEFORE_LOCK + 1), 300_000);
      await AsyncStorage.setItem(LOCK_UNTIL_KEY, String(Date.now() + lockMs));
    }
  } catch {
    // تجاهل — التحقق نفسه هو الأساس
  }
}

async function clearPinFailures(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([FAILS_KEY, LOCK_UNTIL_KEY]);
  } catch {
    // تجاهل
  }
}

export async function verifyPin(pin: string): Promise<boolean> {
  if ((await pinLockoutRemainingMs()) > 0) return false;
  const stored = await readPin();
  if (!stored) return false;
  let ok = false;
  if (stored.startsWith('v2:')) {
    const [, salt, hash] = stored.split(':');
    ok = !!salt && !!hash && (await hashPin(pin, salt)) === hash;
  } else {
    // قيمة قديمة خام (قبل التجزئة): تحقق مرة واحدة ورحّلها فورًا
    ok = stored === pin;
    if (ok) await storePin(pin);
  }
  if (ok) await clearPinFailures();
  else await recordPinFailure();
  return ok;
}

export async function biometricsAvailable(): Promise<{
  hardware: boolean;
  enrolled: boolean;
}> {
  try {
    if (Platform.OS === 'web') return { hardware: false, enrolled: false };
    const hardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = hardware
      ? await LocalAuthentication.isEnrolledAsync()
      : false;
    return { hardware, enrolled };
  } catch {
    return { hardware: false, enrolled: false };
  }
}

export async function authenticateBiometric(
  promptMessage?: string,
  opts?: { disableDeviceFallback?: boolean },
): Promise<boolean> {
  try {
    const res = await LocalAuthentication.authenticateAsync({
      promptMessage: promptMessage ?? 'Unlock DARKLINK',
      cancelLabel: 'Cancel',
      // مع PIN موجود: بصمة بس (رمز الجهاز ميبقاش باب خلفي).
      // من غير PIN: بديل الجهاز يفضل عشان المستخدم ميتقفلش برّه.
      disableDeviceFallback: opts?.disableDeviceFallback ?? false,
    });
    return res.success;
  } catch {
    return false;
  }
}
