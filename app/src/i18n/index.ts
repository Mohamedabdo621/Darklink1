import { I18nManager, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import { reloadAppAsync } from 'expo';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { ar, en } from './locales';
import type { Language } from '../lib/types';

export const LANG_KEY = 'darklink.language';

export function deviceDefaultLanguage(): Language {
  const code = Localization.getLocales()[0]?.languageCode;
  return code === 'ar' ? 'ar' : 'en';
}

export async function storedLanguage(): Promise<Language | null> {
  const v = await AsyncStorage.getItem(LANG_KEY);
  return v === 'ar' || v === 'en' ? v : null;
}

/**
 * يضبط اتجاه الواجهة على قد اللغة بالظبط (عكس كامل — Alex
 * 2026-12-16):
 * - allowRTL على قد اللغة (مش true دايمًا): موبايل عربي + إنجليزي
 *   في التطبيق يفضل LTR، والعكس صحيح.
 * - forceRTL بيتحفظ ناتيف وبيتقرأ عند بدء التطبيق، فتغييره أثناء
 *   التشغيل ما بيقلبش التخطيط لوحده — لازم إعادة تحميل بعده
 *   (reloadForDirection) عشان الانعكاس يبان لحظياً زي واتساب،
 *   بدل رسالة «أعد التشغيل» القديمة.
 * - ويب: I18nManager لا شيء هناك، فالاتجاه بيتحط على المستند
 *   نفسه (dir/lang) وده اللي بيعكس CSS كله.
 */
export function applyDirection(lang: Language) {
  const rtl = lang === 'ar';
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }
}

/** هل الاتجاه الحالي (قبل التغيير) مختلف عن اتجاه اللغة الجديدة؟ */
function directionFlips(lang: Language): boolean {
  const rtl = lang === 'ar';
  if (Platform.OS === 'web') return (i18n.language === 'ar') !== rtl;
  return I18nManager.isRTL !== rtl;
}

/**
 * إعادة تحميل فورية بعد قلب الاتجاه — reloadAppAsync من expo
 * بيشتغل في نسخ الإنتاج والتطوير وبيعاد تحميل نفس الباندل
 * (مش محتاج expo-updates ولا سيرفر تحديثات)، وعلى الويب
 * بيعيد تحميل الصفحة على نفس الرابط. أي منطق بعد النداء ده
 * مش مضمون يتنفذ، فالمستدعي يخلّص شغله (حفظ/قاعدة بيانات)
 * قبل ما يناديه.
 */
export async function reloadForDirection(): Promise<void> {
  try {
    await reloadAppAsync('Language direction changed');
  } catch {
    // بيئة بلا إعادة تحميل (نادر): الاتجاه المحفوظ هيتطبق
    // عند أول فتح جاي، والنصوص اتبدلت فعلاً.
  }
}

export async function initI18n(): Promise<Language> {
  const lang = (await storedLanguage()) ?? deviceDefaultLanguage();
  applyDirection(lang);
  // eslint-disable-next-line import/no-named-as-default-member -- named export `use` is unbound; must call on the instance
  await i18n.use(initReactI18next).init({
    resources: { ar: { translation: ar }, en: { translation: en } },
    lng: lang,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  });
  return lang;
}

/**
 * يبدّل اللغة ويحفظها. بيرجع true لو الاتجاه اتقلب والمستدعي
 * لازم ينادي reloadForDirection بعد ما يخلّص أي حفظ عنده
 * (الإعدادات مثلاً بتحدّث قاعدة البيانات الأول).
 */
export async function setLanguage(lang: Language): Promise<boolean> {
  const flips = directionFlips(lang);
  await AsyncStorage.setItem(LANG_KEY, lang);
  applyDirection(lang);
  // eslint-disable-next-line import/no-named-as-default-member -- named export `changeLanguage` is unbound; must call on the instance
  await i18n.changeLanguage(lang);
  return flips;
}

export default i18n;
