import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { HomeSkeleton } from '../components/Skeleton';
import { pushOnce } from '../lib/nav';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

/** شاشة "حسابك موقوف" — بديلة للطرد الصامت: الموقوف بيشوف السبب
 *  والمدة وبيقدر يستأنف من شاشة الدعم من غير ما يسجّل خروج. */
export default function Suspended() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const { session, suspended, signOut, loading } = useAuth();

  if (loading) return <HomeSkeleton />;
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
        <Ionicons name="ban-outline" size={64} color={colors.danger} />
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
        <View style={{ flex: 1 }} />
        <NeonButton
          title={t('suspended.appeal')}
          onPress={() => pushOnce('/support')}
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
      gap: spacing.md,
      paddingTop: spacing.xxl,
      paddingBottom: spacing.lg,
    },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.xl,
      fontWeight: fonts.weights.bold,
      textAlign: 'center',
    },
    subtitle: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      textAlign: 'center',
      lineHeight: 22,
    },
    card: {
      alignSelf: 'stretch',
      paddingVertical: spacing.md,
      marginTop: spacing.sm,
    },
    label: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
    },
    value: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 24,
      marginTop: 2,
    },
    hint: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
      lineHeight: 20,
    },
    contact: {
      color: colors.faint,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
    },
  });
