import React, { useCallback, useState, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { appAlert } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import { fetchMyVisitors, type VisitRow } from '../services/profile-visits';
import { avatarSignedUrl } from '../services/profile';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** مين زار بروفايلي */
export default function ProfileVisitors() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { profile: me, refreshProfile } = useAuth();
  const [rows, setRows] = useState<VisitRow[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const hasRowsRef = useRef(false);
  /** «شوف مين زارك» — مقفول يعني القائمة مخفية */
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
      appAlert(t('common.error'), t('misc.showVisitorsFailed'));
      return;
    }
    void refreshProfile();
  };

  const load = useCallback(async () => {
    if (!me) return;
    if (!hasRowsRef.current) setState('loading');
    let res: VisitRow[];
    try {
      res = await fetchMyVisitors(me.id);
    } catch {
      // فشل: خطأ صادق سريع مع إعادة محاولة — مش سكيليتون للأبد.
      // لو فيه زوار معروضين أصلًا يفضلوا كما هم.
      if (!hasRowsRef.current) setState('error');
      return;
    }
    hasRowsRef.current = res.length > 0;
    setRows(res);
    setState('ready');
    // الصور بالتوازي وبعد عرض القائمة — ما تعطلش ظهورها أبدًا.
    const entries = await Promise.all(
      res.map(async (r) => [r.visitor.id, await avatarSignedUrl(r.visitor.avatar_url)] as const),
    );
    setAvatars(Object.fromEntries(entries));
  }, [me]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityLabel={t('common.back', { defaultValue: ar ? 'رجوع' : 'Back' })}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <GlassIconChip name="eye-outline" size={15} />
          <Text style={styles.title}>{t('visitors.title')}</Text>
        </View>
        <View style={{ width: 44 }} />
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

      {!showVisitors ? (
        <View style={styles.lockedWrap}>
          <View style={styles.lockedCard}>
            <Ionicons name="lock-closed-outline" size={30} color={colors.muted} />
            <Text style={styles.lockedText}>
              {L(
                'privacy.showVisitorsOff',
                'فعّل «شوف مين زارك» عشان تشوف الزوار',
                'Turn on “See who visited you” to see visitors',
              )}
            </Text>
          </View>
        </View>
      ) : state === 'loading' ? (
        <View>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.row}>
              <Skeleton circle height={46} width={46} />
              <Skeleton height={16} width="50%" />
            </View>
          ))}
        </View>
      ) : state === 'error' ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="cloud-offline-outline" size={36} color={colors.faint} />
          <Text style={styles.empty}>
            {L('visitors.loadError', 'ما قدرناش نجيب الزوار دلوقتي', 'Could not load visitors right now')}
          </Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => void load()}>
            <Text style={styles.retryText}>{L('common.retry', 'حاول تاني', 'Try again')}</Text>
          </TouchableOpacity>
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="eye-outline" size={36} color={colors.faint} />
          <Text style={styles.empty}>{t('visitors.empty')}</Text>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          {rows.map((r) => (
            <IntentionalPressable
              key={r.visitor.id}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() =>
                router.push({
                  pathname: '/user/[id]',
                  params: { id: r.visitor.public_code ?? r.visitor.id },
                })
              }>
              <Avatar uri={avatars[r.visitor.id]} name={r.visitor.shown_name} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {r.visitor.shown_name}
                </Text>
                <Text style={styles.sub}>
                  {formatTimeAr(r.visited_at, 'relative')}
                </Text>
              </View>
            </IntentionalPressable>
          ))}
        </ScrollView>
      )}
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
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 52,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  toggleText: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  lockedWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  lockedCard: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    maxWidth: 340,
    width: '100%',
  },
  lockedText: { color: colors.muted, fontSize: fonts.sizes.md, textAlign: 'center', lineHeight: 23 },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xxl, gap: spacing.sm, paddingHorizontal: spacing.lg },
  empty: { color: colors.muted, textAlign: 'center', fontSize: fonts.sizes.md },
  retryBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    marginTop: spacing.sm,
  },
  retryText: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.sm,
  },
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
});
