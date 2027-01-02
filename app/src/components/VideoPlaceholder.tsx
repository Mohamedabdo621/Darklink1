import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

/**
 * عنصر نائب هادئ لفيديو قديم: الفيديو مش جزء من DARKLINK،
 * فالمحتوى القديم بيظهر بسطح هادئ وأيقونة وسطر قصير، بلا
 * مشغّل وبلا زر تشغيل وبلا تحميل للفيديو نفسه.
 */
export function VideoPlaceholder({
  style,
  compact = false,
}: {
  style?: StyleProp<ViewStyle>;
  /** نسخة صغيرة للبلاطات/البطاقات الضيقة: أيقونة فقط بلا نص */
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const label = t('storyCreate.videoPaused', {
    defaultValue: 'فيديو قديم',
  });
  return (
    <View
      style={[styles.root, { backgroundColor: colors.surfaceLight }, style]}
      accessibilityRole="image"
      accessibilityLabel={label}>
      <Ionicons
        name="videocam-off-outline"
        size={compact ? 24 : 34}
        color={colors.muted}
      />
      {compact ? null : (
        <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    overflow: 'hidden',
  },
  label: {
    fontSize: fonts.sizes.sm,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: spacing.md,
  },
});
