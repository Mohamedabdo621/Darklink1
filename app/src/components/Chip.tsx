// DARKLINK — شيب (Chip) موحّد (إعادة تصميم 2026-12-11)
// pill: حبة مملية — النشط على tint لافندر ونص primaryBright، والباقي
// على surfaceLight ونص باهت. text: نص بس من غير خلفية (تبويبات الفيد).
import React from 'react';
import { Pressable, StyleSheet, Text, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, radius, spacing } from '../theme';

export function Chip({
  label,
  active,
  onPress,
  variant = 'pill',
  style,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  variant?: 'pill' | 'text';
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onPress?.();
      }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.base,
        variant === 'pill'
          ? {
              backgroundColor: active ? colors.tint : colors.surfaceLight,
              borderRadius: radius.full,
              paddingHorizontal: spacing.lg,
            }
          : { paddingHorizontal: spacing.sm },
        pressed && { opacity: 0.65 },
        style,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}>
      <Text
        style={{
          color: active ? colors.primaryBright : colors.muted,
          fontSize: fonts.sizes.sm,
          fontWeight: fonts.weights.medium,
          fontFamily: fonts.family.arabic,
        }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
});
