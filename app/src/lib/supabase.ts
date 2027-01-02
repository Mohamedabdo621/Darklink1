import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { createClient } from '@supabase/supabase-js';
import { fetchWithTimeout, supabaseFetchTimeoutMs } from './withTimeout';

const extra = (Constants.expoConfig?.extra ?? {}) as {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
};

// القيم تأتي من app.json > extra فقط — لا نقرأ process.env.EXPO_PUBLIC_* هنا:
// متغيرات بيئة على مشروع EAS تسربت مرة بقيم مشروع Supabase آخر وطغت على
// الإعدادات الصحيحة داخل الحزمة (حادثة 2026-11-24)، فأُلغي هذا المسار نهائيًا.
// المفتاح هنا هو مفتاح publishable العام فقط — مفاتيح الخدمة لا تدخل التطبيق أبدًا.
const supabaseUrl = extra.supabaseUrl ?? '';
const supabaseAnonKey = extra.supabaseAnonKey ?? '';

export const isSupabaseConfigured = supabaseUrl.length > 0 && supabaseAnonKey.length > 0;

// جلسة Supabase في SecureStore (كيشين الجهاز) مجزأة: قيمة
// الجلسة أكبر من حد SecureStore (~2KB) فبتتقسم قطع صغيرة مع
// عدّاد. على الويب مفيش SecureStore فبنقع على AsyncStorage.
// جلسة قديمة في AsyncStorage بتتهاجر أول قراءة وبتتمسح من هناك.
const memoryStore = new Map<string, string>();
const CHUNK_SIZE = 1600;
const secureKey = (key: string, suffix: string) =>
  `darklink-auth-${key.replace(/[^A-Za-z0-9._-]/g, '-')}-${suffix}`;

async function secureGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  const countRaw = await SecureStore.getItemAsync(secureKey(key, 'count'));
  const count = countRaw ? parseInt(countRaw, 10) : 0;
  if (!Number.isFinite(count) || count <= 0) return null;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const part = await SecureStore.getItemAsync(secureKey(key, String(i)));
    if (part === null) return null;
    parts.push(part);
  }
  return parts.join('');
}

async function secureSet(key: string, value: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) {
      chunks.push(value.slice(i, i + CHUNK_SIZE));
    }
    const prevRaw = await SecureStore.getItemAsync(secureKey(key, 'count'));
    const prevCount = prevRaw ? parseInt(prevRaw, 10) : 0;
    for (let i = 0; i < chunks.length; i++) {
      await SecureStore.setItemAsync(secureKey(key, String(i)), chunks[i]);
    }
    await SecureStore.setItemAsync(
      secureKey(key, 'count'),
      String(chunks.length),
    );
    for (let i = chunks.length; i < prevCount; i++) {
      await SecureStore.deleteItemAsync(secureKey(key, String(i))).catch(
        () => {},
      );
    }
    return true;
  } catch {
    return false;
  }
}

async function secureRemove(key: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const countRaw = await SecureStore.getItemAsync(secureKey(key, 'count'));
    const count = countRaw ? parseInt(countRaw, 10) : 0;
    for (let i = 0; i < count; i++) {
      await SecureStore.deleteItemAsync(secureKey(key, String(i))).catch(
        () => {},
      );
    }
    await SecureStore.deleteItemAsync(secureKey(key, 'count')).catch(() => {});
  } catch {
    // أفضل جهد
  }
}

const safeStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      const secure = await secureGet(key);
      if (secure !== null) return secure;
    } catch {
      // نكمل للقديم/الذاكرة
    }
    try {
      const legacy = await AsyncStorage.getItem(key);
      if (legacy !== null) {
        // هجرة لمرة واحدة للكيشين ثم مسح النسخة العادية
        if (await secureSet(key, legacy)) {
          await AsyncStorage.removeItem(key).catch(() => {});
        }
        return legacy;
      }
    } catch {
      // نكمل للذاكرة
    }
    return memoryStore.get(key) ?? null;
  },
  setItem: async (key: string, value: string): Promise<void> => {
    memoryStore.set(key, value);
    if (await secureSet(key, value)) {
      await AsyncStorage.removeItem(key).catch(() => {});
      return;
    }
    try {
      await AsyncStorage.setItem(key, value);
    } catch {
      // النسخة في الذاكرة تكفي لعمر الجلسة
    }
  },
  removeItem: async (key: string): Promise<void> => {
    memoryStore.delete(key);
    await secureRemove(key);
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // تجاهل
    }
  },
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    // مهلة شبكة عامة لكل طلبات العميل (REST/Auth/Storage/
    // Functions): طلب واقف بيتلغي ويرجع خطأ بدل ما يعلّق
    // الشاشة للأبد. المهلة مميزة حسب النوع في withTimeout —
    // عادي 20ث، Functions ‏60ث (رد AI)، رفع ملف 10 دقايق
    // عشان الرفع الكبير على شبكة بطيئة ما يتقطعش.
    // Realtime مش fetch (WebSocket) فمش متأثر بده.
    fetch: fetchWithTimeout(
      (input, init) => fetch(input, init),
      supabaseFetchTimeoutMs,
    ),
  },
  auth: {
    storage: safeStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    // PKCE: لينكات الإيميل (استعادة + تأكيد تسجيل) ترجع بـ ?code= في
    // نص العنوان بدل التوكن في الـ hash — كروم بيشيل الـ hash وهو
    // بيسلّم لينك darklink:// للتطبيق، فاللينك كان بيوصل فاضي
    // وبيظهر "اللينك غلط" على الموبايل كل مرة. الـ code بيعيش في
    // نص العنوان فبيوصل سليم، وبيتبادل بجلسة في handleAuthLink.
    flowType: 'pkce',
  },
});
