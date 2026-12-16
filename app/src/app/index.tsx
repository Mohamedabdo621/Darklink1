import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect } from 'expo-router';
import { useAuth, getCachedProfile } from '../contexts/AuthContext';
import { Logo, NeonButton } from '../components/ui';
import { useTranslation } from 'react-i18next';


import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';
const ONBOARDING_KEY = 'darklink.onboardingSeen';

export default function Index() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { session, profile, loading, profileError, suspended, refreshProfile, signOut } =
    useAuth();
  const [seen, setSeen] = useState<boolean | null>(null);
  // تاريخ الميلاد المحفوظ محليًا من آخر جلب ناجح — احتياطي للبوابة:
  // لو الجلب الحالي فشل/اتأخر والنسخة المحفوظة فيها تاريخ ميلاد،
  // مفيش تحويل لصفحة إكمال البيانات. cacheReady=false يعني لسه بنقرا.
  const [cachedBirthdate, setCachedBirthdate] = useState<string | null>(null);
  const [cacheReady, setCacheReady] = useState(false);

  useEffect(() => {
    let live = true;
    getCachedProfile().then((p) => {
      if (!live) return;
      setCachedBirthdate(p?.birthdate ?? null);
      setCacheReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(ONBOARDING_KEY).then((v) => setSeen(v === '1'));
  }, []);

  if (loading || seen === null || !cacheReady) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.xl,
        }}>
        <Logo size={38} />
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center' }}>
          {t('common.tagline')}
        </Text>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!seen) return <Redirect href="/onboarding" />;
  // حساب موقوف من الإدارة — شاشة الإيقاف (قبل بوابة إكمال البيانات)
  if (session && suspended) return <Redirect href="/suspended" />;
  // الجلب فشل (شبكة/قاعدة) — شاشة إعادة محاولة، مش تحويل لصفحة إكمال
  // البيانات (التحويل ده كان بيعمل لوب لما الجلب يفشل).
  if (session && profileError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.lg,
          paddingHorizontal: spacing.xl,
        }}>
        <Logo size={38} />
        <Text
          style={{ color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold, textAlign: 'center' }}>
          {t('misc.profileLoadFailed')}
        </Text>
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center', lineHeight: 20 }}>
          {t('misc.checkNetRetry')}
        </Text>
        <NeonButton title={t('common.retry')} onPress={() => void refreshProfile()} />
        <TouchableOpacity
          onPress={() => void signOut()}
          style={{ paddingVertical: 12 }}>
          <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>{t('misc.logout')}</Text>
        </TouchableOpacity>
      </View>
    );
  }
  // ملفه ناقص تاريخ الميلاد → صفحة إكمال البيانات قبل الدخول
  // (بس لما الجلب يكون نجح — profile موجود من غير birthdate، أو مفيش
  // صف أصلًا من غير خطأ جلب) — ولو النسخة المحفوظة محليًا فيها
  // تاريخ ميلاد، مفيش تحويل أصلًا (الجلب الحالي غالبًا فشل/اتأخر).
  if (session && !profile?.birthdate && !cachedBirthdate)
    return <Redirect href="/complete-profile" />;
  if (session) return <Redirect href="/(tabs)/home" />;
  return <Redirect href="/(auth)/login" />;
}

export { ONBOARDING_KEY };
