// DARKLINK — حالة فراغ محترمة موحّدة: أيقونة هادية ونص قصير،
// بلا كلام تفسيري وبلا أزرار إجبارية.
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

export function EmptyState({
  icon = 'moon-outline',
  text,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  text: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignItems: 'center',
        marginTop: spacing.xxl,
        gap: spacing.sm,
        paddingHorizontal: spacing.lg,
      }}>
      <Ionicons name={icon} size={34} color={colors.faint} />
      <Text
        style={{
          color: colors.muted,
          textAlign: 'center',
          fontSize: fonts.sizes.md,
          lineHeight: 22,
        }}>
        {text}
      </Text>
    </View>
  );
}
