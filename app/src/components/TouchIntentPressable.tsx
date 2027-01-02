import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  classifyTouch,
  TOUCH_LONG_PRESS_MS,
  TOUCH_MAX_MOVE_DP,
  TOUCH_REPEAT_GUARD_MS,
} from '../lib/guards/touchIntent';

/**
 * منطقة لمس فاهمة النية بـGesture Handler (على خيط الواجهة):
 * - الحركة أكتر من 12dp تلغي الضغطة — التمرير يكسب دايمًا،
 *   فالسحب على القائمة عمره ما يفتح شات بالغلط.
 * - اللمس الخاطف أقصر من 40ms يترفض (لمسة عابرة).
 * - الدوسة الطبيعية تتنفذ فور رفع الإصبع من غير تأخير مضاف.
 * - الضغطة المطولة (500ms) منفصلة وحصرية مع الدوسة، فمفيش
 *   فتح + قائمة في نفس اللمسة.
 * - حارس تكرار 350ms لكل منطقة لوحدها ضد الفتح المزدوج.
 * الويب: Pressable عادي (نقرة الفأرة مقصودة بطبيعتها + hover).
 *
 * ملحوظة تركيب: ما تحطش أزرار تفاعلية جواها — خليها إخوات
 * براها في نفس الصف، عشان لمسة الزر ما توصلش لمنطقة الفتح.
 */
export function TouchIntentPressable({
  onPress,
  onLongPress,
  style,
  pressedStyle,
  accessibilityLabel,
  onHoverIn,
  onHoverOut,
  children,
}: {
  onPress: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  onHoverIn?: () => void;
  onHoverOut?: () => void;
  children: React.ReactNode;
}) {
  const [pressed, setPressed] = useState(false);
  const beginRef = useRef({ at: 0, x: 0, y: 0 });
  const lastAcceptedRef = useRef(0);
  // أحدث callbacks من غير إعادة بناء الإيماءة مع كل رسم
  const cbRef = useRef({ onPress, onLongPress });
  useEffect(() => {
    cbRef.current = { onPress, onLongPress };
  }, [onPress, onLongPress]);

  const hasLongPress = !!onLongPress;
  /* eslint-disable react-hooks/refs, react-hooks/purity -- callbacks الإيماءة بتتنادى من أحداث اللمس مش أثناء الريندر */
  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(TOUCH_MAX_MOVE_DP)
      .maxDuration(TOUCH_LONG_PRESS_MS)
      .onBegin((e) => {
        beginRef.current = { at: Date.now(), x: e.absoluteX, y: e.absoluteY };
        setPressed(true);
      })
      .onEnd((e, success) => {
        if (!success) return;
        const intent = classifyTouch({
          durationMs: Date.now() - beginRef.current.at,
          dx: e.absoluteX - beginRef.current.x,
          dy: e.absoluteY - beginRef.current.y,
        });
        if (intent !== 'intentional') return;
        const now = Date.now();
        if (now - lastAcceptedRef.current < TOUCH_REPEAT_GUARD_MS) return;
        lastAcceptedRef.current = now;
        cbRef.current.onPress();
      })
      .onFinalize(() => setPressed(false));
    if (!hasLongPress) return tap;
    const longPress = Gesture.LongPress()
      .runOnJS(true)
      .minDuration(TOUCH_LONG_PRESS_MS)
      .maxDistance(TOUCH_MAX_MOVE_DP)
      .onBegin(() => setPressed(true))
      .onStart(() => cbRef.current.onLongPress?.())
      .onFinalize(() => setPressed(false));
    // الحصرية: أول إيماءة تكسب — مطولة يعني مفيش فتح، ودوسة
    // سريعة يعني مفيش قائمة.
    return Gesture.Exclusive(longPress, tap);
  }, [hasLongPress]);
  /* eslint-enable react-hooks/refs, react-hooks/purity */

  if (Platform.OS === 'web') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onHoverIn={onHoverIn}
        onHoverOut={onHoverOut}
        onLongPress={onLongPress}
        onPress={onPress}
        style={({ pressed: p }) => [style, p && pressedStyle]}>
        {children}
      </Pressable>
    );
  }

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'activate') cbRef.current.onPress();
        }}
        style={[style, pressed && pressedStyle]}>
        {children}
      </View>
    </GestureDetector>
  );
}
