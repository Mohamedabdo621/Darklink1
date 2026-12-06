import React, { useCallback, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Screen } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { supabase } from '../lib/supabase';
import type { PublicProfile } from '../lib/types';
import { avatarSignedUrl, fetchGhostPublicDisplay } from '../services/profile';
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
    const out: LikerRow[] = [];
    for (const r of (data ?? []) as { user_id: string }[]) {
      const p = await fetchPublicProfile(r.user_id);
      if (p) {
        out.push({
          user_id: r.user_id,
          profile: p,
          avatar: await avatarSignedUrl(p.avatar_url),
        });
        continue;
      }
      // معجب شبح: الاسم المستعار من ghost_public_display (من غير مالك).
      const g = await fetchGhostPublicDisplay(r.user_id);
      if (g) {
        out.push({
          user_id: r.user_id,
          profile: {
            id: r.user_id,
            shown_name: g.ghost_alias,
            username: null,
            avatar_url: null,
            bio: null,
            identity_mode: 'ghost',
            is_vip: false,
            created_at: '',
          },
          avatar: null,
        });
      }
    }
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
        <Text style={styles.title}>{isStory ? 'إعجابات القصة' : 'الإعجابات'}</Text>
        <View style={{ width: 22 }} />
      </View>

      {!loaded ? (
        <ActivityIndicator
          size="large"
          color={colors.primaryBright}
          style={{ marginTop: spacing.xxl }}
        />
      ) : rows.length === 0 ? (
        <Text style={styles.empty}>لا يوجد إعجابات بعد</Text>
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
                  {r.profile.is_vip ? ' 👑' : ''}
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
