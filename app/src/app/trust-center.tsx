import React, { useMemo } from 'react';
import {
  I18nManager,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, Screen } from '../components/ui';
import { GlassIconChip, type GlassIconName } from '../components/GlassIconButton';
import { TRUST_DOCS, type TrustDocId } from '../lib/trustCenterDocs';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

const DOCS: {
  id: TrustDocId;
  icon: GlassIconName;
  titleKey: string;
  subtitleKey: string;
}[] = [
  { id: 'privacy', icon: 'shield-checkmark-outline', titleKey: 'trustCenter.privacyTitle', subtitleKey: 'trustCenter.privacySubtitle' },
  { id: 'terms', icon: 'document-text-outline', titleKey: 'trustCenter.termsTitle', subtitleKey: 'trustCenter.termsSubtitle' },
  { id: 'community', icon: 'people-outline', titleKey: 'trustCenter.communityTitle', subtitleKey: 'trustCenter.communitySubtitle' },
  { id: 'wallet', icon: 'diamond-outline', titleKey: 'trustCenter.walletTitle', subtitleKey: 'trustCenter.walletSubtitle' },
  { id: 'ai', icon: 'sparkles-outline', titleKey: 'trustCenter.aiTitle', subtitleKey: 'trustCenter.aiSubtitle' },
  { id: 'deletion', icon: 'trash-outline', titleKey: 'trustCenter.deletionTitle', subtitleKey: 'trustCenter.deletionSubtitle' },
];

/** عرض نص ماركداون خفيف: عناوين ## ونقط - ونص عريض **..** */
function inlineBold(text: string, prefix: string): React.ReactNode {
  const parts = text.split('**');
  return parts.map((p, j) =>
    j % 2 === 1 ? (
      <Text key={`${prefix}-${j}`} style={{ fontFamily: fonts.families.jakartaBold }}>
        {p}
      </Text>
    ) : (
      p
    ),
  );
}

function DocBody({ text, styles }: { text: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View>
      {text.split('\n').map((line, i) => {
        if (line.startsWith('## ')) {
          return (
            <Text key={i} style={styles.h2}>
              {inlineBold(line.slice(3), `h${i}`)}
            </Text>
          );
        }
        if (line.startsWith('- ')) {
          return (
            <View key={i} style={styles.bulletRow}>
              <Text style={styles.bulletDot}>•</Text>
              <Text style={styles.body}>{inlineBold(line.slice(2), `b${i}`)}</Text>
            </View>
          );
        }
        if (!line.trim()) return <View key={i} style={{ height: 8 }} />;
        return (
          <Text key={i} style={styles.body}>
            {inlineBold(line, `p${i}`)}
          </Text>
        );
      })}
    </View>
  );
}

/** مركز الثقة والخصوصية — 6 بطاقات، كل بطاقة تفتح مستندًا كاملًا.
 *  ملاحظة: النصوص مسودات بانتظار موافقة أليكس قبل النشر النهائي. */
export default function TrustCenter() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const { doc } = useLocalSearchParams<{ doc?: string }>();
  const docId = (doc as TrustDocId | undefined) ?? null;
  const lang = i18n.language === 'ar' ? 'ar' : 'en';

  if (docId && TRUST_DOCS[docId]) {
    const meta = DOCS.find((d) => d.id === docId);
    return (
      <Screen title={meta ? t(meta.titleKey) : t('trustCenter.title')}>
        <ScrollView showsVerticalScrollIndicator={false}>
          <DocBody text={TRUST_DOCS[docId][lang]} styles={styles} />
          <View style={{ height: spacing.xxl }} />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen title={t('trustCenter.title')}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={styles.subtitle}>{t('trustCenter.subtitle')}</Text>
        {DOCS.map((d) => (
          <TouchableOpacity
            key={d.id}
            onPress={() => router.push({ pathname: '/trust-center', params: { doc: d.id } })}>
            <GlowCard>
              <View style={styles.cardRow}>
                <GlassIconChip name={d.icon} size={16} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{t(d.titleKey)}</Text>
                  <Text style={styles.cardSubtitle}>{t(d.subtitleKey)}</Text>
                </View>
                {I18nManager.isRTL ? (
                  <ChevronLeft size={20} color={colors.muted} />
                ) : (
                  <ChevronRight size={20} color={colors.muted} />
                )}
              </View>
            </GlowCard>
          </TouchableOpacity>
        ))}
        <View style={{ height: spacing.xxl }} />
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    subtitle: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      lineHeight: 22,
      marginBottom: spacing.md,
      fontFamily: fonts.families.jakarta,
    },
    cardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
    },
    cardTitle: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontFamily: fonts.families.jakartaBold,
    },
    cardSubtitle: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      lineHeight: 19,
      marginTop: 2,
      fontFamily: fonts.families.inter,
    },
    h2: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontFamily: fonts.families.jakartaBold,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    body: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 26,
      marginBottom: spacing.sm,
      fontFamily: fonts.families.jakarta,
    },
    bulletRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    bulletDot: { color: colors.accent, fontSize: fonts.sizes.md, lineHeight: 26, fontFamily: fonts.families.jakartaBold },
  });
