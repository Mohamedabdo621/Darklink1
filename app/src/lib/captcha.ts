import Constants from 'expo-constants';
import { parseCaptchaConfig, type CaptchaConfig } from './captchaCore';

export type { CaptchaConfig, CaptchaProvider } from './captchaCore';
export { parseCaptchaConfig } from './captchaCore';

// CAPTCHA (Turnstile أو hCaptcha) لحماية التسجيل والدخول من
// الحسابات الوهمية. بيشتغل بس لما يتحط مفتاح موقع عام في
// app.config.js/app.json > extra.captchaSiteKey ويتفعّل نفس
// المزود بسرّه في إعدادات Supabase Auth — من غير المفتاحين
// معًا التطبيق بيشتغل زي ما هو (تفعيل الخادم وحده من غير عميل
// بيكسر الدخول، فالترتيب: مفاتيح المزود، ثم إعداد الخادم،
// ثم بناء فيه المفتاح العام).

export function captchaConfig(): CaptchaConfig | null {
  return parseCaptchaConfig(Constants.expoConfig?.extra ?? {});
}

export const isCaptchaConfigured = () => captchaConfig() !== null;
