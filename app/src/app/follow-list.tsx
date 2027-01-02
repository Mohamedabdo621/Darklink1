import React, { useCallback, useState, useMemo, useRef } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { EmptyState } from '../components/EmptyState';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { avatarSignedUrl } from '../services/profile';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import { fetchPublicProfile } from '../services/social';
import type { FollowUser } from '../lib/types';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** قائمة المتابعين / المتابَعين لمستخدم — بتتفتح من عدّادات المتابعة في الملف */
export default function FollowList() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { userId, type } = useLocalSearchParams<{
    userId: string;
    type: 'followers' | 'following';
  }>();
  const isFollowers = type !== 'following';
  const [rows, setRows] = useState<FollowUser[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [locked, setLocked] = useState(false);
  const [query, setQuery] = useState('');
  // مفتاح القائمة المعروضة حاليًا (مستخدم + نوع): فشل تحديث لنفس
  // القائمة يسيب المعروض كما هو، وفشل أول تحميل (أو تبديل تاب)
  // يظهر خطأ صادق بدل سكيليتون للأبد — نفس نمط profile-visitors.
  const readyKeyRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!userId) return;
    const key = `${userId}:${isFollowers ? 'followers' : 'following'}`;
    const seq = ++loadSeqRef.current;
    if (readyKeyRef.current !== key) setState('loading');
    let res: FollowUser[];
    let isLocked = false;
    try {
      // حساب خاص لغير المتابِع: الخادم يرجع [] — نميّز الحجب عن الفراغ.
      // فشل الشبكة بيرمي (مش null) فالقائمة/الحجب المعروضين يفضلوا.
      const owner = (await fetchPublicProfile(userId)) as
        | { is_private?: boolean; can_view?: boolean }
        | null;
      isLocked = !!owner?.is_private && owner?.can_view === false;
      res = isLocked
        ? []
        : isFollowers
          ? await fetchFollowers(userId)
          : await fetchFollowing(userId);
    } catch {
      if (seq !== loadSeqRef.current) return;
      // فشل: خطأ صادق سريع مع إعادة محاولة — مش سكيليتون للأبد.
      // لو نفس القائمة معروضة أصلًا تفضل كما هي (استرداد صامت).
      if (readyKeyRef.current !== key) setState('error');
      return;
    }
    if (seq !== loadSeqRef.current) return;
    // القائمة تظهر فورًا — الصور ما تعطلش ظهورها أبدًا.
    setLocked(isLocked);
    setRows(res);
    readyKeyRef.current = key;
    setState('ready');
    // الصور بالتوازي وبعد عرض القائمة، وفشل صورة واحدة ما يوقعش الباقي.
    const entries = await Promise.all(
      res.map(
        async (r) =>
          [
            r.user_id,
            await avatarSignedUrl(r.avatar_url).catch(() => null),
          ] as const,
      ),
    );
    if (seq !== loadSeqRef.current) return;
    setAvatars(Object.fromEntries(entries));
  }, [userId, isFollowers]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const visible = (() => {
    const q = query.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return rows;
    const qCode = q.replace(/[\s-]/g, '').toUpperCase();
    const rank = (r: FollowUser): number => {
      const username = (r.username ?? '').toLowerCase();
      const name = r.shown_name.toLowerCase();
      const code = (r.public_code ?? '').replace(/-/g, '').toUpperCase();
      if (username === q || name === q || (code !== '' && code === qCode)) return 0;
      if (username.startsWith(q) || name.startsWith(q) || (code !== '' && code.startsWith(qCode)))
        return 1;
      if (username.includes(q) || name.includes(q) || (code !== '' && code.includes(qCode)))
        return 2;
      return -1;
    };
    return rows
      .map((r, i) => ({ r, i, rank: rank(r) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((x) => x.r);
  })();

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityLabel={t('common.back')}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        {/* تابات نصية: المتابعون / يتابع */}
        <View style={styles.tabs}>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'followers' })}
            style={styles.tabBtn}
            accessibilityRole="tab"
            accessibilityState={{ selected: isFollowers }}>
            <Text style={[styles.tabText, isFollowers && styles.tabTextActive]}>
              {t('misc.followers')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'following' })}
            style={styles.tabBtn}
            accessibilityRole="tab"
            accessibilityState={{ selected: !isFollowers }}>
            <Text style={[styles.tabText, !isFollowers && styles.tabTextActive]}>
              {t('misc.following')}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={{ width: 44 }} />
      </View>
      {/* بحث بلا إطار */}
      {!locked && state !== 'error' ? (
      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.faint} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t('common.search')}
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          returnKeyType="search"
          onSubmitEditing={() => Keyboard.dismiss()}
        />
        {query ? (
          <TouchableOpacity
            onPress={() => setQuery('')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}>
            <Ionicons name="close-circle" size={18} color={colors.faint} />
          </TouchableOpacity>
        ) : null}
      </View>
      ) : null}

      <ScrollView showsVerticalScrollIndicator={false}>
        {state === 'loading' ? (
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
            <Text style={styles.empty}>{t('misc.followListLoadFailed')}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => void load()}
              accessibilityRole="button"
              accessibilityLabel={t('common.retry')}>
              <Text style={styles.retryText}>{t('common.retry')}</Text>
            </TouchableOpacity>
          </View>
        ) : locked ? (
          <EmptyState icon="lock-closed-outline" text={ar ? 'حساب خاص' : 'Private account'} />
        ) : visible.length === 0 ? (
          rows.length > 0 ? (
            <EmptyState icon="search-outline" text={t('misc.noMatchingResults')} />
          ) : (
            <EmptyState
              icon="people-outline"
              text={isFollowers ? t('misc.noFollowersYet') : t('misc.notFollowingAnyone')}
            />
          )
        ) : (
          visible.map((r) => (
            <IntentionalPressable
              key={r.user_id}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() =>
                router.push({
                  pathname: '/user/[id]',
                  params: { id: r.public_code ?? r.user_id },
                })
              }>
              <Avatar uri={avatars[r.user_id]} name={r.shown_name} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {r.shown_name}
                </Text>
                {r.username ? (
                  <Text style={styles.sub} numberOfLines={1}>@{r.username}</Text>
                ) : null}
              </View>
              <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
            </IntentionalPressable>
          ))
        )}
      </ScrollView>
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
  tabs: { flexDirection: 'row', gap: spacing.lg },
  tabBtn: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  tabText: { color: colors.muted, fontSize: fonts.sizes.md, fontWeight: '600' },
  tabTextActive: { color: colors.text, fontWeight: fonts.weights.bold },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    minHeight: 44,
    paddingVertical: spacing.sm,
    backgroundColor: 'transparent',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...({ caretColor: colors.text } as unknown as object),
  },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xxl, gap: spacing.sm, paddingHorizontal: spacing.lg },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
  },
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
