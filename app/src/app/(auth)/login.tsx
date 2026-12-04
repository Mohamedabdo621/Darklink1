import React, { useState, useMemo } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, NeonInput, Screen } from '../../components/ui';
import { WebAuthShell } from '../../components/WebAuthShell';
import { isSupabaseConfigured } from '../../lib/supabase';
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
  const [emailErr, setEmailErr] = useState('');

  const submit = async () => {
    if (!isSupabaseConfigured) {
      appAlert('DARKLINK', 'Supabase is not configured yet (stage: backend deploy).');
      return;
    }
    if (!isValidEmail(email)) {
      setEmailErr(t('auth.invalidEmail'));
      return;
    }
    setEmailErr('');
    setBusy(true);
    const res = await signIn(email, password);
    setBusy(false);
    if (!res.ok) {
      if (res.errorKey === 'auth.emailNotConfirmed') {
        router.push({ pathname: '/(auth)/check-email', params: { email, mode: 'signup' } });
        return;
      }
      appAlert(t('common.error'), res.raw ? `${t(res.errorKey)}

${res.raw}` : t(res.errorKey));
      return;
    }
    router.replace('/(tabs)/home');
  };

  const form = (
    <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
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
        />
        <NeonInput
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="password"
          placeholder="••••••••"
        />

        <TouchableOpacity
          onPress={() => router.push('/(auth)/forgot-password')}
          style={{ alignSelf: 'flex-end', marginBottom: spacing.lg }}>
          <Text style={{ color: colors.primaryBright, fontFamily: fonts.families.jakartaSemiBold }}>{t('auth.forgotPassword')}</Text>
        </TouchableOpacity>

        <NeonButton title={t('auth.login')} onPress={submit} loading={busy} />

        <View style={styles.footer}>
          <Text style={{ color: colors.muted, fontFamily: fonts.families.jakarta }}>{t('auth.noAccount')} </Text>
          <TouchableOpacity onPress={() => router.push('/(auth)/register')}>
            <Text style={{ color: colors.accent, fontFamily: fonts.families.jakartaBold }}>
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
    fontFamily: fonts.families.jakartaBold,
    marginTop: spacing.lg,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: spacing.xl,
  },
});
