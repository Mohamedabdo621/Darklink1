// DARKLINK — مفاتيح تشغيل الميزات. الافتراضي كل حاجة شغالة زي
// دلوقتي بالظبط؛ إيقاف أي ميزة بسرعة بيبقى بتجاوز (override) من
// غير ما نمس كودها. التجاوز البعيد لما يتوصل لازم يبقى من السيرفر
// وبقيم boolean بس — أي قيمة غريبة بتتجاهل والافتراضي يكسب.
export const featureFlagDefaults = {
  nova: true,
  stories: true,
  storyNotifications: true,
  shareSheet: true,
  imageEditor: true,
  voicePosts: true,
  captcha: false,
  sentry: false,
  posthog: false,
} as const;

export type FeatureFlag = keyof typeof featureFlagDefaults;
export type FeatureFlagOverrides = Partial<Record<FeatureFlag, unknown>>;

export function isFeatureEnabled(
  flag: FeatureFlag,
  overrides?: FeatureFlagOverrides | null,
): boolean {
  const override = overrides?.[flag];
  if (typeof override === 'boolean') return override;
  return featureFlagDefaults[flag];
}

export function resolveFeatureFlags(
  overrides?: FeatureFlagOverrides | null,
): Record<FeatureFlag, boolean> {
  const out = {} as Record<FeatureFlag, boolean>;
  for (const flag of Object.keys(featureFlagDefaults) as FeatureFlag[]) {
    out[flag] = isFeatureEnabled(flag, overrides);
  }
  return out;
}
