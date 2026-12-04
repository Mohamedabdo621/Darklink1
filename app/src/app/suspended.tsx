import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ban } from 'lucide-react-native';
import { Redirect, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';

/** شاشة "حسابك موقوف" — بديلة للطرد الصامت: الموقوف بيشوف السبب
 *  والمدة وبيقدر يستأنف من شاشة الدعم من غير ما يسجّل خروج. */
export default function Suspended() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const { session, suspended, signOut } = useAuth();

  if (!session) return <Redirect href="/(auth)/login" />;
  if (!suspended) return <Redirect href="/(tabs)/home" />;

  const expiryText = suspended.expiresAt
    ? new Date(suspended.expiresAt).toLocaleDateString(
        i18n.language === 'ar' ? 'ar-EG' : 'en-GB',
        { day: 'numeric', month: 'long', year: 'numeric' },
      )
    : t('suspended.permanent');

  return (
    <Screen>
      <View style={styles.wrap}>
        <View style={styles.iconWrap}>
          <Ban size={52} color={colors.danger} strokeWidth={1.5} />
        </View>
        <Text style={styles.title}>{t('suspended.title')}</Text>
        <Text style={styles.subtitle}>{t('suspended.subtitle')}</Text>
        <View style={styles.card}>
          <Text style={styles.label}>{t('suspended.reasonLabel')}</Text>
          <Text style={styles.value}>
            {suspended.reason ?? t('suspended.noReason')}
          </Text>
          <Text style={[styles.label, { marginTop: spacing.md }]}>
            {t('suspended.expiresLabel')}
          </Text>
          <Text style={styles.value}>{expiryText}</Text>
        </View>
        <Text style={styles.hint}>{t('suspended.appealHint')}</Text>
        <NeonButton
          title={t('suspended.appeal')}
          onPress={() => router.push('/support')}
        />
        <NeonButton
          title={t('suspended.signOut')}
          variant="ghost"
          onPress={() => void signOut()}
        />
        <Text style={styles.contact}>{t('suspended.contactEmail')}</Text>
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
    },
    iconWrap: {
      width: 112,
      height: 112,
      borderRadius: radius.full,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.stroke,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.xl,
      fontFamily: fonts.families.jakartaBold,
      textAlign: 'center',
    },
    subtitle: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      textAlign: 'center',
      lineHeight: 22,
      fontFamily: fonts.families.jakarta,
    },
    card: {
      alignSelf: 'stretch',
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.stroke,
      borderRadius: radius.lg,
      padding: spacing.lg,
      marginTop: spacing.sm,
    },
    label: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontFamily: fonts.families.interSemiBold,
    },
    value: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 24,
      marginTop: 2,
      fontFamily: fonts.families.jakarta,
    },
    hint: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
      lineHeight: 20,
      fontFamily: fonts.families.inter,
    },
    contact: {
      color: colors.faint,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
      fontFamily: fonts.families.inter,
    },
  });
