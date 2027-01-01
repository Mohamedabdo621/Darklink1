// DARKLINK — نسبة تحميل مفهومة: حقيقية لما القياس موجود،
// ومرحلية صادقة لما العملية خطوات (تجهيز/رفع/حفظ) — النسبة
// ما توصلش 100 إلا لما العملية تخلص فعلًا، ومفيش 99 معلّقة.

/** نسبة داخل مرحلة: from..to حسب ratio (0..1) — للرفع الحقيقي
 *  جوّه عملية أكبر (مثلًا الرفع من 15% لـ 95% والحفظ بعدها). */
export function stagedPercent(from: number, to: number, ratio: number): number {
  const r = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  return Math.round(from + (to - from) * r);
}

/** نسبة 0..100 من ratio — للعرض المباشر. */
export function percentOf(ratio: number): number {
  return stagedPercent(0, 100, ratio);
}
