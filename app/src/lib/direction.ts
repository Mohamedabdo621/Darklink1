import { I18nManager, Platform } from 'react-native';
import i18n from '../i18n';

/**
 * مصدر واحد لاتجاه الواجهة (عكس كامل عربي/إنجليزي — قرار Alex
 * 2026-12-16: «كل حاجة ومتسيبش حاجة»).
 *
 * - ناتيف: I18nManager.isRTL هو الحقيقة (بيتضبط بـ forceRTL عند
 *   تغيير اللغة وبعدها إعادة تحميل فورية، فالقيمة صح من أول رسمة).
 * - ويب: I18nManager في react-native-web ثابت (isRTL=false دايمًا
 *   وforceRTL لا شيء)، فالحقيقة هي لغة الواجهة نفسها، والانعكاس
 *   البصري بييجي من dir على المستند (applyDirection) + direction
 *   في WebShell.
 *
 * أي كود بيفرّع على الاتجاه (شيفرونات، كبسولة التبويبات، سحب
 * التبويبات/الرد/إلغاء الفويس، قلب أيقونة الإرسال، محاذاة) لازم
 * يقرأ من هنا، مش من I18nManager مباشرة — وإلا الويب العربي
 * هيتصرّف كأنه إنجليزي.
 */
export function isAppRTL(): boolean {
  return Platform.OS === 'web' ? i18n.language === 'ar' : I18nManager.isRTL;
}
