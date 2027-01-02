// DARKLINK — حدود استخدام لكل مستخدم، مراية لحدود السيرفر
// عشان الواجهة تقول الحقيقة قبل ما الطلب يترفض. السيرفر هو
// الحكم النهائي دائمًا.
export const usageLimits = {
  storiesPerDay: 30,
  commentsPerHour: 120,
  followsPerHour: 100,
  novaPerDay: 20,
  supportPerDay: 5,
} as const;

export type UsageAction = keyof typeof usageLimits;

export function checkUsage(
  action: UsageAction,
  used: number,
): { allowed: boolean; remaining: number; limit: number } {
  const limit = usageLimits[action];
  const safeUsed = Math.max(0, Math.floor(used));
  return {
    allowed: safeUsed < limit,
    remaining: Math.max(0, limit - safeUsed),
    limit,
  };
}
