import React, { useEffect, useState, useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, Screen } from '../../components/ui';
import { appAlert } from '../../lib/dialog';
import { requestPasswordReset, resendConfirmation } from '../../services/auth';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
import { Ionicons } from '@expo/vector-icons';
export default function CheckEmail() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { email = '', mode = 'signup' } = useLocalSearchParams<{
    email: string;
    mode: 'signup' | 'recovery';
  }>();
  const [seconds, setSeconds] = useState(30);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (seconds <= 0) return;
    const id = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [seconds]);

  const resend = async () => {
    if (seconds > 0 || busy) return;
    setBusy(true);
    try {
      const res =
        mode === 'signup' ? await resendConfirmation(email) : await requestPasswordReset(email);
      if (!res.ok) {
        // فشل صريح: يظهر للمستخدم والعداد ما يتصفّرش كأنه نجح — يقدر يعيد على طول
        appAlert(t('common.error'), res.raw ? `${t(res.errorKey)}\n\n${res.raw}` : t(res.errorKey));
        return;
      }
      setSeconds(30);
    } catch {
      appAlert(t('common.error'), t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ flex: 1, paddingTop: spacing.xxl, paddingBottom: spacing.lg }}>
        <View style={{ flex: 1 }} />
        <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
          <Logo size={30} />
          <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: colors.glassStrong, alignItems: 'center', justifyContent: 'center', marginTop: spacing.lg }}>
            <Ionicons name="mail-outline" size={44} color={colors.primaryBright} />
          </View>
          <Text style={styles.title}>{t('auth.checkEmailTitle')}</Text>
          <Text style={styles.body}>
            {mode === 'signup' ? t('auth.checkEmailBody') : t('auth.checkEmailRecoveryBody')}
          </Text>
          <Text style={{ color: colors.primaryBright, fontWeight: '700' }}>{email}</Text>
          <Text style={styles.spam}>{t('auth.checkSpam')}</Text>
        </View>

        <NeonButton
          title={t('auth.backToLogin')}
          onPress={() => router.replace('/(auth)/login')}
        />
        <TouchableOpacity
          onPress={resend}
          disabled={seconds > 0 || busy}
          style={{ alignItems: 'center', marginVertical: spacing.md }}>
          <Text style={{ color: seconds > 0 || busy ? colors.faint : colors.accent, fontWeight: '600' }}>
            {seconds > 0 ? t('auth.resendIn', { seconds }) : t('auth.resend')}
          </Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }} />
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.md,
  },
  body: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  spam: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: spacing.md },
});
