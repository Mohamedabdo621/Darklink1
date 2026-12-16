// DARKLINK — شاشة تحميل الفتح (نمط واتساب، معتمدة 2026-12-16):
// خلفية سادة بلون الثيم، الأيقونة في النص واسم DARKLINK تحتها،
// وخمس نقط تحميل هادية تحت خالص. بتظهر بس أثناء تحميل الجلسة
// الحقيقي في بوابة الفتح — مفيش تأخير مصطنع بيبطّئ الدخول.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import { fonts } from '../theme';

const ICON = require('../../assets/icon.png');
const DOTS = [0, 1, 2, 3, 4];

export function AppLoading() {
  const { colors } = useTheme();
  const [reducedMotion, setReducedMotion] = useState(false);
  const [enter] = useState(() => new Animated.Value(0));
  const [dots] = useState(() => DOTS.map(() => new Animated.Value(0.25)));

  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (live) setReducedMotion(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      enter.setValue(1);
      dots.forEach((d) => d.setValue(0.6));
      return;
    }
    const entrance = Animated.timing(enter, {
      toValue: 1,
      duration: 350,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    entrance.start();
    const loops = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 140),
          Animated.timing(dot, {
            toValue: 1,
            duration: 420,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(dot, {
            toValue: 0.25,
            duration: 420,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.delay((DOTS.length - i) * 140),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => {
      entrance.stop();
      loops.forEach((l) => l.stop());
    };
  }, [reducedMotion, enter, dots]);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <Animated.View
        style={{
          alignItems: 'center',
          opacity: enter,
          transform: [
            {
              translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }),
            },
          ],
        }}>
        <Image source={ICON} style={styles.icon} resizeMode="cover" />
        <Text style={[styles.name, { color: colors.text }]}>DARKLINK</Text>
      </Animated.View>
      <View style={styles.dots}>
        {dots.map((dot, i) => (
          <Animated.View
            key={i}
            style={[
              styles.dot,
              {
                backgroundColor: colors.accent,
                opacity: dot,
                transform: [
                  {
                    scale: dot.interpolate({ inputRange: [0.25, 1], outputRange: [0.8, 1.15] }),
                  },
                ],
              },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    width: 112,
    height: 112,
    borderRadius: 26,
  },
  name: {
    marginTop: 18,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    letterSpacing: 3,
  },
  dots: {
    position: 'absolute',
    bottom: 56,
    flexDirection: 'row',
    gap: 8,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
});
