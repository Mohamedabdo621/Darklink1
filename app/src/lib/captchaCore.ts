// إعداد CAPTCHA النقي — بلا اعتماديات عشان يختبر في Node.

export type CaptchaProvider = 'turnstile' | 'hcaptcha';

export interface CaptchaConfig {
  provider: CaptchaProvider;
  siteKey: string;
}

export function parseCaptchaConfig(extra: unknown): CaptchaConfig | null {
  if (!extra || typeof extra !== 'object') return null;
  const e = extra as Record<string, unknown>;
  const siteKey =
    typeof e.captchaSiteKey === 'string' ? e.captchaSiteKey.trim() : '';
  if (!siteKey || !/^[A-Za-z0-9_-]+$/.test(siteKey)) return null;
  const provider =
    e.captchaProvider === 'hcaptcha' ? 'hcaptcha' : 'turnstile';
  return { provider, siteKey };
}
