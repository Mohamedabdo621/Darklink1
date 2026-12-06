import AsyncStorage from '@react-native-async-storage/async-storage';
import { CACHED_PROFILE_KEY } from '../contexts/AuthContext';
import { clearTabCachePrefix } from './tabCache';

/**
 * وضع الشبح — أدوات عميلة خالصة (من غير أسرار).
 *
 * الأفاتار الشبحي مولّد حتميًا من اسم الشبح (تدرّج + أول حرفين) — نفس
 * اللوحة ونفس الترتيب اللي بيستخدمهم الـ RPC ghost_avatar_for على
 * الخادم (hashtext % 6)، فالسيرفر والتطبيق بيرسموا نفس الأفاتار.
 * الصورة الحقيقية (avatar_url) عمرها ما بتظهر في وضع الشبح.
 *
 * ملاحظة EXIF: كل صور الشبح بتعدّي على compressImage
 * (expo-image-manipulator) اللي بيعيد ترميز الصورة JPEG من جديد —
 * إعادة الترميز دي بتشيل بيانات EXIF (الموقع/الكاميرا/التاريخ) من
 * الصورة الناتجة؛ الصورة الأصلية بملفها المحلي مبتترفعش أبدًا.
 */
export const GHOST_GRADIENTS: { a: string; b: string }[] = [
  { a: '#7C3AED', b: '#A855F7' },
  { a: '#0EA5E9', b: '#22D3EE' },
  { a: '#F59E0B', b: '#F97316' },
  { a: '#10B981', b: '#34D399' },
  { a: '#EC4899', b: '#F472B6' },
  { a: '#6366F1', b: '#818CF8' },
];

export interface GhostAvatar {
  initials: string;
  colorA: string;
  colorB: string;
}

/** هاش بسيط ومستقر (djb2) — بيختار التدرج من الاسم زي hashtext على الخادم */
function ghostHash(name: string): number {
  let h = 5381;
  for (let i = 0; i < name.length; i += 1) {
    h = ((h << 5) + h + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function ghostAvatarFor(name: string | null | undefined): GhostAvatar {
  const clean = (name ?? '').trim() || '?';
  const g = GHOST_GRADIENTS[ghostHash(clean) % GHOST_GRADIENTS.length];
  return { initials: clean.slice(0, 2), colorA: g.a, colorB: g.b };
}

/** تحقق محلي من اسم الشبح (الخادم هو الحكم النهائي):
 *  3–20 حرف، حروف عربي/لاتيني + أرقام + _ بس. */
export function isValidGhostAlias(name: string): boolean {
  return /^[\p{L}\p{N}_]{3,20}$/u.test(name.trim());
}

/** مسح البيانات المحلية المرتبطة بالهوية عند التبديل (الاتجاهين):
 *  كاش قايمة الشاتات + الملف المحفوظ (بيتجاب من السيرفر تاني).
 *  كاش روابط الوسائط الموقّعة بيتفضّى من خدماته (chat/profile/
 *  timeline/stories) عبر clearSignedUrlCaches أدناه — والروابط نفسها
 *  بتشاور على مسارات اتمسحت من الخادم ففشلها آمن (404 مش تسريب). */
export async function clearGhostLocalData(userId: string): Promise<void> {
  try {
    await clearTabCachePrefix(`tabcache:chats:${userId}:`);
  } catch {
    // كاش فشل — مش حاجب؛ السيرفر هو مصدر الحقيقة.
  }
  try {
    await AsyncStorage.removeItem(CACHED_PROFILE_KEY);
  } catch {
    // نفس المبدأ.
  }
}

/** مسجّلات كاش روابط موقّعة — كل خدمة بتسجّل مسحّها هنا عشان
 *  التبديل يفضّيها من غير استيراد دائري. */
const signedUrlClearers = new Set<() => void>();

export function registerSignedUrlClearer(fn: () => void): () => void {
  signedUrlClearers.add(fn);
  return () => {
    signedUrlClearers.delete(fn);
  };
}

export function clearSignedUrlCaches(): void {
  for (const fn of signedUrlClearers) {
    try {
      fn();
    } catch {
      // مسح كاش فشل — مش حاجب.
    }
  }
}
