// REDESIGN 2026-12-05 — الرئيسية زي الصورة 1 بالظبط:
// لوجو DARKLINK + بحث + جرس، تبويب حبوب "من أجلك / أتابَعهم"، صف
// قصص بحلقات بنفسجي، وفيد منشورات (المجتمع اندمج هنا — مفيش تبويب
// مجتمع منفصل). المحفظة/المكافأة اليومية/الاختصارات اتنقلت للملف
// الشخصي. "من أجلك" بيحاول RPC المخصّص get_timeline_for_you ولو مش
// موجود لسه بيقع على get_timeline العادي (شوف fetchForYou).
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { Logo, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { fetchForYou, fetchTimeline } from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import type { Post, PublicProfile, Story } from '../../lib/types';
import {
  fetchStories,
} from '../../services/features';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/wallet';
import { fonts, gradients, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

interface StoryGroup {
  userId: string;
  user: PublicProfile | null;
  avatar: string | null;
  count: number;
  mine: boolean;
}

type FeedTab = 'forYou' | 'following';

export default function Home() {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [storiesLoaded, setStoriesLoaded] = useState(false);
  const [feedTab, setFeedTab] = useState<FeedTab>('forYou');
  const [posts, setPosts] = useState<Post[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const feedLoadingRef = useRef(false);
  const lastLoadRef = useRef(0);
  const tabRef = useRef(feedTab);
  useEffect(() => {
    tabRef.current = feedTab;
  }, [feedTab]);

  const loadStories = useCallback(async () => {
    if (!profile) return;
    try {
      const stories = await fetchStories();
      const byUser = new Map<string, Story[]>();
      for (const s of stories) {
        const arr = byUser.get(s.user_id) ?? [];
        arr.push(s);
        byUser.set(s.user_id, arr);
      }
      const groups: StoryGroup[] = [];
      for (const [uid, arr] of byUser) {
        const pub = uid === profile.id ? null : await fetchPublicProfile(uid);
        groups.push({
          userId: uid,
          user: pub,
          avatar: await avatarSignedUrl(
            uid === profile.id ? profile.avatar_url : (pub?.avatar_url ?? null),
          ),
          count: arr.length,
          mine: uid === profile.id,
        });
      }
      groups.sort((a, b) => Number(b.mine) - Number(a.mine));
      setStoryGroups(groups);
    } finally {
      setStoriesLoaded(true);
    }
  }, [profile]);

  const loadFeed = useCallback(
    async (before?: string, replace = true) => {
      if (feedLoadingRef.current) return;
      feedLoadingRef.current = true;
      if (replace) setFeedBusy(true);
      try {
        let rows: Post[];
        if (tabRef.current === 'forYou') {
          const fy = await fetchForYou(before);
          rows = fy ?? (await fetchTimeline(before, 'all', null));
        } else {
          rows = await fetchTimeline(before, 'friends', null);
        }
        if (rows.length < 20) setFeedDone(true);
        else setFeedDone(false);
        setPosts((prev) => (replace ? rows : [...prev, ...rows]));
        setFeedLoaded(true);
        lastLoadRef.current = Date.now();
      } finally {
        setFeedBusy(false);
        feedLoadingRef.current = false;
      }
    },
    [],
  );

  const loadAll = useCallback(
    async (force = false) => {
      if (!profile) return;
      if (!force && Date.now() - lastLoadRef.current < 60000 && feedLoaded) return;
      setUnreadNotifs(await fetchUnreadNotifications(profile.id));
      await loadStories();
      await loadFeed(undefined, true);
    },
    [profile, feedLoaded, loadStories, loadFeed],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useFocusEffect(
    useCallback(() => {
      void loadAll();
    }, [loadAll]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadFeed(undefined, true);
      await loadStories();
    } finally {
      setRefreshing(false);
    }
  }, [loadFeed, loadStories]);

  const switchTab = useCallback(
    (tab: FeedTab) => {
      if (tab === feedTab) return;
      setFeedTab(tab);
      tabRef.current = tab;
      setPosts([]);
      setFeedDone(false);
      setFeedLoaded(false);
      void loadFeed(undefined, true);
    },
    [feedTab, loadFeed],
  );

  // تحميل لا نهائي على سكرول الصفحة — ويب بس
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (feedDone || feedBusy || posts.length === 0) return;
      void loadFeed(posts[posts.length - 1]?.created_at, false);
    }, [feedDone, feedBusy, posts, loadFeed]),
    Platform.OS === 'web',
  );

  if (!profile) return <Screen>{null}</Screen>;

  const myGroup = storyGroups.find((g) => g.mine);
  const firstStoryGroup = storyGroups[0];

  const header = (
    <>
      <View style={styles.header}>
        <Logo size={24} />
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          onPress={() => router.push('/(tabs)/discover')}
          hitSlop={8}
          style={styles.headerIcon}>
          <Ionicons name="search-outline" size={24} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/notifications')}
          hitSlop={8}
          style={styles.headerIcon}>
          <Ionicons name="notifications-outline" size={24} color={colors.text} />
          {unreadNotifs > 0 ? (
            <View style={styles.bellBadge}>
              <Text style={{ color: '#fff', fontSize: 9, fontWeight: '700' }}>
                {unreadNotifs > 99 ? '99+' : unreadNotifs}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>
      </View>

      {/* تبويب حبوب: من أجلك / أتابَعهم — زي الصورة */}
      <View style={styles.pillRow}>
        <TouchableOpacity
          style={styles.pillWrap}
          onPress={() => switchTab('forYou')}
          activeOpacity={0.85}>
          {feedTab === 'forYou' ? (
            <LinearGradient
              colors={resolved === 'classic' ? [...gradients.classicGold] : ['#7C3AED', '#9333EA']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.pillActive}>
              <Text style={styles.pillActiveText}>{t('home.forYou')}</Text>
            </LinearGradient>
          ) : (
            <View style={styles.pillInactive}>
              <Text style={styles.pillInactiveText}>{t('home.forYou')}</Text>
            </View>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.pillWrap}
          onPress={() => switchTab('following')}
          activeOpacity={0.85}>
          {feedTab === 'following' ? (
            <LinearGradient
              colors={resolved === 'classic' ? [...gradients.classicGold] : ['#7C3AED', '#9333EA']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.pillActive}>
              <Text style={styles.pillActiveText}>{t('home.following')}</Text>
            </LinearGradient>
          ) : (
            <View style={styles.pillInactive}>
              <Text style={styles.pillInactiveText}>{t('home.following')}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* صف القصص */}
      <View style={styles.storiesHead}>
        <Text style={styles.storiesTitle}>{t('home.stories')}</Text>
        {firstStoryGroup ? (
          <TouchableOpacity
            onPress={() =>
              router.push({
                pathname: '/story-viewer',
                params: { userId: firstStoryGroup.userId },
              })
            }
            hitSlop={8}>
            <Text style={styles.seeAll}>
              {t('home.seeAll')} {'›'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {!storiesLoaded ? (
        <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width={68} height={68} borderRadius={34} />
          ))}
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: spacing.md }}
          contentContainerStyle={{ gap: spacing.md, paddingVertical: 2 }}>
          <TouchableOpacity
            style={styles.storyItem}
            onPress={() =>
              myGroup
                ? router.push({
                    pathname: '/story-viewer',
                    params: { userId: profile.id },
                  })
                : router.push('/story-new')
            }>
            <View style={styles.storyRing}>
              <Avatar uri={myGroup?.avatar ?? null} name={shownName(profile)} size={62} />
              <TouchableOpacity
                style={styles.storyPlus}
                onPress={() => router.push('/story-new')}>
                <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>+</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.storyLabel} numberOfLines={1}>
              {t('home.yourStory')}
            </Text>
          </TouchableOpacity>
          {storyGroups
            .filter((g) => !g.mine)
            .map((g) => (
              <TouchableOpacity
                key={g.userId}
                style={styles.storyItem}
                onPress={() =>
                  router.push({
                    pathname: '/story-viewer',
                    params: { userId: g.userId },
                  })
                }>
                <View style={styles.storyRing}>
                  <Avatar uri={g.avatar} name={g.user?.shown_name} size={62} />
                </View>
                <Text style={styles.storyLabel} numberOfLines={1}>
                  {g.user?.shown_name ?? '—'}
                </Text>
              </TouchableOpacity>
            ))}
        </ScrollView>
      )}
    </>
  );

  const renderPost = (post: Post) => (
    <PostCard
      key={post.id}
      post={post}
      currentUserId={profile.id}
      isAdmin={profile.is_admin}
      onChanged={(updated) =>
        setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      }
      onDeleted={(deletedId) => setPosts((prev) => prev.filter((p) => p.id !== deletedId))}
      onOpenComments={(p) =>
        router.push({
          pathname: '/post/[id]',
          params: { id: p.id },
        })
      }
    />
  );

  return (
    <TabSwipe current="home">
      <Screen>
        {Platform.OS === 'web' ? (
          <WebPageScroll showsVerticalScrollIndicator={false}>
            {header}
            {!feedLoaded ? (
              <>
                <SkeletonPost />
                <SkeletonPost />
              </>
            ) : (
              posts.map(renderPost)
            )}
            {feedBusy && feedLoaded ? <SkeletonPost /> : null}
            {feedLoaded && posts.length === 0 ? (
              <Text style={styles.empty}>{t('timeline.noPosts')}</Text>
            ) : null}
            <View style={{ height: 86 }} />
          </WebPageScroll>
        ) : (
          <FlatList
            data={posts}
            keyExtractor={(p) => p.id}
            ListHeaderComponent={header}
            renderItem={({ item }) => renderPost(item)}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
            }
            onEndReached={() => {
              if (!feedDone && !feedBusy && posts.length > 0) {
                void loadFeed(posts[posts.length - 1]?.created_at, false);
              }
            }}
            onEndReachedThreshold={0.4}
            ListEmptyComponent={
              !feedLoaded ? (
                <>
                  <SkeletonPost />
                  <SkeletonPost />
                </>
              ) : (
                <Text style={styles.empty}>{t('timeline.noPosts')}</Text>
              )
            }
            ListFooterComponent={
              feedBusy && feedLoaded ? (
                <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
              ) : undefined
            }
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: spacing.xl }}
          />
        )}
      </Screen>
    </TabSwipe>
  );
}

function shownName(profile: { display_name: string | null; anonymous_alias: string }) {
  return profile.display_name ?? profile.anonymous_alias;
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.md,
  },
  headerIcon: { width: 40, alignItems: 'center' },
  bellBadge: {
    position: 'absolute',
    top: -2,
    end: 2,
    backgroundColor: '#7C3AED',
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  pillRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  pillWrap: { flex: 1 },
  pillActive: {
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActiveText: { color: '#fff', fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  pillInactive: {
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillInactiveText: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.medium },
  storiesHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  storiesTitle: { color: colors.text, fontSize: fonts.sizes.xl, fontWeight: fonts.weights.bold },
  seeAll: { color: colors.text, fontSize: fonts.sizes.md },
  storyItem: { alignItems: 'center', width: 68 },
  // حلقة بنفسجي حوالين صورة القصة — زي الصورة
  storyRing: {
    borderWidth: 2.5,
    borderColor: '#7C3AED',
    borderRadius: 999,
    padding: 2,
  },
  storyPlus: {
    position: 'absolute',
    bottom: -2,
    end: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#7C3AED',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg,
  },
  storyLabel: {
    color: colors.text,
    fontSize: fonts.sizes.xs,
    marginTop: 5,
    textAlign: 'center',
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
});
