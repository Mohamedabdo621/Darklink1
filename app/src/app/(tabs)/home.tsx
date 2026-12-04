import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Bell, Flame, Gift, Heart, RefreshCw, X } from 'lucide-react-native';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { GlowCard, Logo, NeonButton, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline, fetchTrending, type TimelineFilter } from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { shownNameOf, type Post, type PublicProfile, type Story, type TrendingPost } from '../../lib/types';
import {
  checkAchievements,
  claimDailyReward,
  fetchDailyStatus,
  fetchStories,
  type DailyStatus,
} from '../../services/features';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/wallet';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

interface StoryGroup {
  userId: string;
  user: PublicProfile | null;
  avatar: string | null;
  count: number;
  mine: boolean;
}

// فلاتر الفيد (كانت في شاشة المجتمع — اتدمجت هنا في إعادة تصميم 2026-12-04)
const FEED_TABS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'timeline.filterAll' },
  { key: 'friends', label: 'timeline.filterFriends' },
  { key: 'trending', label: 'timeline.filterTrending' },
  { key: 'saved', label: 'timeline.filterSaved' },
];

export default function Home() {
  const { colors } = useTheme();
  const isDesktopWeb = useIsDesktopWeb();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const params = useLocalSearchParams<{ tag?: string }>();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [daily, setDaily] = useState<DailyStatus | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  /** أول تحميل اكتمل؟ — قبلها مفيش أي رقم/حالة بتتعرض (لا "0 جواهر" ولا
   *  "استلمت ✓" كاذبة): هياكل بس. بعد أول تحميل البيانات القديمة بتفضل
   *  ظاهرة لحد ما الجديد ييجي (مفيش وميض هياكل مع كل رجوع للصفحة). */
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** كاش أولي + خنق إعادة الجلب: آخر تحميل ناجح من الشبكة (أو من الكاش
   *  المحفوظ) — الجلب من الشبكة مبيتكررش قبل 60 ثانية إلا بتحديث
   *  مقصود (سحب/مطالبة/إعادة محاولة). loadingRef بيمنع تحميلين
   *  متزامنين لما تأثير التركيب والتركيز يضرب هو كمان عند التركيب. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);

  type HomeCache = {
    avatar: string | null;
    unreadNotifs: number;
    daily: DailyStatus | null;
    storyGroups: StoryGroup[];
  };
  const cacheKey = profile ? `tabcache:home:${profile.id}` : null;
  const feedCacheKey = profile ? `tabcache:home-feed:${profile.id}` : null;

  // استرجاع الكاش عند توفّر البروفايل: البيانات المحفوظة بتظهر فورًا
  // (من غير هياكل) والتحديث بييجي في الخلفية من load(). الحارس بيمنع
  // كاش قديم يغطّي على بيانات شبكة أحدث لو الجلب خلص الأول.
  useEffect(() => {
    if (!profile || !cacheKey) return;
    let live = true;
    readTabCache<HomeCache>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setAvatar(c.data.avatar);
      setUnreadNotifs(c.data.unreadNotifs);
      setDaily(c.data.daily);
      setStoryGroups(c.data.storyGroups);
      lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  const load = useCallback(async (force = false) => {
    if (!profile) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    const avatarUrl = await avatarSignedUrl(profile.avatar_url);
    setAvatar(avatarUrl);
    const unread = await fetchUnreadNotifications(profile.id);
    setUnreadNotifs(unread);
    const dailyStatus = await fetchDailyStatus();
    setDaily(dailyStatus);
    // الستوري: تجميع حسب المستخدم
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
    // إنجازات جديدة؟
    const fresh = await checkAchievements();
    if (fresh.length) {
      appAlert(
        t('achievements.unlocked'),
        fresh.map((k) => '• ' + t(`achievements.${k}`)).join('\n'),
      );
    }
    setFirstLoaded(true);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) {
      await writeTabCache(cacheKey, {
        avatar: avatarUrl,
        unreadNotifs: unread,
        daily: dailyStatus,
        storyGroups: groups,
      } satisfies HomeCache);
    }
    } finally {
      loadingRef.current = false;
    }
  }, [profile, t, cacheKey]);

  const onClaim = async () => {
    setClaiming(true);
    const res = await claimDailyReward();
    setClaiming(false);
    if (res?.claimed) {
      appAlert(
        t('home.dailyTitle'),
        `${t('home.dailyGot')} ${res.amount} 💎 — ${res.streak} ${t('home.streakDays')}`,
      );
      load(true);
    }
  };

  // جلب مسبق: الشاشة دي بتتركّب على البارد والفيديو الافتتاحي لسه
  // شغال (~2.2 ثانية) — فالجلب بيبدأ ورا الفيديو والبيانات بتكون
  // جاهزة (أو شبه جاهزة) لما يخلص. حارس التحميل المتزامن بيمنع
  // ازدواج مع useFocusEffect اللي بيضرب هو كمان عند التركيب.
  useEffect(() => {
    void load();
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // ---------- الفيد المدمج (كان شاشة المجتمع) ----------
  const [posts, setPosts] = useState<Post[]>([]);
  const [trending, setTrending] = useState<TrendingPost[]>([]);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const feedLoadingRef = useRef(false);
  const feedNetworkLoadedRef = useRef(false);
  const feedLastLoadRef = useRef(0);

  type FeedCache = { posts: Post[]; trending: TrendingPost[] };
  const saveFeedCache = useCallback(
    async (patch: Partial<FeedCache>) => {
      if (!feedCacheKey) return;
      const prev = await readTabCache<FeedCache>(feedCacheKey);
      await writeTabCache(feedCacheKey, {
        posts: prev?.data.posts ?? [],
        trending: prev?.data.trending ?? [],
        ...patch,
      });
    },
    [feedCacheKey],
  );

  useEffect(() => {
    if (!profile || !feedCacheKey) return;
    let live = true;
    readTabCache<FeedCache>(feedCacheKey).then((c) => {
      if (!live || !c || feedNetworkLoadedRef.current) return;
      setPosts(c.data.posts);
      setTrending(c.data.trending);
      feedLastLoadRef.current = c.savedAt;
      setFeedLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, feedCacheKey]);

  const loadFeed = useCallback(
    async (before?: string, f: TimelineFilter = filter, tag: string | null = activeTag, force = false) => {
      const isDefault = !before && f === 'all' && !tag;
      if (isDefault) {
        if (feedLoadingRef.current) return;
        if (!force && isCacheFresh(feedLastLoadRef.current, TAB_CACHE_TTL_MS)) return;
        feedLoadingRef.current = true;
      }
      try {
        setFeedBusy(true);
        const rows = await fetchTimeline(before, f, tag);
        setFeedBusy(false);
        if (!before) setFeedLoaded(true);
        if (rows.length < 20) setFeedDone(true);
        if (before) {
          setPosts((prev) => [...prev, ...rows]);
        } else {
          setPosts(rows);
          setFeedDone(rows.length < 20);
        }
        if (isDefault) {
          feedLastLoadRef.current = Date.now();
          feedNetworkLoadedRef.current = true;
          await saveFeedCache({ posts: rows });
        }
      } finally {
        if (isDefault) feedLoadingRef.current = false;
      }
    },
    [filter, activeTag, saveFeedCache],
  );

  const loadTrending = useCallback(async (force = false) => {
    if (!force && isCacheFresh(feedLastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    const rows = await fetchTrending();
    setTrending(rows);
    await saveFeedCache({ trending: rows });
  }, [saveFeedCache]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await withTimeout(
        (async () => {
          await loadFeed(undefined, filter, activeTag, true);
          if (filter === 'all' && !activeTag) await loadTrending(true);
        })(),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  }, [loadFeed, loadTrending, filter, activeTag]);

  const switchFilter = useCallback(
    (f: TimelineFilter) => {
      setActiveTag(null);
      setFilter(f);
      setPosts([]);
      setFeedDone(false);
      void loadFeed(undefined, f, null, true);
    },
    [loadFeed],
  );

  // فتح من هاشتاج # في بوست — فلترة بالتاج
  useEffect(() => {
    if (params.tag) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveTag(params.tag);
      setFilter('tag');
      setPosts([]);
      setFeedDone(false);
      void loadFeed(undefined, 'tag', params.tag, true);
    }
  }, [params.tag, loadFeed]);

  useFocusEffect(
    useCallback(() => {
      loadFeed();
      if (filter === 'all' && !activeTag) loadTrending();
    }, [loadFeed, loadTrending, filter, activeTag]),
  );

  // تحميل لا نهائي على سكرول الصفحة — ويب بس (زرار «تحميل المزيد» اللي
  // تحت لسه موجود كبديل). على الموبايل مفيش أي تغيير.
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (feedDone || feedBusy || posts.length === 0) return;
      void loadFeed(posts[posts.length - 1]?.created_at);
    }, [feedDone, feedBusy, posts, loadFeed]),
    Platform.OS === 'web',
  );

  if (!profile) return <Screen>{null}</Screen>;

  const name = shownNameOf(profile);
  // مجموعتي أنا (لو عندي ستوريهات) — بتظهر أول واحد في الصف
  const myGroup = storyGroups.find((g) => g.mine);

  return (
    <TabSwipe current="home">
      <Screen>
      <WebPageScroll
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }>
        <View
          style={[
            styles.header,
            // على ديسكتوب الويب بس: الشريط العلوي بيثبت فوق والصفحة
            // بتسكرول تحته — من غيره كان بيختفي مع السكرول. خلفية معتمة
            // + zIndex عشان المحتوى اللي بيعدّي تحته ميبانش من خلاله
            // ولا يغطيه (الأخوات اللي بعده في الـ DOM بتترسم فوقه
            // من غير zIndex صريح).
            isDesktopWeb
              ? ({
                  position: 'sticky',
                  top: 0,
                  zIndex: 10,
                  backgroundColor: colors.bg,
                  marginVertical: 0,
                  paddingVertical: spacing.md,
                } as unknown as ViewStyle)
              : null,
          ]}>
          <View style={{ width: 40 }} />
          <Logo size={24} />
          <TouchableOpacity
            onPress={() => router.push('/notifications')}
            style={styles.bell}>
            <Bell size={24} color={colors.text} />
            {/* الشارة بتظهر بس بعد ما عدد غير المقروء يتحمل فعلًا:
                قبلها 0 مش معناها "مفيش إشعارات" — معناها "لسه متحملش".
                والعدد بيتصفّر بجد لما تفتح صفحة الإشعارات (هي اللي بتعلّم
                الكل كمقروء)، فمقارنة لقطتين قبل/بعد فتحها مش اختلاف ثيم. */}
            {firstLoaded && unreadNotifs > 0 ? (
              <View style={styles.bellBadge}>
                <Text style={{ color: colors.white, fontSize: 9, fontFamily: fonts.families.jakartaBold }}>
                  {unreadNotifs}
                </Text>
              </View>
            ) : null}
          </TouchableOpacity>
        </View>

        {/* شريط الستوري */}
        {!firstLoaded ? (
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
          {/* "قصتي": لو عندي ستوريهات الدوس عليها يفتح الستوري بتاعي (وضع المالك)،
              ولو مفيش يفتح إنشاء قصة جديدة — وعلامة + بتضيف قصة جديدة على طول */}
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
            <View>
              <Avatar uri={avatar} name={name} size={72} />
              <TouchableOpacity
                style={styles.storyPlus}
                onPress={() => router.push('/story-new')}>
                <Text style={{ color: colors.onPrimary, fontSize: 13, fontFamily: fonts.families.jakartaBold }}>
                  +
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.storyLabel}>{t('home.yourStory')}</Text>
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
                <Avatar uri={g.avatar} name={g.user?.shown_name} size={72} />
                <Text style={styles.storyLabel} numberOfLines={1}>
                  {g.user?.shown_name ?? '—'}
                </Text>
              </TouchableOpacity>
            ))}
        </ScrollView>
        )}

        {/* المكافأة اليومية — تحذير: daily بيبدأ null، والنص القديم كان
            بيعتبر أي قيمة غير claimable = "استلمت ✓"، فأثناء التحميل
            أو لو الـ RPC فشل كانت البطاقة بتقول "استلمت" من غير ما
            يتستلم حاجة. دلوقتي: هيكل أثناء التحميل، ولو الجلب فشل بعد
            التحميل بتظهر "تعذّر التحميل" مع إعادة محاولة، ومفيش حكم
            "استلمت" إلا لما daily_status يرجع claimable=false. */}
        <GlowCard style={styles.dailyCard}>
          {!firstLoaded ? (
            <View style={{ gap: 10 }}>
              <Skeleton width="60%" height={16} borderRadius={8} />
              <Skeleton width="40%" height={14} borderRadius={7} />
            </View>
          ) : daily === null ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Gift size={30} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold }}>
                  {t('home.dailyTitle')}
                </Text>
                <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2, fontFamily: fonts.families.jakarta }}>
                  تعذّر تحميل الحالة — دوس لإعادة المحاولة
                </Text>
              </View>
              <TouchableOpacity onPress={() => void load(true)} hitSlop={8}>
                <RefreshCw size={24} color={colors.primaryBright} />
              </TouchableOpacity>
            </View>
          ) : (
            <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Gift size={30} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold }}>
                {t('home.dailyTitle')}
              </Text>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2, fontFamily: fonts.families.jakarta }}>
                {daily && daily.streak > 0
                  ? `🔥 ${daily.streak} ${t('home.streakDays')} — `
                  : ''}
                {daily?.claimable
                  ? `+${daily.next_amount} 💎`
                  : t('home.dailyClaimed')}
              </Text>
            </View>
          </View>
          {daily?.claimable ? (
            <View style={{ marginTop: spacing.md }}>
              <NeonButton
                title={t('home.dailyClaim')}
                onPress={onClaim}
                loading={claiming}
              />
            </View>
          ) : null}
            </>
          )}
        </GlowCard>

        {/* فلاتر الفيد */}
        {activeTag ? (
          <TouchableOpacity
            style={styles.tagChip}
            onPress={() => switchFilter('all')}>
            <Text style={styles.tagChipText}>#{activeTag}</Text>
            <X size={16} color={colors.onPrimary} />
          </TouchableOpacity>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabsRow}>
            {FEED_TABS.map((tab) => (
              <TouchableOpacity
                key={tab.key}
                onPress={() => switchFilter(tab.key)}
                style={[styles.tab, filter === tab.key && styles.tabOn]}>
                <Text style={[styles.tabText, filter === tab.key && styles.tabTextOn]}>
                  {t(tab.label)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* شريط الرائج اليوم — بس في فلتر الكل من غير تاج */}
        {filter === 'all' && !activeTag && trending.length > 0 ? (
          <View style={styles.trendBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.sm }}>
              <Flame size={18} color={colors.vibelyPink} fill={colors.vibelyPink} />
              <Text style={styles.trendTitle}>{t('timeline.trendingToday')}</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {trending.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={styles.trendCard}
                  onPress={() =>
                    router.push({ pathname: '/post/[id]', params: { id: p.id } })
                  }>
                  <Text style={styles.trendName} numberOfLines={1}>
                    {p.shown_name}
                  </Text>
                  <Text style={styles.trendBody} numberOfLines={2}>
                    {p.body}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 }}>
                    <Heart size={14} color={colors.vibelyPink} fill={colors.vibelyPink} />
                    <Text style={styles.trendLikes}>{p.likes_count}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* حالات الفراغ: هياكل أثناء التحميل (مش صفحة فاضية تبان فاضية)،
            ونص "مفيش بوستات" بس بعد ما الجلب يرجع فاضي فعلًا. */}
        {!feedLoaded || (feedBusy && posts.length === 0) ? (
          <View style={{ marginTop: spacing.md }}>
            <SkeletonPost />
            <SkeletonPost />
            <SkeletonPost />
          </View>
        ) : null}
        {posts.length === 0 && feedLoaded && !feedBusy ? (
          <Text style={{ color: colors.muted, marginBottom: spacing.lg }}>
            {filter === 'friends'
              ? t('timeline.noFriendsPosts')
              : filter === 'saved'
                ? t('timeline.noSavedPosts')
                : t('timeline.noPosts')}
          </Text>
        ) : null}
        {posts.map((p) => (
          <PostCard
            key={p.id}
            post={p}
            currentUserId={profile.id}
            isAdmin={profile.is_admin}
            onChanged={(np) =>
              setPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)))
            }
            onDeleted={(id) => setPosts((prev) => prev.filter((x) => x.id !== id))}
            onOpenComments={(pp) =>
              router.push({ pathname: '/post/[id]', params: { id: pp.id } })
            }
          />
        ))}
        {!feedDone && posts.length > 0 ? (
          <View style={{ marginBottom: spacing.xl }}>
            <NeonButton
              title={t('common.loading')}
              variant="ghost"
              loading={feedBusy}
              onPress={() => loadFeed(posts[posts.length - 1]?.created_at)}
            />
          </View>
        ) : (
          <View style={{ height: spacing.xxl }} />
        )}
        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
        <View style={{ height: Platform.OS === 'web' ? 86 : 0 }} />
      </WebPageScroll>
    </Screen>
    </TabSwipe>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  bell: { width: 40, alignItems: 'center' },
  bellBadge: {
    position: 'absolute',
    top: -4,
    end: 2,
    backgroundColor: colors.danger,
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  storyItem: { alignItems: 'center', width: 68 },
  storyAvatar: { width: 54, height: 54, borderRadius: 27 },
  storyPlus: {
    position: 'absolute',
    bottom: -2,
    end: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg,
  },
  storyLabel: {
    color: colors.text,
    fontSize: fonts.sizes.xs,
    fontFamily: fonts.families.interMedium,
    marginTop: 5,
    textAlign: 'center',
  },
  dailyCard: { marginBottom: spacing.lg },
  tabsRow: { gap: spacing.sm, paddingBottom: spacing.md },
  tab: {
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.glass,
    overflow: 'hidden',
  },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { color: colors.text, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakartaBold },
  tabTextOn: { color: colors.onPrimary },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  tagChipText: { color: colors.onPrimary, fontFamily: fonts.families.jakartaBold },
  trendBox: { marginBottom: spacing.md },
  trendTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakartaBold,
  },
  trendCard: {
    width: 220,
    marginEnd: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.glassBorder,
  },
  trendName: { color: colors.primaryBright, fontFamily: fonts.families.jakartaSemiBold, fontSize: fonts.sizes.sm },
  trendBody: { color: colors.text, fontSize: fonts.sizes.sm, lineHeight: 19, marginTop: 4, fontFamily: fonts.families.jakarta },
  trendLikes: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.interSemiBold },
});
