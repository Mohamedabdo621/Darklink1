import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { appAlert } from '../lib/dialog';
import { claimQuest, fetchQuests, type Quest } from '../services/economy';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
export default function Quests() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [quests, setQuests] = useState<Quest[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setQuests(await fetchQuests());
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const claim = async (q: Quest) => {
    setBusyKey(q.key);
    const res = await claimQuest(q.key);
    setBusyKey(null);
    if (res.ok) {
      appAlert('🎉', t('quests.claimed', { amount: res.amount }));
      load();
    } else {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false}>
      <View style={styles.titleRow}>
        <GlassIconChip name="list-outline" size={16} />
        <Text style={[styles.title, { marginVertical: 0 }]}>{t('quests.title')}</Text>
      </View>
        <Text style={{ color: colors.muted, marginBottom: spacing.md, fontFamily: fonts.families.jakarta }}>
          {t('quests.desc')}
        </Text>
        {quests.map((q) => {
          const done = q.progress >= q.target;
          const pct = Math.min(100, Math.round((q.progress / q.target) * 100));
          return (
            <View key={`${q.key}-${q.period}`} style={styles.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontFamily: fonts.families.jakartaBold }}>
                    {t(`quests.${q.key}`)}
                  </Text>
                  <Text style={{ color: colors.faint, fontSize: fonts.sizes.xs, fontFamily: fonts.families.inter }}>
                    {q.period === 'daily' ? t('quests.daily') : t('quests.weekly')}{' '}
                    • {q.progress}/{q.target} • +{q.reward} 💎
                  </Text>
                </View>
                {q.claimed ? (
                  <Text style={{ color: colors.success, fontFamily: fonts.families.jakartaBold }}>
                    ✓ {t('quests.done')}
                  </Text>
                ) : (
                  <NeonButton
                    title={t('quests.claim')}
                    loading={busyKey === q.key}
                    disabled={!done}
                    onPress={() => claim(q)}
                  />
                )}
              </View>
              <View style={styles.barBg}>
                <View
                  style={[
                    styles.barFill,
                    { width: `${pct}%` },
                    done && { backgroundColor: colors.success },
                  ]}
                />
              </View>
            </View>
          );
        })}
        <View style={{ height: spacing.xxl }} />
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
    marginVertical: spacing.md,
  },
  /** صف عنوان الصفحة: شريحة أيقونة زجاجية + العنوان */
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.md,
  },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  barBg: {
    height: 10,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceLight,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: radius.full,
  },
});
