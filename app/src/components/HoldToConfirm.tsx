// DARKLINK — تأكيد بالضغط المطول للأفعال المدمّرة: شريط تقدم
// هادي بيتملى وانت ضاغط، والإفلات قبل الاكتمال بيلغي. دوسة
// عادية ما تعملش حاجة، وإمكانية الوصول: فعل مخصص بنفس النتيجة.
import React, { useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

export function HoldToConfirm({
  onConfirm,
  holdMs = 1200,
  style,
  children,
  accessibilityLabel,
}: {
  onConfirm: () => void;
  holdMs?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const doneRef = useRef(false);

  const start = () => {
    doneRef.current = false;
    progress.setValue(0);
    animRef.current = Animated.timing(progress, {
      toValue: 1,
      duration: holdMs,
      useNativeDriver: false,
    });
    animRef.current.start(({ finished }) => {
      if (finished && !doneRef.current) {
        doneRef.current = true;
        onConfirm();
      }
    });
  };
  const cancel = () => {
    animRef.current?.stop();
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={[{ name: 'activate', label: accessibilityLabel }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'activate') onConfirm();
      }}
      onPressIn={start}
      onPressOut={cancel}
      style={[{ overflow: 'hidden', minHeight: 44 }, style]}>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          start: 0,
          width: progress.interpolate({
            inputRange: [0, 1],
            outputRange: ['0%', '100%'],
          }),
          backgroundColor: colors.danger,
          opacity: 0.16,
        }}
      />
      {children}
    </Pressable>
  );
}
