// DARKLINK — تخزين محلي سريع (MMKV) للتفضيلات غير الحساسة بس.
// ممنوع هنا: جلسة الدخول، مفاتيح Signal، PIN، أي سر — دول في
// SecureStore/SQLCipher زي ما هم. MMKV قراءته متزامنة وسريعة،
// ولو الكود الأصلي مش موجود (نسخة قديمة/Expo Go) بنرجع null
// والمستدعي بيقع على AsyncStorage من غير ما التطبيق يقع.
import { createMMKV, type MMKV } from 'react-native-mmkv';

let instance: MMKV | null | undefined;

function storage(): MMKV | null {
  if (instance !== undefined) return instance;
  try {
    instance = createMMKV({ id: 'darklink-prefs' });
  } catch {
    instance = null;
  }
  return instance;
}

/** قيمة نصية أو null (مش موجودة أو MMKV غير متاح) */
export function getFastString(key: string): string | null {
  try {
    return storage()?.getString(key) ?? null;
  } catch {
    return null;
  }
}

/** كتابة نصية — false لو MMKV غير متاح (المستدعي يكتب AsyncStorage) */
export function setFastString(key: string, value: string): boolean {
  try {
    const s = storage();
    if (!s) return false;
    s.set(key, value);
    return true;
  } catch {
    return false;
  }
}
