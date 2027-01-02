// DARKLINK — فحص إعدادات التشغيل قبل ما التطبيق يشتغل.
// بيرجع أسماء المشاكل بس، عمره ما يطبع قيمة أي إعداد.
export interface AppExtraConfig {
  supabaseUrl?: unknown;
  supabaseAnonKey?: unknown;
  captchaProvider?: unknown;
  captchaSiteKey?: unknown;
}

export interface EnvValidation {
  /** الإعدادات الأساسية (Supabase) سليمة — دي اللي بتوقف التشغيل */
  ok: boolean;
  /** أسماء الإعدادات الأساسية الناقصة/الغلط — من غير قيم */
  problems: string[];
  /** مشاكل اختيارية (CAPTCHA) — الميزة بتفضل مقفولة، التطبيق شغال */
  warnings: string[];
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  try {
    return new URL(value.trim()).protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateAppConfig(extra: AppExtraConfig | null | undefined): EnvValidation {
  const problems: string[] = [];
  const warnings: string[] = [];
  const cfg = extra ?? {};
  if (!isHttpsUrl(cfg.supabaseUrl)) problems.push('supabaseUrl');
  if (typeof cfg.supabaseAnonKey !== 'string' || cfg.supabaseAnonKey.trim().length < 20) {
    problems.push('supabaseAnonKey');
  }
  // CAPTCHA اختياري: لو المزود متظبط لازم مفتاح الموقع العام يبقى موجود
  const provider = typeof cfg.captchaProvider === 'string' ? cfg.captchaProvider.trim() : '';
  if (provider.length > 0) {
    if (provider !== 'turnstile' && provider !== 'hcaptcha') warnings.push('captchaProvider');
    if (typeof cfg.captchaSiteKey !== 'string' || cfg.captchaSiteKey.trim().length === 0) {
      warnings.push('captchaSiteKey');
    }
  }
  return { ok: problems.length === 0, problems, warnings };
}

/** DSN اختياري: فاضي = Sentry صامت، وده وضع سليم مش خطأ */
export function isValidOptionalDsn(value: string | undefined | null): boolean {
  if (!value || value.trim().length === 0) return true;
  return isHttpsUrl(value.trim());
}
