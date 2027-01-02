import React from 'react';
import { StyleSheet, TouchableOpacity, View, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../contexts/ThemeContext';
import { radius } from '../theme';
import { useOncePress } from '../lib/guards/actionGuard';

export type GlassIconName = React.ComponentProps<typeof Ionicons>['name'];

type CommonProps = {
  name: GlassIconName;
  /** حجم الأيقونة (px) — حجم الزر بيتحسب منه */
  size?: number;
  color?: string;
  danger?: boolean;
  /** على خلفية سوداء/صورة (عارض الستوري والوسائط): زجاج أبيض وأيقونة بيضاء */
  inverse?: boolean;
  style?: ViewStyle;
};

/** زر أيقونة موحّد هادي: أيقونة خط رفيع بلون النص على سطح خفيف
 *  من الثيم، بلا إطار ولا توهج (البنفسجي للنشط والمهم بس). */
export function GlassIconButton({
  name,
  size = 20,
  color,
  danger,
  inverse,
  onPress,
  circular,
  style,
  hitSlop,
  accessibilityLabel,
}: CommonProps & {
  onPress: () => void;
  circular?: boolean;
  hitSlop?: number;
  /** وصف لقارئ الشاشة — إجباري، الزر أيقونة بس */
  accessibilityLabel: string;
}) {
  const { colors } = useTheme();
  const guardedPress = useOncePress(onPress, 450);
  const iconColor =
    color ?? (danger ? colors.danger : inverse ? colors.white : colors.text);
  const box = Math.max(30, size + 14);
  // هدف لمس ≥44 دايمًا من غير ما الصندوق المرئي يكبر: hitSlop
  // الافتراضي بيتحسب من حجم الصندوق (أيقونة 16 → صندوق 30 → 7).
  const defaultHitSlop = Math.max(6, Math.ceil((44 - box) / 2));
  return (
    <TouchableOpacity
      onPress={guardedPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={hitSlop ?? defaultHitSlop}
      style={[
        styles.box,
        {
          width: box,
          height: box,
          borderRadius: circular ? box / 2 : radius.md,
          backgroundColor: inverse ? 'rgba(255,255,255,0.15)' : colors.surfaceLight,
        },
        style,
      ]}>
      <Ionicons name={name} size={size} color={iconColor} />
    </TouchableOpacity>
  );
}

/** شريحة أيقونة صغيرة هادية (مش للضغط) — جنب عناوين الأقسام وصفوف القوائم */
export function GlassIconChip({ name, size = 15, color, danger, inverse, style }: CommonProps) {
  const { colors } = useTheme();
  const iconColor =
    color ?? (danger ? colors.danger : inverse ? colors.white : colors.text);
  const box = size + 12;
  return (
    <View
      style={[
        styles.box,
        {
          width: box,
          height: box,
          borderRadius: radius.sm,
          backgroundColor: inverse ? 'rgba(255,255,255,0.15)' : colors.surfaceLight,
        },
        style,
      ]}>
      <Ionicons name={name} size={size} color={iconColor} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});
