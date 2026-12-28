import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { isAppRTL } from '../lib/direction';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { appAlert } from '../lib/dialog';
import { fetchMyVisitors, type VisitRow } from '../services/profile-visits';
import { avatarSignedUrl } from '../services/profile';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** مين زار بروفايلي */
export default function ProfileVisitors() {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { profile: me, refreshProfile } = useAuth();
  const [rows, setRows] = useState<VisitRow[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [loaded, setLoaded] = useState(false);
  /** «شوف مين زارك» — مقفول يعني القائمة مموّهة */
  const profileShowVisitors =
    (me as { show_visitors?: boolean } | null)?.show_visitors === true;
  const [showVisitors, setShowVisitors] = useState(profileShowVisitors);
  const [prevProfileShowVisitors, setPrevProfileShowVisitors] =
    useState(profileShowVisitors);
  if (profileShowVisitors !== prevProfileShowVisitors) {
    setPrevProfileShowVisitors(profileShowVisitors);
    setShowVisitors(profileShowVisitors);
  }

  const toggleShowVisitors = async (next: boolean) => {
    if (!me) return;
    setShowVisitors(next);
    const { error } = await supabase
      .from('profiles')
      .update({ show_visitors: next })
      .eq('id', me.id);
    if (error) {
      setShowVisitors(!next);
      appAlert(t('common.error'), t('common.error'));
      return;
    }
    void refreshProfile();
  };

  const load = useCallback(async () => {
    if (!me) return;
    let res: VisitRow[];
    try {
      res = await fetchMyVisitors(me.id);
    } catch {
      // فشل الشبكة: الزوار المعروضين يفضلوا بدل قائمة فاضية
      return;
    }
    setRows(res);
    const map: Record<string, string | null> = {};
    for (const r of res) {
      map[r.visitor.id] = await avatarSignedUrl(r.visitor.avatar_url);
    }
    setAvatars(map);
    setLoaded(true);
  }, [me]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <GlassIconChip name="eye-outline" size={15} />
          <Text style={styles.title}>{t('visitors.title')}</Text>
        </View>
        <View style={{ width: 22 }} />
      </View>

      {/* مفتاح «شوف مين زارك» */}
      <View style={styles.toggleRow}>
        <Ionicons name="eye-outline" size={21} color={colors.primaryBright} />
        <Text style={styles.toggleText}>
          {L('privacy.showVisitors', 'شوف مين زارك', 'See who visited you')}
        </Text>
        <Switch
          value={showVisitors}
          onValueChange={(v) => void toggleShowVisitors(v)}
          trackColor={{ false: colors.surfaceLight, true: colors.primary }}
          thumbColor={colors.white}
        />
      </View>

      <View style={{ flex: 1 }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEnabled={showVisitors}
        pointerEvents={showVisitors ? 'auto' : 'none'}>
        {!loaded ? (
          <View>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.row}>
                <Skeleton circle height={46} width={46} />
                <Skeleton height={16} width="50%" />
              </View>
            ))}
          </View>
        ) : rows.length === 0 && showVisitors ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="eye-outline" size={36} color={colors.faint} />
            <Text style={styles.empty}>{t('visitors.empty')}</Text>
          </View>
        ) : rows.length === 0 ? (
          <View>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.row}>
                <Skeleton circle height={46} width={46} />
                <Skeleton height={16} width="50%" />
              </View>
            ))}
          </View>
        ) : (
          rows.map((r) => (
            <IntentionalPressable
              key={r.visitor.id}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() =>
                router.push({
                  pathname: '/user/[id]',
                  params: { id: r.visitor.public_code ?? r.visitor.id },
                })
              }>
              <Avatar
                uri={avatars[r.visitor.id]}
                name={r.visitor.shown_name}
                size={46}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {r.visitor.shown_name}
                </Text>
                <Text style={styles.sub}>
                  {new Date(r.visited_at).toLocaleString([], {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
              </View>
            </IntentionalPressable>
          ))
        )}
      </ScrollView>
      {/* المفتاح مقفول: القائمة مموّهة ومقفولة لحد ما يتفتح */}
      {!showVisitors ? (
        <View style={styles.blurWrap} pointerEvents="none">
          <BlurView
            intensity={22}
            tint={resolved === 'light' ? 'light' : 'dark'}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.blurCenter}>
            <Ionicons name="lock-closed-outline" size={30} color={colors.muted} />
            <Text style={styles.blurText}>
              {L(
                'privacy.showVisitorsOff',
                'فعّل «شوف مين زارك» عشان تشوف الزوار',
                'Turn on “See who visited you” to see visitors',
              )}
            </Text>
          </View>
        </View>
      ) : null}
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
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  toggleText: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  blurWrap: { position: 'absolute', top: 0, start: 0, end: 0, bottom: 0 },
  blurCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
  },
  blurText: { color: colors.muted, fontSize: fonts.sizes.md, textAlign: 'center', lineHeight: 23 },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xxl, gap: spacing.sm },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
});
