import React, { useRef } from 'react';
import { Platform, Pressable, type PressableProps } from 'react-native';

/**
 * ضغطة مقصودة لصفوف الأشخاص: الدخول للملف بلمسة طبيعية ثابتة بس.
 * اللمسة العابرة الخفيفة (أقصر من 110ms) أو أي حركة ولو بسيطة
 * (أكتر من 4dp) أثناء اللمس أو لمسات متكررة سريعة لا تنفّذ
 * الضغطة — الدخول للبروفايل بلمسة مقصودة طبيعية ثابتة بس
 * (Alex: «اقل لمسه في البحث بيدخل الملف الشخصي»). الضغطة
 * الطبيعية تتنفذ فور رفع الإصبع من غير أي تأخير مضاف.
 */
const MIN_PRESS_MS = 110;
const MAX_MOVE_DP = 4;
const REPEAT_GUARD_MS = 800;

/** آخر ضغطة مقبولة على أي صف شخص — يمنع الدخول المكرر بلمسات سريعة */
let lastAcceptedAt = 0;

export function IntentionalPressable({ onPress, ...rest }: PressableProps) {
  const startRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const cancelledRef = useRef(false);

  return (
    <Pressable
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
        if (now - lastAcceptedAt < REPEAT_GUARD_MS) return;
        lastAcceptedAt = now;
        onPress?.(e);
      }}
    />
  );
}
