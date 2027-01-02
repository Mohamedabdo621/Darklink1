import React, { useState, useMemo } from 'react';
import { Platform, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, NeonInput, Screen } from '../../components/ui';
import { WebAuthShell } from '../../components/WebAuthShell';
import { isSupabaseConfigured } from '../../lib/supabase';
import { CaptchaGate } from '../../components/CaptchaGate';
import { isCaptchaConfigured } from '../../lib/captcha';
import { isValidEmail, signUp } from '../../services/auth';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function Register() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ email?: string; password?: string; confirm?: string }>({});

  const submit = async () => {
    const e: typeof errors = {};
    if (!isValidEmail(email)) e.email = t('auth.invalidEmail');
    if (password.length < 8) e.password = t('auth.passwordShort');
    if (confirm !== password) e.confirm = t('auth.passwordMismatch');
    setErrors(e);
    if (Object.keys(e).length) return;
    if (!agree) {
      appAlert(t('common.error'), t('auth.termsRequired'));
      return;
    }
    if (!isSupabaseConfigured) {
      appAlert(t('common.error'), t('auth.serviceUnavailable'));
      return;
    }
    if (isCaptchaConfigured() && !captchaToken) {
      appAlert(t('common.error'), t('auth.captchaRequired'));
      return;
    }
    setBusy(true);
    const res = await signUp(email, password, captchaToken);
    setBusy(false);
    if (!res.ok) {
      appAlert(t('common.error'), t(res.errorKey));
      return;
    }
    if (res.needsConfirm) {
      router.push({ pathname: '/(auth)/check-email', params: { email, mode: 'signup' } });
    } else {
      router.replace('/(tabs)/home');
    }
  };

  const form = (
    <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ flexGrow: 1, paddingTop: spacing.xxl, paddingBottom: spacing.lg }}>
        <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
          <Logo size={32} />
          <Text style={styles.subtitle}>{t('auth.createAccount')}</Text>
        </View>

        <NeonInput
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          error={errors.email}
          placeholder="name@mail.com"
        />
        <NeonInput
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          error={errors.password}
          placeholder="••••••••"
        />
        <NeonInput
          label={t('auth.confirmPassword')}
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          error={errors.confirm}
          placeholder="••••••••"
        />
        <View style={styles.agreeRow}>
          <Switch
            value={agree}
            onValueChange={setAgree}
            trackColor={{ false: colors.surfaceLight, true: colors.primary }}
            thumbColor={colors.white}
          />
          <TouchableOpacity onPress={() => router.push('/legal')} style={{ flex: 1 }}>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
              {t('auth.agreeTerms')}
            </Text>
          </TouchableOpacity>
        </View>

        <CaptchaGate onToken={setCaptchaToken} />
        <NeonButton title={t('auth.createAccount')} onPress={submit} loading={busy} />

        <View style={{ flex: 1 }} />
        <View style={styles.footer}>
          <Text style={{ color: colors.muted }}>{t('auth.haveAccount')} </Text>
          <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
            <Text style={{ color: colors.accent, fontWeight: '700' }}>{t('auth.login')}</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>
  );

  // على الويب: شاشة تسجيل مقسومة (براند + فورم) بدل شاشة الموبايل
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
  agreeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  footer: { flexDirection: 'row', justifyContent: 'center', paddingTop: spacing.xl },
});
