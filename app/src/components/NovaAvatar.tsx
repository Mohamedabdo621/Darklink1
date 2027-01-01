import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';

export type NovaExpression =
  | 'idle'
  | 'thinking'
  | 'typing'
  | 'speaking'
  | 'happy'
  | 'surprised'
  | 'error'
  | 'listening'
  | 'greeting';

const SOURCES: Record<NovaExpression, number> = {
  idle: require('../../assets/nova-idle.gif'),
  thinking: require('../../assets/nova-thinking.gif'),
  typing: require('../../assets/nova-answering.gif'),
  speaking: require('../../assets/nova-answering.gif'),
  happy: require('../../assets/nova-celebrate.gif'),
  surprised: require('../../assets/nova-dontknow.gif'),
  error: require('../../assets/nova-error.gif'),
  listening: require('../../assets/nova-greeting.gif'),
  greeting: require('../../assets/nova-greeting.gif'),
};

/**
 * Nova بشكلها ثلاثي الأبعاد المتحرك، بحالات تعبيرية وانتقال ناعم.
 * طبقتان فقط أثناء التبديل ثم تُزال القديمة، فلا تتراكم GIFs تعمل
 * في الخلفية ولا يهنج التمرير. تقليل الحركة يوقف تشغيل GIF نفسه.
 */
export function NovaAvatar({
  expression,
  size = 40,
  style,
}: {
  expression: NovaExpression;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [current, setCurrent] = useState(expression);
  const [previous, setPrevious] = useState<NovaExpression | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [fade] = useState(() => new Animated.Value(1));
  const [scale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => { if (alive) setReduceMotion(enabled); })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { alive = false; sub.remove(); };
  }, []);

  if (expression !== current) {
    setPrevious(reduceMotion ? null : current);
    setCurrent(expression);
  }

  useEffect(() => {
    if (reduceMotion) {
      fade.setValue(1);
      scale.setValue(1);
      return;
    }
    if (!previous) return;
    fade.setValue(0);
    scale.setValue(0.94);
    const anim = Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => { if (finished) setPrevious(null); });
    return () => anim.stop();
  }, [current, fade, previous, reduceMotion, scale]);

  return (
    <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden>
      {previous ? (
        <Image
          source={SOURCES[previous]}
          style={[StyleSheet.absoluteFill, { width: size, height: size }]}
          contentFit="contain"
          autoplay={!reduceMotion}
        />
      ) : null}
      <Animated.View
        style={{
          width: size,
          height: size,
          opacity: fade,
          transform: [{ scale }],
        }}>
        <Image
          source={SOURCES[current]}
          style={{ width: size, height: size }}
          contentFit="contain"
          autoplay={!reduceMotion}
          transition={0}
        />
      </Animated.View>
    </View>
  );
}
