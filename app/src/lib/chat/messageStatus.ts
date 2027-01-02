/**
 * حالة رسالتي وملخص تفاعلاتها — منطق عرض نقي في نظام الشات،
 * من غير ما يلمس الإرسال أو التشفير أو السيرفر.
 */

export type MessageStatus = 'sent' | 'delivered' | 'seen';

/**
 * اتبعتت = علامة واحدة، وصلت جهاز المستلم = علامتين هاديين،
 * اتشافت = علامتين سماوي — بس لو إيصالات القراءة مفعّلة عند
 * الطرفين؛ مقفولة يبقى أقصى حاجة «وصلت» حتى لو read_at موجود.
 */
export function messageStatus(
  m: { delivered_at?: string | null; read_at?: string | null },
  receiptsOn: boolean,
): MessageStatus {
  if (m.read_at && receiptsOn) return 'seen';
  if (m.delivered_at || m.read_at) return 'delivered';
  return 'sent';
}

export interface ReactionSummaryLike {
  emoji: string;
  count: number;
  mine: boolean;
}

/** إجمالي اللي تفاعلوا على الرسالة. */
export function reactionTotal(reactions: ReactionSummaryLike[]): number {
  return reactions.reduce((sum, r) => sum + Math.max(0, r.count), 0);
}

/**
 * ملخص التفاعلات كنص هادي: كل رمز بعدده لو أكتر من واحد
 * («❤️ 2 · 😂 1») — قبل كده العدد كان بيظهر لو رمز واحد بس،
 * فتفاعلين مختلفين كانوا يبانوا كأنهم واحد.
 */
export function reactionSummaryText(reactions: ReactionSummaryLike[]): string {
  const visible = reactions.filter((r) => r.count > 0);
  return visible
    .map((r) => (visible.length > 1 || r.count > 1 ? `${r.emoji} ${r.count}` : r.emoji))
    .join(' · ');
}

/** هل أنا من اللي تفاعلوا؟ (لتمييز الكبسولة بهدوء) */
export function reactedByMe(reactions: ReactionSummaryLike[]): boolean {
  return reactions.some((r) => r.mine);
}
