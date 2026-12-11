// DARKLINK — شريط إجراءات وضع التحديد (إعادة تصميم 2026-12-11)
// نموذج واتساب: الضغطة المطوّلة بتدخّل وضع التحديد، والشريط العلوي
// بيتحوّل لشريط إجراءات فيه عدد المحدد + الأكشنات. X أو رجوع بيخرج.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

export interface ActionBarAction {
  key: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export function ActionBar({
  count,
  countLabel,
  actions,
  onClose,
}: {
  count: number;
  countLabel: string;
  actions: ActionBarAction[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: colors.surface, borderBottomColor: colors.stroke },
      ]}>
      <Pressable
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          onClose();
        }}
        hitSlop={8}
        style={styles.iconBtn}
        accessibilityLabel="close selection">
        <Ionicons name="close" size={24} color={colors.text} />
      </Pressable>
      <Text style={[styles.count, { color: colors.text }]}>
        {countLabel.replace('{{count}}', String(count))}
      </Text>
      <View style={{ flex: 1 }} />
      {actions.map((a) => (
        <Pressable
          key={a.key}
          onPress={() => {
            if (a.disabled) return;
            Haptics.selectionAsync().catch(() => {});
            a.onPress();
          }}
          hitSlop={4}
          disabled={a.disabled}
          style={({ pressed }) => [
            styles.iconBtn,
            pressed && { opacity: 0.6 },
            a.disabled && { opacity: 0.35 },
          ]}
          accessibilityLabel={a.label}>
          <Ionicons
            name={a.icon}
            size={22}
            color={a.danger ? colors.danger : colors.text}
          />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
});
