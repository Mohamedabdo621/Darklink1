import React, { useState, useMemo } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, NeonInput, Screen } from '../../components/ui';
import { WebAuthShell } from '../../components/WebAuthShell';
import { isSupabaseConfigured } from '../../lib/supabase';
import { CaptchaGate } from '../../components/CaptchaGate';
import { isCaptchaConfigured } from '../../lib/captcha';
import { isValidEmail, signIn } from '../../services/auth';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function Login() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [emailErr, setEmailErr] = useState('');

  const submit = async () => {
    if (!isSupabaseConfigured) {
      appAlert(t('common.error'), t('auth.serviceUnavailable'));
      return;
    }
    if (!isValidEmail(email)) {
      setEmailErr(t('auth.invalidEmail'));
      return;
    }
    setEmailErr('');
    if (isCaptchaConfigured() && !captchaToken) {
      appAlert(t('common.error'), t('auth.captchaRequired'));
      return;
    }
    setBusy(true);
    const res = await signIn(email, password, captchaToken);
    setBusy(false);
    if (!res.ok) {
      if (res.errorKey === 'auth.emailNotConfirmed') {
        router.push({ pathname: '/(auth)/check-email', params: { email, mode: 'signup' } });
        return;
      }
      appAlert(t('common.error'), t(res.errorKey));
      return;
    }
    router.replace('/(tabs)/home');
  };

  const form = (
    <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ flexGrow: 1, paddingTop: spacing.xxl, paddingBottom: spacing.lg }}>
        <View style={{ alignItems: 'center', marginBottom: spacing.xxl }}>
          <Logo size={36} />
          <Text style={styles.subtitle}>{t('auth.login')}</Text>
        </View>

        <NeonInput
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          error={emailErr}
          placeholder="name@mail.com"
          testID="login-email"
        />
        <NeonInput
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="password"
          placeholder="••••••••"
          testID="login-password"
        />

        <TouchableOpacity
          onPress={() => router.push('/(auth)/forgot-password')}
          style={{ alignSelf: 'flex-end', marginBottom: spacing.lg }}>
          <Text style={{ color: colors.primaryBright }}>{t('auth.forgotPassword')}</Text>
        </TouchableOpacity>

        <CaptchaGate onToken={setCaptchaToken} />
        <NeonButton title={t('auth.login')} onPress={submit} loading={busy} testID="login-submit" />

        <View style={{ flex: 1 }} />
        <View style={styles.footer}>
          <Text style={{ color: colors.muted }}>{t('auth.noAccount')} </Text>
          <TouchableOpacity onPress={() => router.push('/(auth)/register')}>
            <Text style={{ color: colors.accent, fontWeight: '700' }}>
              {t('auth.register')}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>
  );

  // على الويب: شاشة دخول مقسومة (براند + فورم) بدل شاشة الموبايل
  if (Platform.OS === 'web') return <WebAuthShell>{form}</WebAuthShell>;

  return <Screen>{form}</Screen>;
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  subtitle: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingTop: spacing.xl,
  },
});
