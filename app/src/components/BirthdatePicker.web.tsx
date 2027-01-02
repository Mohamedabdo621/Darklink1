import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BirthdateField } from './BirthdateField';
import {
  birthdateBounds,
  birthdateIso,
  parseBirthdateIso,
  type BirthdateChangeState,
  type BirthdateValue,
} from '../lib/account/birthdate';

/**
 * نسخة الويب من منتقي تاريخ الميلاد: حزمة @expo/ui بترجع null على
 * الويب، فهنا منتقي المتصفح الأصلي (<input type="date">) شفاف فوق
 * صف التاريخ نفسه — دوسة الصف بتفتح منتقي المتصفح. نفس الحدود
 * (أقصى = من ١٦ سنة، بوابة ١٦+) ونفس القفل عند استخدام مرة
 * التغيير. الناتيف في BirthdatePicker.tsx.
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
  const { t } = useTranslation();
  const bounds = useMemo(() => birthdateBounds(value), [value]);
  const toIso = (d: Date) =>
    birthdateIso({
      day: d.getDate(),
      month: d.getMonth() + 1,
      year: d.getFullYear(),
    });

  const overlay = React.createElement('input', {
    type: 'date',
    value: birthdateIso(value),
    min: toIso(bounds.minimumDate),
    max: toIso(bounds.maximumDate),
    disabled,
    'aria-label': t('completeProfile.birthdate'),
    onChange: (e: { target: { value: string } }) => {
      const picked = parseBirthdateIso(e.target.value);
      if (picked) onChange(picked);
    },
    style: {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      opacity: 0,
      cursor: disabled ? 'default' : 'pointer',
    } as React.CSSProperties,
  });

  return (
    <BirthdateField
      value={value}
      disabled={disabled}
      changeState={changeState}
      overlay={overlay}
    />
  );
}
