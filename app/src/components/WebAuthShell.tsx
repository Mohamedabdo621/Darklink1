import React, { useMemo } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Gift, IdCard, MessagesSquare, type LucideIcon } from 'lucide-react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { Logo } from './ui';
import { WEB_DESKTOP_BREAKPOINT } from '../lib/useWebLayout';
import { fonts, radius, spacing, type ThemeColors } from '../theme';

/**
 * غلاف الدخول/التسجيل على الويب (ويب بس — على الموبايل الشاشات
 * بتستخدم Screen زي ما هي):
 * - ديسكتوب (≥1024): شاشة مقسومة — لوحة براند (لوجو + مميزات + برومو)
 *   على جهة، والفورم على الجهة التانية.
 * - موبايل ويب: براند مدمج فوق، والفورم تحته.
 * منطق المصادقة نفسه مبيتغيّرش — الغلاف ده شكل بس.
 */

export function WebBrandPanel() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const features: { icon: LucideIcon; title: string; body: string }[] = [
    { icon: IdCard, title: t('onboarding.slide2Title'), body: t('onboarding.slide2Body') },
    { icon: MessagesSquare, title: t('onboarding.slide3Title'), body: t('onboarding.slide3Body') },
    { icon: Gift, title: t('web.featureGemsTitle'), body: t('web.featureGemsBody') },
  ];
  return (
    <LinearGradient
      colors={['#1b0533', '#0d0221', '#030014']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.brandPanel}>
      <Logo size={34} />
      <Text style={styles.heroTitle}>{t('web.heroTitle')}</Text>
      <Text style={styles.heroSubtitle}>{t('web.heroSubtitle')}</Text>
      <View style={styles.features}>
        {features.map((f) => (
          <View key={f.title} style={styles.featureRow}>
            <View style={styles.featureIcon}>
              <f.icon size={22} color={colors.primaryBright} strokeWidth={1.75} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.featureTitle}>{f.title}</Text>
              <Text style={styles.featureBody}>{f.body}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={styles.promoChip}>
        <Text style={styles.promoText}>{t('web.promo')}</Text>
      </View>
    </LinearGradient>
  );
}

export function WebAuthShell({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const isDesktop = Platform.OS === 'web' && width >= WEB_DESKTOP_BREAKPOINT;

  if (!isDesktop) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={styles.mobileWrap}>
        <View style={styles.mobileBrand}>
          <Logo size={32} />
          <Text style={styles.heroSubtitle}>{t('web.heroSubtitle')}</Text>
        </View>
        <View style={styles.formNarrow}>{children}</View>
        <View style={styles.legalRow}>
          <TouchableOpacity onPress={() => router.push('/legal')}>
            <Text style={styles.legalLink}>{t('web.privacy')}</Text>
          </TouchableOpacity>
          <Text style={styles.legalDot}>·</Text>
          <TouchableOpacity onPress={() => router.push('/legal')}>
            <Text style={styles.legalLink}>{t('web.terms')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={styles.split}>
      <View style={styles.splitBrand}>
        <WebBrandPanel />
      </View>
      <ScrollView
        style={styles.splitForm}
        contentContainerStyle={styles.splitFormContent}>
        <View style={styles.formNarrow}>{children}</View>
        <View style={styles.legalRow}>
          <TouchableOpacity onPress={() => router.push('/legal')}>
            <Text style={styles.legalLink}>{t('web.privacy')}</Text>
          </TouchableOpacity>
          <Text style={styles.legalDot}>·</Text>
          <TouchableOpacity onPress={() => router.push('/legal')}>
            <Text style={styles.legalLink}>{t('web.terms')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  brandPanel: {
    flex: 1,
    justifyContent: 'center',
    gap: spacing.lg,
    padding: spacing.xxl,
  },
  heroTitle: {
    color: colors.text,
    fontSize: 34,
    fontFamily: fonts.families.jakartaExtraBold,
    lineHeight: 42,
    textAlign: 'right',
  },
  heroSubtitle: {
    color: colors.muted,
    fontSize: fonts.sizes.lg,
    lineHeight: 26,
    textAlign: 'center',
    fontFamily: fonts.families.jakarta,
  },
  features: { gap: spacing.lg, marginTop: spacing.md },
  featureRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  featureIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakartaBold,
  },
  featureBody: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    lineHeight: 21,
    marginTop: 2,
    fontFamily: fonts.families.inter,
  },
  promoChip: {
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: colors.gold,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: 'rgba(251, 191, 36, 0.07)',
  },
  promoText: {
    color: colors.gold,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.jakartaBold,
    lineHeight: 21,
  },
  split: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.bg,
  },
  splitBrand: { flex: 1, minWidth: 0 },
  splitForm: { width: 480, flexShrink: 0, backgroundColor: colors.bg },
  splitFormContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  mobileWrap: {
    flexGrow: 1,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  mobileBrand: { alignItems: 'center', gap: spacing.md, marginBottom: spacing.xl },
  formNarrow: { width: '100%', maxWidth: 420, alignSelf: 'center' },
  legalRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  legalLink: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontFamily: fonts.families.interSemiBold },
  legalDot: { color: colors.faint },
});
