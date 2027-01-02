import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearSignedUrlCaches } from '../media/signedUrlCache';
import {
  SIGNAL_MEDIA_CACHE_PREFIX,
  VIEW_ONCE_CACHE_PREFIX,
  VOICE_CACHE_PREFIX,
  deleteCacheFilesWithPrefixes,
} from '../media/cacheFiles';
import { clearSignalLocalData } from '../signal/signal';
import { clearRecoveryAutoRefresh } from '../signal/signalRecovery';
import { clearAccountCaches } from '../tabs/tabCache';
import { clearAllDraftsForAccount } from '../chat/drafts';
import { clearOutboxForAccount } from '../chat/outbox';
import { clearOfflineQueueForAccount } from '../system/offlineQueue';

/**
 * مسح المحفوظ المحلي الخاص بالحساب عند تسجيل الخروج/انتهاء الجلسة/
 * تبديل الحساب: كاش التبويبات ورسائل الشات، مسودات الشات، رسائل
 * الطابور المنتظرة بتاعة الحساب ده بس، آخر ملف محفوظ، وملفات
 * المحتوى المنزّلة في كاش التطبيق (فويس منزّل وملف مرة-واحدة
 * المؤقت — بايتات محادثات، ما تفضلش للي يدخل بعده). إعدادات الجهاز
 * العامة (ثيم/لغة/صوت) بتفضل زي ما هي — دي مش بيانات حساب.
 *
 * مسح الكاشات/المسودات/الطابور بيعدّي على دوال ملفاتها نفسها
 * (tabCache/drafts/outbox) مش AsyncStorage مباشرة، عشان أقفالها
 * وأجيال سباق الخروج تتفعّل: كتابة مؤجلة بدأت قبل الخروج ما
 * ترجّعش اللي اتمسح.
 *
 * المفاتيح أصلًا فيها معرّف الحساب، فالمسح هنا دفاع تاني: اللي خرج
 * ما يسيبش محادثاته ومنشوراته ومسوداته على الجهاز للي يدخل بعده.
 */

/** آخر ملف معروف للمستخدم، محفوظ محليًا — تعريفه هنا مصدر واحد:
 *  AuthContext بيقراه/يكتبه ومسح الخروج بيمسحه بنفس المفتاح. */
export const CACHED_PROFILE_KEY = 'darklink:cached-profile';

export async function clearAccountLocalData(
  accountId: string | null,
): Promise<void> {
  // كاش تبويبات/رسائل + مسودات + طابور — كلٌّ بقفل ملفه وجيله.
  // من غير معرّف معروف الدوال دي بتمسح الكل: الخروج أهم من الاحتفاظ.
  await Promise.all([
    clearAccountCaches(accountId),
    clearAllDraftsForAccount(accountId),
    clearOutboxForAccount(accountId),
    // أفعال اجتماعية أوفلاين منتظرة بتاعة الحساب ده تتمسح معاه
    clearOfflineQueueForAccount(accountId),
    // عميل سيجنال يقف، والمخزن المفكوك المشفر ومفتاحه يتمسحوا،
    // ومفتاح تحديث النسخة الاحتياطية يتمسح — حساب ما يسيبش
    // رسائله ولا مفاتيحه للي يدخل بعده.
    clearSignalLocalData(accountId),
    clearRecoveryAutoRefresh(accountId),
  ]);
  try {
    await AsyncStorage.removeItem(CACHED_PROFILE_KEY);
  } catch {
    // فشل المسح مش حاجب للخروج — الملف مربوط بصاحبه عند القراءة
  }
  // ملفات محتوى منزّلة (فويس + مرة-واحدة مؤقت): مش مربوطة بمعرّف
  // حساب في اسمها، فبتتمسح كلها — اللي جاي ما يلاقيش بايتات غيره،
  // وملف مرة-واحدة ما يعيشش بعد صاحبه أصلًا.
  deleteCacheFilesWithPrefixes([
    VOICE_CACHE_PREFIX,
    VIEW_ONCE_CACHE_PREFIX,
    SIGNAL_MEDIA_CACHE_PREFIX,
  ]);
  // كاشات الذاكرة المسجّلة (روابط موقّعة + معاينة منشور مشترك):
  // رؤيتها مربوطة بالحساب اللي جابها، فما تخدمش حساب تاني.
  clearSignedUrlCaches();
}
