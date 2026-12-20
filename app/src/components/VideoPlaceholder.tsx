import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

/**
 * عنصر نائب هادئ لفيديو قديم أثناء تعطيل الفيديو مؤقتًا
 * (lib/featureFlags): سطح هادئ + أيقونة مرسومة + سطر قصير،
 * بلا مشغّل وبلا زر تشغيل وبلا تحميل للفيديو نفسه.
 * البيانات والملف الأصليان باقيان كما هما على الخادم.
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
  const label = t('reels.videoPaused', {
    defaultValue: 'الفيديو متوقف مؤقتًا',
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
