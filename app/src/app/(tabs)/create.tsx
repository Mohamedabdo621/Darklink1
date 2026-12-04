// شاشة الإنشاء — زر + في نص الشريط السفلي (إعادة تصميم 2026-12-04).
// مش تبويب حقيقي: خيارين بس (منشور / قصة)، من غير لايف ولا فيديو.
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../../components/ui';
import { fonts, spacing } from '../../theme';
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
          <Ionicons name="close-outline" size={28} color={colors.text} />
        </TouchableOpacity>
      </View>
      <View style={{ gap: spacing.md, marginTop: spacing.lg }}>
        <GlowCard>
          <TouchableOpacity
            style={styles.option}
            onPress={() => router.push('/compose-post')}>
            <Ionicons name="create-outline" size={30} color={colors.primaryBright} />
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>{t('create.newPost')}</Text>
              <Text style={styles.optionDesc}>{t('create.newPostDesc')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={colors.muted} />
          </TouchableOpacity>
        </GlowCard>
        <GlowCard>
          <TouchableOpacity
            style={styles.option}
            onPress={() => router.push('/story-new')}>
            <Ionicons name="aperture-outline" size={30} color={colors.primaryBright} />
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>{t('create.newStory')}</Text>
              <Text style={styles.optionDesc}>{t('create.newStoryDesc')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={colors.muted} />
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
    fontWeight: fonts.weights.bold,
  },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  optionTitle: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: '700' },
  optionDesc: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
});
