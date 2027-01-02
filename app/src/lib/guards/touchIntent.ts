/**
 * فهم نية اللمسة — منطق نقي مشترك (قابل للاختبار من غير جهاز).
 *
 * القواعد (توازن مجرّب على موبايل Alex في IntentionalPressable):
 * - لمس عابر خاطف أقصر من 40ms = بالغلط، ما يفتحش حاجة.
 * - حركة أكتر من 12dp أثناء اللمس = سحب/تمرير، التمرير يكسب
 *   والضغطة تتلغي (اهتزاز الإصبع الطبيعي أقل من كده بكتير).
 * - دوسة طبيعية 40–500ms من غير حركة = مقصودة، تتنفذ فور
 *   رفع الإصبع من غير أي تأخير مضاف.
 * - أطول من 500ms = ضغطة مطولة، مش دوسة فتح.
 */
export const TOUCH_MIN_PRESS_MS = 40;
export const TOUCH_MAX_MOVE_DP = 12;
export const TOUCH_LONG_PRESS_MS = 500;
export const TOUCH_REPEAT_GUARD_MS = 350;

export type TouchIntent = 'intentional' | 'accidental' | 'scroll' | 'long';

export function classifyTouch(input: {
  durationMs: number;
  dx: number;
  dy: number;
}): TouchIntent {
  if (Math.abs(input.dx) > TOUCH_MAX_MOVE_DP || Math.abs(input.dy) > TOUCH_MAX_MOVE_DP) {
    return 'scroll';
  }
  if (input.durationMs >= TOUCH_LONG_PRESS_MS) return 'long';
  if (input.durationMs < TOUCH_MIN_PRESS_MS) return 'accidental';
  return 'intentional';
}
