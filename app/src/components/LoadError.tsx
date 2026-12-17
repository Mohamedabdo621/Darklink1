// DARKLINK — حالة خطأ تحميل موحّدة: بدل الفراغ/الهيكل الأبدي لما
// الجلب يفشل، رسالة هادية + زر إعادة محاولة (وخروج اختياري).
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';
import { Logo, NeonButton } from './ui';

export function LoadError({
  title,
  onRetry,
  onSignOut,
  compact,
}: {
  /** عنوان مخصص — الافتراضي رسالة تحميل عامة */
  title?: string;
  onRetry: () => void;
  onSignOut?: () => void;
  /** نسخة صغيرة جوّه قائمة (من غير شعار) */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View style={[styles.wrap, compact ? styles.compact : null]}>
      {compact ? null : <Logo size={38} />}
      <Text style={[styles.title, { color: colors.text }]}>
        {title ?? t('misc.loadFailed')}
      </Text>
      <Text style={[styles.body, { color: colors.muted }]}>
        {t('misc.checkNetRetry')}
      </Text>
      <NeonButton title={t('common.retry')} onPress={onRetry} />
      {onSignOut ? (
        <TouchableOpacity onPress={onSignOut} style={styles.signOut}>
          <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>
            {t('misc.logout')}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
  },
  compact: { flex: 0 },
  title: {
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  body: { fontSize: fonts.sizes.sm, textAlign: 'center', lineHeight: 20 },
  signOut: { paddingVertical: 12 },
});
