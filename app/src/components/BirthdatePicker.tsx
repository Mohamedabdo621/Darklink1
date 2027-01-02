import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { useTranslation } from 'react-i18next';
import { BirthdateField } from './BirthdateField';
import { useTheme } from '../contexts/ThemeContext';
import {
  birthdateBounds,
  birthdateFromDate,
  birthdateToDate,
  type BirthdateChangeState,
  type BirthdateValue,
} from '../lib/account/birthdate';
import { fonts, radius, spacing } from '../theme';

/**
 * منتقي تاريخ الميلاد الأصلي عبر @expo/ui (متوافق Expo SDK 58) —
 * بديل عجلات BirthdateWheels اللي اتشالت:
 * - أندرويد: حوار Material 3 أصلي (Jetpack Compose) بيفتح بدوسة
 *   الصف، وبيقفل بالتأكيد أو الإلغاء. لون التمييز من الثيم
 *   (primary) والوضع الداكن/الفاتح من ثيم التطبيق (themeVariant)
 *   مش من النظام، وأزرار التأكيد/الإلغاء بلغة التطبيق. عنوان
 *   الحوار نفسه («اختر التاريخ») بلغة الجهاز — حدّ معروف في
 *   المنتقي الأصلي.
 * - iOS: نفس الحزمة بترسم SwiftUI inline (presentation بتتجاهل
 *   هناك)، فالمنتقي بيظهر تحت الصف مع زر «تمام» للقفل، والاختيار
 *   بيطبق حيًا.
 * - الويب له ملف منفصل BirthdatePicker.web.tsx (حزمة @expo/ui
 *   بترجع null على الويب).
 * الحدود من birthdateBounds: أقصى تاريخ = من ١٦ سنة بالضبط
 * (بوابة ١٦+) وأدنى = من ١٠٠ سنة. القفل (مرة التغيير مستخدمة)
 * بيمنع الفتح أصلًا، والحفظ على الخادم هو اللي بيحسب المرة.
 */
export function BirthdatePicker({
  value,
  onChange,
  disabled = false,
  changeState,
}: {
  value: BirthdateValue;
  onChange: (v: BirthdateValue) => void;
  disabled?: boolean;
  changeState: BirthdateChangeState;
}) {
  const { colors, resolved } = useTheme();
  const { i18n } = useTranslation();
  const ar = !!i18n.language?.startsWith('ar');
  const [open, setOpen] = useState(false);
  const bounds = useMemo(() => birthdateBounds(value), [value]);
  const isAndroid = Platform.OS === 'android';

  return (
    <>
      <BirthdateField
        value={value}
        disabled={disabled}
        changeState={changeState}
        onPress={() => {
          if (!disabled) setOpen(true);
        }}
      />
      {open && !disabled ? (
        <DateTimePicker
          value={birthdateToDate(value)}
          mode="date"
          presentation="dialog"
          display={isAndroid ? 'default' : 'inline'}
          minimumDate={bounds.minimumDate}
          maximumDate={bounds.maximumDate}
          accentColor={colors.primary}
          themeVariant={resolved}
          locale={ar ? 'ar_EG' : 'en_US'}
          positiveButton={{ label: ar ? 'تمام' : 'Done' }}
          negativeButton={{ label: ar ? 'إلغاء' : 'Cancel' }}
          onValueChange={(_event, selected) => {
            // أندرويد: التأكيد بيقفل الحوار. iOS: اختيار حي والمنتقي
            // يفضل مفتوح لحد «تمام».
            if (isAndroid) setOpen(false);
            onChange(birthdateFromDate(selected));
          }}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
      {open && !disabled && !isAndroid ? (
        <TouchableOpacity
          style={[styles.done, { backgroundColor: colors.primary }]}
          activeOpacity={0.85}
          onPress={() => setOpen(false)}>
          <Text style={[styles.doneText, { color: colors.onPrimary }]}>
            {ar ? 'تمام' : 'Done'}
          </Text>
        </TouchableOpacity>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  done: {
    borderRadius: radius.full,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
  },
  doneText: { fontSize: fonts.sizes.md, fontWeight: '800' },
});
