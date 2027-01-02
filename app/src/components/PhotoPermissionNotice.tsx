import React, { useMemo } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';

/**
 * رفض إذن الصور — شرح هادي جوّه الشاشة (مش تنبيه مقاطع) وزر يفتح
 * إعدادات الهاتف على طول، وزر «مش دلوقتي» بيخفيه. نفس الشكل في كل
 * مكان اختيار صورة: تعديل الملف، إكمال الملف، بوست، قصة، كاميرا.
 * الهدفين ≥44، والنص بيلف مع اتجاه التطبيق (عربي/إنجليزي) والثيمين.
 */
export function PhotoPermissionNotice({ onDismiss }: { onDismiss: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.headRow}>
        <Ionicons name="images-outline" size={22} color={colors.primaryBright} />
        <Text style={styles.title}>{t('misc.photoPermissionTitle')}</Text>
      </View>
      <Text style={styles.body}>{t('misc.photoPermissionBody')}</Text>
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.settingsBtn}
          accessibilityRole="button"
          onPress={() => {
            // الويب مفيهوش إعدادات نظام — الفشل هنا صامت والشرح يفضل
            void Linking.openSettings().catch(() => {});
          }}>
          <Text style={styles.settingsText}>{t('camera.openSettings')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.dismissBtn}
          accessibilityRole="button"
          onPress={onDismiss}>
          <Text style={styles.dismissText}>{t('misc.notNow')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
      gap: spacing.sm,
    },
    headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
      flexShrink: 1,
    },
    body: { color: colors.muted, fontSize: fonts.sizes.sm, lineHeight: 21 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    settingsBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: colors.primary,
    },
    settingsText: { color: colors.onPrimary, fontWeight: '700', fontSize: fonts.sizes.sm },
    dismissBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: colors.glass,
    },
    dismissText: { color: colors.muted, fontWeight: '700', fontSize: fonts.sizes.sm },
  });
