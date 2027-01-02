import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { isAppRTL } from '../lib/direction';
import {
  MIN_AGE,
  ageOfBirthdate,
  birthdateChangeText,
  formatBirthdate,
  type BirthdateChangeState,
  type BirthdateValue,
} from '../lib/account/birthdate';
import { fonts, radius, spacing } from '../theme';
import type { ThemeColors } from '../theme';

/**
 * عرض تاريخ الميلاد المشترك (إنشاء الحساب + تعديل البروفايل):
 * عدّاد مرة التغيير الوحيدة، صف تاريخ قابل للدوس بيفتح المنتقي
 * الأصلي، وكبسولة العمر ورسالة تحت ١٦ — نفس المعلومات اللي كانت
 * العجلات بتعرضها، من غير العجلات نفسها. فتح المنتقي نفسه مسؤولية
 * BirthdatePicker (ناتيف) / BirthdatePicker.web (ويب).
 */
export function BirthdateField({
  value,
  disabled = false,
  changeState,
  onPress,
  overlay,
}: {
  value: BirthdateValue;
  disabled?: boolean;
  changeState: BirthdateChangeState;
  /** دوسة الصف — ناتيف بس؛ على الويب الـ overlay هو اللي بيفتح */
  onPress?: () => void;
  /** طبقة فوق الصف كله (حقل تاريخ المتصفح على الويب) */
  overlay?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = !!i18n.language?.startsWith('ar');
  const age = ageOfBirthdate(value);
  const locked = changeState === 'locked';
  const dateText = formatBirthdate(value, ar);

  const row = (
    <>
      <Ionicons name="calendar-outline" size={20} color={colors.muted} />
      <Text style={styles.dateText}>{dateText}</Text>
      {!disabled ? (
        <Ionicons
          name={isAppRTL() ? 'chevron-back' : 'chevron-forward'}
          size={18}
          color={colors.faint}
        />
      ) : null}
      {overlay}
    </>
  );

  return (
    <View>
      <View style={styles.counter}>
        <View
          style={[
            styles.counterDot,
            locked
              ? { borderWidth: 2, borderColor: colors.faint }
              : { backgroundColor: colors.accent },
          ]}
        />
        <Text
          style={[
            styles.counterText,
            { color: locked ? colors.muted : colors.primaryBright },
          ]}>
          {birthdateChangeText(changeState, ar)}
        </Text>
      </View>
      {onPress ? (
        <TouchableOpacity
          style={[styles.row, disabled && styles.rowDisabled]}
          activeOpacity={0.75}
          disabled={disabled}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`${t('completeProfile.birthdate')}: ${dateText}`}
          accessibilityState={{ disabled }}>
          {row}
        </TouchableOpacity>
      ) : (
        <View style={[styles.row, disabled && styles.rowDisabled]}>{row}</View>
      )}
      <View style={[styles.ageCapsule, { backgroundColor: colors.glass }]}>
        <Text style={[styles.ageText, { color: colors.text }]}>
          {ar ? 'عمرك ' : 'You are '}
          <Text style={{ color: colors.primaryBright, fontSize: 22 }}>
            {age}
          </Text>
          {ar ? ' سنة' : ' years old'}
        </Text>
      </View>
      {age < MIN_AGE ? (
        <Text style={[styles.under16, { color: colors.danger }]}>
          {t('completeProfile.underage')}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    counter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      marginBottom: spacing.md,
      paddingHorizontal: spacing.md,
    },
    counterDot: { width: 10, height: 10, borderRadius: 5 },
    counterText: {
      fontSize: fonts.sizes.sm,
      fontWeight: '800',
      textAlign: 'center',
      flexShrink: 1,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: colors.glass,
      borderRadius: 20,
      paddingHorizontal: spacing.lg,
      minHeight: 56,
      paddingVertical: spacing.md,
      position: 'relative',
      overflow: 'hidden',
    },
    rowDisabled: { opacity: 0.55 },
    dateText: {
      flex: 1,
      color: colors.text,
      fontSize: 17,
      fontWeight: '800',
    },
    ageCapsule: {
      alignSelf: 'center',
      borderRadius: radius.full,
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      marginTop: spacing.md,
    },
    ageText: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
    under16: {
      fontSize: fonts.sizes.md,
      fontWeight: '800',
      textAlign: 'center',
      marginTop: spacing.md,
    },
  });
