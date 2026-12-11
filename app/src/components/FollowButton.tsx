// DARKLINK — زر متابعة موحّد (إعادة تصميم 2026-12-11)
// حبة لافندر مملية «متابعة» → بتتحوّل لحبة هادية «أتابعه ✓» بعد المتابعة.
// عرضي بس — المنطق (toggleFollow) بييجي من الشاشة عبر onPress.
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, radius, spacing } from '../theme';

export function FollowButton({
  following,
  onPress,
  disabled,
}: {
  following: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: following ? colors.surfaceLight : colors.accent },
        pressed && { opacity: 0.7 },
        disabled && { opacity: 0.5 },
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: following }}>
      <Text
        style={[
          styles.label,
          { color: following ? colors.text : colors.onPrimary },
        ]}>
        {following ? t('timeline.following') : t('timeline.follow')}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: 40,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
  },
  label: {
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
});
