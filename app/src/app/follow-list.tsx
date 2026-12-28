import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../lib/direction';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { avatarSignedUrl } from '../services/profile';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import { fetchPublicProfile } from '../services/social';
import type { FollowUser } from '../lib/types';
import { fonts, spacing } from '../theme';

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
  const [loaded, setLoaded] = useState(false);
  const [locked, setLocked] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!userId) return;
    try {
    // حساب خاص لغير المتابِع: الخادم يرجع [] — نميّز الحجب عن الفراغ.
    // فشل الشبكة بيرمي (مش null) فالقائمة/الحجب المعروضين يفضلوا.
    const owner = (await fetchPublicProfile(userId)) as
      | { is_private?: boolean; can_view?: boolean }
      | null;
    const isLocked = !!owner?.is_private && owner?.can_view === false;
    setLocked(isLocked);
    if (isLocked) {
      setRows([]);
      setLoaded(true);
      return;
    }
    const res = isFollowers
      ? await fetchFollowers(userId)
      : await fetchFollowing(userId);
    setRows(res);
    const map: Record<string, string | null> = {};
    for (const r of res) {
      map[r.user_id] = await avatarSignedUrl(r.avatar_url);
    }
    setAvatars(map);
    setLoaded(true);
    } catch {
      // فشل الشبكة: الصفوف المعروضة تفضل بدل فراغ صالح
    }
  }, [userId, isFollowers]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const visible = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      r.shown_name.toLowerCase().includes(q) ||
      (r.username ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        {/* تابات نصية: المتابعون / يتابع */}
        <View style={styles.tabs}>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'followers' })}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
            <Text style={[styles.tabText, isFollowers && styles.tabTextActive]}>
              {t('misc.followers')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'following' })}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
            <Text style={[styles.tabText, !isFollowers && styles.tabTextActive]}>
              {t('misc.following')}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={{ width: 24 }} />
      </View>
      {/* بحث بلا إطار */}
      {!locked ? (
      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.faint} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t('common.search')}
          placeholderTextColor={colors.faint}
        />
      </View>
      ) : null}

      <ScrollView showsVerticalScrollIndicator={false}>
        {!loaded ? (
          <View>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.row}>
                <Skeleton circle height={46} width={46} />
                <Skeleton height={16} width="50%" />
              </View>
            ))}
          </View>
        ) : locked ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="lock-closed" size={36} color={colors.faint} />
            <Text style={styles.empty}>{ar ? 'حساب خاص' : 'Private account'}</Text>
          </View>
        ) : visible.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="people-outline" size={36} color={colors.faint} />
            <Text style={styles.empty}>
              {isFollowers ? t('misc.noFollowersYet') : t('misc.notFollowingAnyone')}
            </Text>
          </View>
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
                  <Text style={styles.sub}>@{r.username}</Text>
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
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  tabs: { flexDirection: 'row', gap: spacing.xl },
  tabText: { color: colors.muted, fontSize: fonts.sizes.md, fontWeight: '600' },
  tabTextActive: { color: colors.text, fontWeight: fonts.weights.bold },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingVertical: spacing.sm,
    backgroundColor: 'transparent',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...({ caretColor: colors.text } as unknown as object),
  },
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
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
});
