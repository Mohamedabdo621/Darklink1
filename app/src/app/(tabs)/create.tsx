// شاشة الإنشاء — زر + في نص الشريط السفلي (إعادة تصميم 2026-12-04).
// مش تبويب حقيقي: خيارين بس (منشور / قصة)، من غير لايف ولا فيديو.
// Vibely (2026-12-04): أيقونات Lucide + خط Jakarta + شيبس أيقونات دائرية.
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Aperture, ChevronRight, Pencil, X } from 'lucide-react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../../components/ui';
import { fonts, radius, spacing } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

export default function Create() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  return (
    <Screen>
      {/* هيدر خاص: دي شاشة تبويب، فزر الرجوع العادي (router.back)
          مش مضمون هنا — زرار الإغلاق بيرجع للرئيسية صراحة. */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('create.title')}</Text>
        <TouchableOpacity onPress={() => router.push('/(tabs)/home')} hitSlop={8}>
          <X size={28} color={colors.text} />
        </TouchableOpacity>
      </View>
      <View style={{ gap: spacing.md, marginTop: spacing.lg }}>
        <GlowCard>
          <TouchableOpacity
            style={styles.option}
            onPress={() => router.push('/compose-post')}>
            <View style={styles.iconChip}>
              <Pencil size={24} color={colors.primaryBright} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>{t('create.newPost')}</Text>
              <Text style={styles.optionDesc}>{t('create.newPostDesc')}</Text>
            </View>
            <ChevronRight size={22} color={colors.muted} />
          </TouchableOpacity>
        </GlowCard>
        <GlowCard>
          <TouchableOpacity
            style={styles.option}
            onPress={() => router.push('/story-new')}>
            <View style={styles.iconChip}>
              <Aperture size={24} color={colors.primaryBright} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>{t('create.newStory')}</Text>
              <Text style={styles.optionDesc}>{t('create.newStoryDesc')}</Text>
            </View>
            <ChevronRight size={22} color={colors.muted} />
          </TouchableOpacity>
        </GlowCard>
        <View style={{ marginTop: spacing.md }}>
          <NeonButton
            title={t('common.cancel')}
            variant="ghost"
            onPress={() => router.push('/(tabs)/home')}
          />
        </View>
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  headerTitle: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
  },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  /** شيب أيقونة Vibely: دايرة بلون أساسي خفيف حوالين الأيقونة */
  iconChip: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontFamily: fonts.families.jakartaSemiBold,
  },
  optionDesc: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.inter,
    marginTop: 2,
  },
});
