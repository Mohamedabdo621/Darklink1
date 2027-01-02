import React, { useState, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { appAlert } from '../../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, NeonInput, Screen } from '../../components/ui';
import { isValidEmail, requestPasswordReset } from '../../services/auth';
import { fonts, spacing } from '../../theme';
import { CaptchaGate } from '../../components/CaptchaGate';
import { isCaptchaConfigured } from '../../lib/captcha';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

// أول نموذج على React Hook Form + Zod (توصيل تدريجي): نفس التحقق
// بالظبط (isValidEmail) ونفس الرسائل والسلوك، وباقي النماذج
// تتنقل واحدة واحدة بعد إثبات دي.
export default function ForgotPassword() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);

  const schema = useMemo(
    () =>
      z.object({
        email: z.string().refine(isValidEmail, { message: t('auth.invalidEmail') }),
      }),
    [t],
  );
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<{ email: string }>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
    reValidateMode: 'onSubmit',
  });

  const submit = handleSubmit(async ({ email }) => {
    if (isCaptchaConfigured() && !captchaToken) {
      appAlert(t('common.error'), t('auth.captchaRequired'));
      return;
    }
    setBusy(true);
    const res = await requestPasswordReset(email, captchaToken);
    setBusy(false);
    if (!res.ok) {
      appAlert(t('common.error'), t(res.errorKey));
      return;
    }
    router.push({ pathname: '/(auth)/check-email', params: { email, mode: 'recovery' } });
  });

  return (
    <Screen>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1, paddingTop: spacing.xxl }}>
        <View style={{ flex: 1 }} />
        <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
          <Logo size={30} />
          <Text style={styles.title}>{t('auth.resetTitle')}</Text>
          <Text style={styles.body}>{t('auth.resetBody')}</Text>
        </View>
        <Controller
          control={control}
          name="email"
          render={({ field: { value, onChange } }) => (
            <NeonInput
              label={t('auth.email')}
              value={value}
              onChangeText={onChange}
              keyboardType="email-address"
              autoCapitalize="none"
              error={errors.email?.message ?? ''}
              placeholder="name@mail.com"
            />
          )}
        />
        <CaptchaGate onToken={setCaptchaToken} />
        <NeonButton title={t('auth.send')} onPress={submit} loading={busy} />
        <View style={{ flex: 1 }} />
      </KeyboardAvoidingView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
  },
  body: { color: colors.muted, fontSize: fonts.sizes.md, marginTop: spacing.sm, textAlign: 'center' },
});
