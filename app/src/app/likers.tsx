import React, { useCallback, useState, useMemo } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { Skeleton } from '../components/Skeleton';
import { supabase } from '../lib/supabase';
import type { PublicProfile } from '../lib/types';
import { avatarSignedUrl } from '../services/profile';
import { fetchPublicProfile } from '../services/social';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

interface LikerRow {
  user_id: string;
  profile: PublicProfile;
  avatar: string | null;
}

/** قائمة اللي عجبهم بوست أو قصة — بتتفتح من عدّاد الإعجابات */
export default function Likers() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { type, id } = useLocalSearchParams<{ type: 'post' | 'story'; id: string }>();
  const isStory = type === 'story';
  const [rows, setRows] = useState<LikerRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoaded(false);
    const table = isStory ? 'story_likes' : 'post_likes';
    const key = isStory ? 'story_id' : 'post_id';
    const { data } = await supabase
      .from(table)
      .select('user_id')
      .eq(key, id)
      .order('created_at', { ascending: false });
    // البند 66 (القسم الرابع): الجلب بالتوازي بدل التسلسل
    // مستخدماً مستخدماً — بروفايل + صورة لكل صف في نفس الوقت
    const out = (
      await Promise.all(
        ((data ?? []) as { user_id: string }[]).map(async (r) => {
          const p = await fetchPublicProfile(r.user_id);
          if (!p) return null;
          return {
            user_id: r.user_id,
            profile: p,
            avatar: await avatarSignedUrl(p.avatar_url),
          } satisfies LikerRow;
        }),
      )
    ).filter((r): r is LikerRow => r !== null);
    setRows(out);
    setLoaded(true);
  }, [id, isStory]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        {/* البند 66: العدّاد في العنوان؛ البند 77: العنوان مترجم */}
        <Text style={styles.title}>
          {isStory ? t('likers.storyTitle') : t('likers.title')}
          {loaded && rows.length > 0 ? ` (${rows.length})` : ''}
        </Text>
        <View style={{ width: 22 }} />
      </View>

      {!loaded ? (
        <View style={{ gap: spacing.md, marginTop: spacing.md }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
              <Skeleton width={46} height={46} borderRadius={23} />
              <View style={{ flex: 1, gap: 6 }}>
                <Skeleton width="50%" height={14} borderRadius={7} />
                <Skeleton width="35%" height={12} borderRadius={6} />
              </View>
            </View>
          ))}
        </View>
      ) : rows.length === 0 ? (
        <Text style={styles.empty}>{t('likers.empty')}</Text>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          {rows.map((r) => (
            <TouchableOpacity
              key={r.user_id}
              style={styles.row}
              onPress={() =>
                router.push({ pathname: '/user/[id]', params: { id: r.user_id } })
              }>
              <Avatar uri={r.avatar} name={r.profile.shown_name} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {r.profile.shown_name}
                </Text>
                {r.profile.username ? (
                  <Text style={styles.sub}>@{r.profile.username}</Text>
                ) : null}
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.faint} />
            </TouchableOpacity>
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
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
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
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
});
