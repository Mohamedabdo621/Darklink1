// DARKLINK — إيقاف طارئ: لو ميزة عملت مشكلة، تتقفل فورًا
// من غير نسخة جديدة. الأساسيات (دخول ومحادثات) ما تتقفلش.
import {
  isFeatureEnabled,
  type FeatureFlag,
  type FeatureFlagOverrides,
} from '../featureFlags';

const ESSENTIAL: ReadonlySet<string> = new Set(['stories']);

export function isFeatureLive(
  flag: FeatureFlag,
  overrides?: FeatureFlagOverrides | null,
  emergencyStop = false,
): boolean {
  if (emergencyStop && !ESSENTIAL.has(flag)) return false;
  return isFeatureEnabled(flag, overrides);
}
