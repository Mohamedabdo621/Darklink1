import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Screen } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { avatarSignedUrl } from '../services/profile';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import type { FollowUser } from '../lib/types';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** قائمة المتابعين / المتابَعين لمستخدم — بتتفتح من عدّادات المتابعة في الملف */
export default function FollowList() {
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
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!userId) return;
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
        <TouchableOpacity onPress={() => router.back()} hitSlop={8}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        {/* تابات نصية: المتابعون / يتابع */}
        <View style={styles.tabs}>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'followers' })}
            hitSlop={6}>
            <Text style={[styles.tabText, isFollowers && styles.tabTextActive]}>
              المتابعون
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.setParams({ type: 'following' })}
            hitSlop={6}>
            <Text style={[styles.tabText, !isFollowers && styles.tabTextActive]}>
              يتابع
            </Text>
          </TouchableOpacity>
        </View>
        <View style={{ width: 24 }} />
      </View>
      {/* بحث بلا إطار */}
      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.faint} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="بحث"
          placeholderTextColor={colors.faint}
        />
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        {loaded && visible.length === 0 ? (
          <Text style={styles.empty}>
            {isFollowers ? 'لسه مفيش متابعين' : 'لسه مبيتابعش حد'}
          </Text>
        ) : (
          visible.map((r) => (
            <TouchableOpacity
              key={r.user_id}
              style={styles.row}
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
              <Ionicons name="chevron-forward" size={18} color={colors.faint} />
            </TouchableOpacity>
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
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xxl,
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
