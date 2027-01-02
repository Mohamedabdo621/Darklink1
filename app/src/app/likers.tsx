import React, { useCallback, useState, useMemo } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { RetryState, Screen, Skeleton } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { supabase } from '../lib/supabase';
import type { PublicProfile } from '../lib/types';
import { avatarSignedUrl } from '../services/profile';
import { fetchPublicProfile } from '../services/social';
import { getStoryLikers } from '../services/stories';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

interface LikerRow {
  user_id: string;
  emoji?: string;
  profile: PublicProfile;
  avatar: string | null;
}

/** قائمة اللي عجبهم بوست أو قصة — بتتفتح من عدّاد الإعجابات */
export default function Likers() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { type, id } = useLocalSearchParams<{ type: 'post' | 'story' | 'reactions'; id: string }>();
  const isStory = type === 'story';
  const [rows, setRows] = useState<LikerRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [locked, setLocked] = useState(false);
  /** فشل تحميل — خطأ صادق مع إعادة محاولة، مش «حساب خاص» */
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
    // معجبو الستوري لصاحبها فقط عبر RPC يفرض الملكية خادميًا؛
    // غير المالك يتلقى رفضًا ولا يرى هويات ولا عددًا.
    let data: { user_id: string }[] | null = null;
    let error: unknown = null;
    if (isStory) {
      try {
        data = (await getStoryLikers(id)).map((user_id) => ({ user_id }));
      } catch (e) {
        error = e;
      }
    } else if (type === 'reactions') {
      const res = await supabase
        .from('post_reactions')
        .select('user_id, emoji')
        .eq('post_id', id)
        .order('created_at', { ascending: false })
        .limit(200);
      data = res.data as { user_id: string }[] | null;
      error = res.error;
    } else {
      const res = await supabase
        .from('post_likes')
        .select('user_id')
        .eq('post_id', id)
        .order('created_at', { ascending: false })
        .limit(200);
      data = res.data;
      error = res.error;
    }
    // خطأ الاستعلام (شبكة/خادم) مش خصوصية: الحجب بـ RLS بيرجع
    // فراغًا بلا خطأ. الخطأ = حالة خطأ صادقة، والصفوف المعروضة تفضل.
    if (error) {
      const msg = String((error as { message?: string })?.message ?? error);
      if (isStory && /not_owner|not_found/.test(msg)) setLocked(true);
      else setLoadError(true);
      setLoaded(true);
      return;
    }
    if (!(data ?? []).length) {
      // فراغ مؤكد: المنشور/القصة نفسها مش باينة لي بلا خطأ =
      // محجوبة عني (خاص/محذوف)؛ فشل فحص الهدف نفسه = خطأ، مش خاص.
      const { data: target, error: targetError } = await supabase
        .from(isStory ? 'stories' : 'posts')
        .select('id')
        .eq('id', id)
        .maybeSingle();
      if (targetError) {
        setLoadError(true);
        setLoaded(true);
        return;
      }
      setLocked(!target);
    } else {
      setLocked(false);
    }
    const emojiByUser = new Map(((data ?? []) as { user_id: string; emoji?: string }[]).map((r) => [r.user_id, r.emoji]));
    const likerIds = ((data ?? []) as { user_id: string }[]).map(
      (r) => r.user_id,
    );
    // بروفايلات دفعة واحدة من discover_profiles، واللي مش قابل
    // للاكتشاف بييجي بـ RPC بالتوازي — بدل طلب لكل معجَب بالتسلسل
    const profileById = new Map<string, PublicProfile>();
    if (likerIds.length) {
      const { data: batch } = await supabase
        .from('discover_profiles')
        .select('*')
        .in('id', likerIds);
      for (const r of (batch ?? []) as PublicProfile[]) {
        profileById.set(r.id, r);
      }
      const missing = likerIds.filter((uid) => !profileById.has(uid));
      const fetched = await Promise.all(
        missing.map((uid) => fetchPublicProfile(uid).catch(() => null)),
      );
      for (const p of fetched) if (p) profileById.set(p.id, p);
    }
    const out = (
      await Promise.all(
        likerIds.map(async (uid): Promise<LikerRow | null> => {
          const p = profileById.get(uid);
          if (!p) return null;
          return {
            user_id: uid,
            emoji: emojiByUser.get(uid),
            profile: p,
            avatar: await avatarSignedUrl(p.avatar_url),
          };
        }),
      )
    ).filter((r): r is LikerRow => r !== null);
    setRows(out);
    setLoadError(false);
    setLoaded(true);
    } catch {
      // فشل الشبكة (منها ملف معجَب): الصفوف المعروضة تفضل
      // بدل قائمة فاضية؛ بلا صفوف، خطأ صريح + إعادة محاولة
      setLoadError(true);
      setLoaded(true);
    }
  }, [id, isStory, type]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{isStory ? t('misc.storyLikes') : type === 'reactions' ? t('timeline.whoReacted') : t('misc.likes')}</Text>
        <View style={{ width: 22 }} />
      </View>

      {!loaded ? (
        <View>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.row}>
              <Skeleton circle height={46} width={46} />
              <Skeleton height={16} width="50%" />
            </View>
          ))}
        </View>
      ) : rows.length === 0 && loadError ? (
        <RetryState
          icon="cloud-offline-outline"
          text={t('common.loadFailed')}
          onRetry={() => void load()}
        />
      ) : rows.length === 0 && locked ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="lock-closed-outline" size={36} color={colors.faint} />
          <Text style={styles.empty}>{ar ? 'حساب خاص' : 'Private account'}</Text>
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="heart-outline" size={36} color={colors.faint} />
          <Text style={styles.empty}>{t('misc.noLikesYet')}</Text>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          {rows.map((r) => (
            <IntentionalPressable
              key={r.user_id}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() =>
                router.push({ pathname: '/user/[id]', params: { id: r.user_id } })
              }>
              <Avatar uri={r.avatar} name={r.profile.shown_name} size={46} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {r.profile.shown_name}
                  </Text>
                  {(r.profile as { is_private?: boolean }).is_private ? (
                    <Ionicons name="lock-closed-outline" size={13} color={colors.faint} />
                  ) : null}
                </View>
                {r.emoji ? <Text style={styles.sub}>{r.emoji}</Text> : null}
              {r.profile.username ? (
                  <Text style={styles.sub}>@{r.profile.username}</Text>
                ) : null}
              </View>
              <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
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
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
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
