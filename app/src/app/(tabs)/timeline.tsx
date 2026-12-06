import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ViewStyle,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
import { SkeletonPost } from '../../components/Skeleton';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { useAuth } from '../../contexts/AuthContext';
import { fetchTimeline, fetchTrending, type TimelineFilter } from '../../services/timeline';
import type { Post, TrendingPost } from '../../lib/types';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, radius, shadowGlow, spacing } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

const TABS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'timeline.filterAll' },
  { key: 'foryou', label: 'timeline.filterForYou' },
  { key: 'friends', label: 'timeline.filterFriends' },
  { key: 'trending', label: 'timeline.filterTrending' },
  { key: 'saved', label: 'timeline.filterSaved' },
];

// صفحة المجتمع — تبويبات (الكل/لك/أصدقائي/الرائج/محفوظ) + شريط الرائج اليوم
// + تحديث بالسحب لتحت، وزرار منشور جديد عايم، وفلترة بالهاشتاج
export default function Timeline() {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId } = useAuth();
  const params = useLocalSearchParams<{ tag?: string }>();
  const [posts, setPosts] = useState<Post[]>([]);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [timelineDone, setTimelineDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [trending, setTrending] = useState<TrendingPost[]>([]);
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** كاش أولي (العرض الافتراضي بس: الكل من غير تاج) + خنق 60 ثانية —
   *  نفس نمط home. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const cacheKey = profile ? `tabcache:timeline:${profile.id}` : null;

  type TimelineCache = { posts: Post[]; trending: TrendingPost[] };
  const saveTimelineCache = useCallback(
    async (patch: Partial<TimelineCache>) => {
      if (!cacheKey) return;
      const prev = await readTabCache<TimelineCache>(cacheKey);
      await writeTabCache(cacheKey, {
        posts: prev?.data.posts ?? [],
        trending: prev?.data.trending ?? [],
        ...patch,
      });
    },
    [cacheKey],
  );

  // استرجاع الكاش: البوستات المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!profile || !cacheKey) return;
    let live = true;
    readTabCache<TimelineCache>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setPosts(c.data.posts);
      setTrending(c.data.trending);
      lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  const loadTimeline = useCallback(
    async (before?: string, f: TimelineFilter = filter, tag: string | null = activeTag, force = false) => {
      const isDefault = !before && f === 'all' && !tag;
      if (isDefault) {
        if (loadingRef.current) return;
        if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
        loadingRef.current = true;
      }
      try {
      setTimelineBusy(true);
      const rows = await fetchTimeline(before, f, tag);
      setTimelineBusy(false);
      if (!before) setFirstLoaded(true);
      if (rows.length < 20) setTimelineDone(true);
      if (before) {
        // إزالة التكرار: مع الترتيب الشخصي ممكن بوست من الصفحة الأولى
        // يظهر تاني في التانية (أقدم من المؤشر لكن نقطته عالية) — منمنعش
        // ظهوره مرتين في القايمة.
        setPosts((prev) => [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))]);
      } else {
        setPosts(rows);
        setTimelineDone(rows.length < 20);
      }
      if (isDefault) {
        lastLoadRef.current = Date.now();
        networkLoadedRef.current = true;
        await saveTimelineCache({ posts: rows });
      }
      } finally {
        if (isDefault) loadingRef.current = false;
      }
    },
    [filter, activeTag, saveTimelineCache],
  );

  const loadTrending = useCallback(async (force = false) => {
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    const rows = await fetchTrending();
    setTrending(rows);
    await saveTimelineCache({ trending: rows });
  }, [saveTimelineCache]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(
        (async () => {
          await loadTimeline(undefined, filter, activeTag, true);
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
  }, [loadTimeline, loadTrending, filter, activeTag]);

  const switchFilter = useCallback(
    (f: TimelineFilter) => {
      setActiveTag(null);
      setFilter(f);
      setPosts([]);
      setTimelineDone(false);
      void loadTimeline(undefined, f, null, true);
    },
    [loadTimeline],
  );

  // فتح من هاشتاج # في بوست — فلترة بالتاج
  useEffect(() => {
    if (params.tag) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveTag(params.tag);
      setFilter('tag');
      setPosts([]);
      setTimelineDone(false);
      void loadTimeline(undefined, 'tag', params.tag, true);
    }
  }, [params.tag, loadTimeline]);

  useFocusEffect(
    useCallback(() => {
      loadTimeline();
      if (filter === 'all' && !activeTag) loadTrending();
    }, [loadTimeline, loadTrending, filter, activeTag]),
  );

  // تحميل لا نهائي على سكرول الصفحة — ويب بس (زرار «تحميل المزيد» اللي
  // تحت لسه موجود كبديل). على الموبايل مفيش أي تغيير.
  const isDesktopWeb = useIsDesktopWeb();
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (timelineDone || timelineBusy || posts.length === 0) return;
      void loadTimeline(posts[posts.length - 1]?.created_at);
    }, [timelineDone, timelineBusy, posts, loadTimeline]),
    Platform.OS === 'web',
  );

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <TabSwipe current="timeline">
      <Screen>
        {/* على الويب الصفحة نفسها بتسكرول (WebPageScroll)؛ على الموبايل
            flex:1 هو الإصلاح: من غيره الـ ScrollView بيكبر مع المحتوى
            والزرار العايم "+" بيتحرك مع القايمة بدل ما يثبت. */}
        <WebPageScroll
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          }>
          <Text style={[styles.title, { marginTop: spacing.lg }]}>
            {t('timeline.title')}
          </Text>

          {activeTag ? (
            <TouchableOpacity
              style={styles.tagChip}
              onPress={() => switchFilter('all')}>
              <Text style={styles.tagChipText}>#{activeTag}</Text>
              <Ionicons name="close" size={16} color={colors.onPrimary} />
            </TouchableOpacity>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tabsRow}>
              {TABS.map((tab) => (
                <TouchableOpacity
                  key={tab.key}
                  onPress={() => switchFilter(tab.key)}
                  style={[styles.tab, filter === tab.key && styles.tabOn]}>
                  {/* الفلتر العادي إزاز (20/32)؛ النشط بيفضل بنفسجي معتم
                      عشان يبان — والكروت (بلور أقوى) تبان أوضح منها */}
                  {filter !== tab.key ? (
                    <BlurView
                      intensity={resolved === 'light' ? 20 : 32}
                      tint={resolved === 'light' ? 'light' : 'dark'}
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                    />
                  ) : null}
                  <Text style={[styles.tabText, filter === tab.key && styles.tabTextOn]}>
                    {t(tab.label)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          {filter === 'all' && !activeTag && trending.length > 0 ? (
            <View style={styles.trendBox}>
              <Text style={styles.trendTitle}>🔥 {t('timeline.trendingToday')}</Text>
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
                    <Text style={styles.trendLikes}>❤️ {p.likes_count}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* حالات الفراغ: هياكل أثناء التحميل (مش صفحة فاضية تبان فاضية)،
              ونص "مفيش بوستات" بس بعد ما الجلب يرجع فاضي فعلًا. */}
          {!firstLoaded || (timelineBusy && posts.length === 0) ? (
            <View style={{ marginTop: spacing.md }}>
              <SkeletonPost />
              <SkeletonPost />
              <SkeletonPost />
            </View>
          ) : null}
          {posts.length === 0 && firstLoaded && !timelineBusy ? (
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
              currentUserId={activeIdentityId}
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
          {!timelineDone && posts.length > 0 ? (
            <View style={{ marginBottom: spacing.xl }}>
              <NeonButton
                title={t('common.loading')}
                variant="ghost"
                loading={timelineBusy}
                onPress={() => loadTimeline(posts[posts.length - 1]?.created_at)}
              />
            </View>
          ) : (
            <View style={{ height: spacing.xxl }} />
          )}
          {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
              المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
          <View style={{ height: Platform.OS === 'web' ? 86 : 0 }} />
        </WebPageScroll>
        {/* زر منشور جديد عايم فوق الشريط السفلي — على الويب position:fixed
            في الشاشة (من غيرها كان هيقع في آخر الصفحة الطويلة). */}
        <TouchableOpacity
          onPress={() => router.push('/compose-post')}
          style={[
            styles.fab,
            Platform.OS === 'web' &&
              ({
                position: 'fixed',
                bottom: isDesktopWeb ? 24 : 102,
                zIndex: 10,
              } as unknown as ViewStyle),
          ]}
          hitSlop={8}>
          <Ionicons name="add" size={28} color={colors.onPrimary} />
        </TouchableOpacity>
      </Screen>
    </TabSwipe>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    title: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: fonts.weights.bold,
      marginBottom: spacing.md,
    },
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
    tabText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: '700' },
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
    tagChipText: { color: colors.onPrimary, fontWeight: '700' },
    trendBox: { marginBottom: spacing.md },
    trendTitle: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
      marginBottom: spacing.sm,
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
    trendName: { color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.sm },
    trendBody: { color: colors.text, fontSize: fonts.sizes.sm, lineHeight: 19, marginTop: 4 },
    trendLikes: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 6, fontWeight: '700' },
    /** زر منشور جديد عايم — فوق الشريط السفلي على الطرف */
    fab: {
      position: 'absolute',
      bottom: spacing.lg,
      start: spacing.lg,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      ...shadowGlow,
    },
  });
