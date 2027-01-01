import React, { useRef } from 'react';
import { Platform, Pressable, type PressableProps } from 'react-native';

/**
 * ضغطة مقصودة لصفوف الأشخاص — توازن بعد تجربة Alex على الموبايل:
 * القيم الصارمة القديمة (110ms / 4dp / حارس 800ms) كانت بترفض
 * الدوسة الطبيعية السريعة، فكان بيضغط كتير عشان يدخل البروفايل.
 * دلوقتي: دوسة طبيعية سريعة تدخل من أول مرة، واللي يتلغي بس هو
 * اللمس العابر الخاطف (أقصر من 40ms) أو السحب/التمرير الحقيقي
 * (حركة أكتر من 12dp أثناء اللمس — اهتزاز الإصبع الطبيعي أقل من
 * كده بكتير، والتمرير نفسه بيلغي الضغطة من نظام اللمس أصلاً).
 * حارس التكرار 350ms لكل صف لوحده بيمنع الدخول المزدوج من دوسة
 * واحدة على نفس الصف، ومش بيبلع دوسة صف تاني بعد رجوع سريع —
 * الحارس العام القديم كان بيحبس أي دوسة في أول 350ms بعد أي دوسة
 * مقبولة، فالرجوع والدوس على شخص تاني بسرعة كان بيضيع صامتًا.
 * الضغطة الطبيعية تتنفذ فور رفع الإصبع من غير أي تأخير مضاف.
 */
const MIN_PRESS_MS = 40;
const MAX_MOVE_DP = 12;
const REPEAT_GUARD_MS = 350;

export function IntentionalPressable({ onPress, accessibilityRole = 'button', ...rest }: PressableProps) {
  const startRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const cancelledRef = useRef(false);
  /** آخر ضغطة مقبولة على الصف ده بس — حارس تكرار محلي لا عام */
  const lastAcceptedRef = useRef(0);

  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      {...rest}
      onPressIn={(e) => {
        startRef.current = {
          x: e.nativeEvent.pageX,
          y: e.nativeEvent.pageY,
          at: Date.now(),
        };
        cancelledRef.current = false;
        rest.onPressIn?.(e);
      }}
      onTouchMove={(e) => {
        const start = startRef.current;
        if (
          start &&
          (Math.abs(e.nativeEvent.pageX - start.x) > MAX_MOVE_DP ||
            Math.abs(e.nativeEvent.pageY - start.y) > MAX_MOVE_DP)
        ) {
          cancelledRef.current = true;
        }
        rest.onTouchMove?.(e);
      }}
      onPress={(e) => {
        const now = Date.now();
        // الويب: نقرة فأرة/لوحة مفاتيح مقصودة بطبيعتها، فلا حد أدنى للمدة
        if (Platform.OS !== 'web') {
          if (cancelledRef.current) return;
          const start = startRef.current;
          if (!start || now - start.at < MIN_PRESS_MS) return;
        }
        if (now - lastAcceptedRef.current < REPEAT_GUARD_MS) return;
        lastAcceptedRef.current = now;
        onPress?.(e);
      }}
    />
  );
}
