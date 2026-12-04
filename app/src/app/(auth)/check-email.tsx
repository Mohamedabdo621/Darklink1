import React, { useEffect, useState, useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Mail } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, Screen } from '../../components/ui';
import { requestPasswordReset, resendConfirmation } from '../../services/auth';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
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
    if (mode === 'signup') await resendConfirmation(email);
    else await requestPasswordReset(email);
    setBusy(false);
    setSeconds(30);
  };

  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
          <Logo size={30} />
          <View style={styles.mailWrap}>
            <Mail size={44} color={colors.primaryBright} strokeWidth={1.5} />
          </View>
          <Text style={styles.title}>{t('auth.checkEmailTitle')}</Text>
          <Text style={styles.body}>
            {mode === 'signup' ? t('auth.checkEmailBody') : t('auth.checkEmailRecoveryBody')}
          </Text>
          <Text style={{ color: colors.primaryBright, fontFamily: fonts.families.jakartaBold }}>{email}</Text>
          <Text style={styles.spam}>{t('auth.checkSpam')}</Text>
        </View>

        <TouchableOpacity
          onPress={resend}
          disabled={seconds > 0}
          style={{ alignItems: 'center', marginVertical: spacing.md }}>
          <Text style={{ color: seconds > 0 ? colors.faint : colors.accent, fontFamily: fonts.families.jakartaSemiBold }}>
            {seconds > 0 ? t('auth.resendIn', { seconds }) : t('auth.resend')}
          </Text>
        </TouchableOpacity>

        <NeonButton
          title={t('auth.backToLogin')}
          variant="ghost"
          onPress={() => router.replace('/(auth)/login')}
        />
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontFamily: fonts.families.jakartaExtraBold,
    marginTop: spacing.md,
  },
  body: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    fontFamily: fonts.families.jakarta,
  },
  spam: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: spacing.md, fontFamily: fonts.families.inter },
  /** دايرة زجاجية لأيقونة البريد — بديلة للإيموجي */
  mailWrap: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.lg,
  },
});
