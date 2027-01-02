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
import Ionicons from '@expo/vector-icons/Ionicons';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { NeonButton, RetryState, Screen } from '../../components/ui';
import { SkeletonPost } from '../../components/Skeleton';
import PostCard from '../../components/PostCard';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { TabBarScrollView, reportTabBarScroll } from '../../lib/tabs/tabBarScroll';
import HomeFeedList from '../../components/HomeFeedList';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { useAuth } from '../../contexts/AuthContext';
import { fetchTimeline, type TimelineFilter } from '../../services/timeline';
import type { Post } from '../../lib/types';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  isEmptyTabCacheData,
  readTabCache,
  writeTabCache,
} from '../../lib/tabs/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, radius, spacing } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

const TABS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'timeline.filterAll' },
  { key: 'foryou', label: 'timeline.filterForYou' },
  { key: 'friends', label: 'timeline.filterFriends' },
  { key: 'saved', label: 'timeline.filterSaved' },
];

// صفحة المجتمع — تبويبات (الكل/لك/أصدقائي/محفوظ)
// + تحديث بالسحب لتحت، وزرار منشور جديد عايم، وفلترة بالهاشتاج
export default function Timeline() {
  const { colors } = useTheme();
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
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** تحميل أول صفحة فشل فعلًا — خطأ صريح + إعادة محاولة (نمط
   *  home/profile) بدل هياكل للأبد أو فراغ كاذب؛ المعروض/الكاش
   *  بيفضلوا زي ما هما تحته، والفراغ المؤكد حالة منفصلة */
  const [loadError, setLoadError] = useState(false);
  /** تسلسل التحميلات: فشل/نجاح طلب قديم وصل متأخر ما يعلّمش
   *  خطأ ولا يمسحه على طلب أحدث منه */
  const loadSeqRef = useRef(0);
  /** كاش أولي (العرض الافتراضي بس: الكل من غير تاج) + خنق 60 ثانية —
   *  نفس نمط home. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const cacheKey = profile ? `tabcache:timeline:${profile.id}` : null;

  type TimelineCache = { posts: Post[] };
  const saveTimelineCache = useCallback(
    async (patch: Partial<TimelineCache>) => {
      if (!cacheKey) return;
      const prev = await readTabCache<TimelineCache>(cacheKey);
      // بتتنده من تحميل مؤكد النجاح بس — فراغه المؤكد يتسجل
      await writeTabCache(
        cacheKey,
        {
          posts: prev?.data.posts ?? [],
          ...patch,
        },
        { allowEmpty: true },
      );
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
      // كاش فاضي ميختمش طزاجة — التحميل الجاي لازم يحصل فعلًا
      if (!isEmptyTabCacheData(c.data)) lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  const loadTimeline = useCallback(
    async (before?: string, f: TimelineFilter = filter, tag: string | null = activeTag, force = false) => {
      // بوابة البروفايل: قبل الدخول مفيش تحميل ولا تسجيل فراغ —
      // طلب بلا جلسة بيرجع [] وختمه كان بيخنق أول تحميل حقيقي
      if (!profile) return;
      const isDefault = !before && f === 'all' && !tag;
      if (isDefault) {
        if (loadingRef.current) return;
        if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
        loadingRef.current = true;
      }
      const seq = ++loadSeqRef.current;
      try {
      setTimelineBusy(true);
      // بدء محاولة أول صفحة جديدة يمسح خطأ قديم — المعروض ثابت
      // أثناءها، وبلا معروض بترجع الهياكل لحد ما تخلص
      if (!before) setLoadError(false);
      const rows = await fetchTimeline(before, f, tag);
      // الوصول هنا = نجاح مؤكد (الفشل بيرمي وبيقع في catch) —
      // حتى الفراغ الحقيقي بيتطبق وبيتختم وبيتكتب
      if (!before) {
        setFirstLoaded(true);
        if (seq === loadSeqRef.current) setLoadError(false);
      }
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
      } catch {
        // فشل التحميل — المعروض والمحفوظ زي ما هما، بلا أي ختم
        // ولا كتابة فراغ. فشل أول صفحة بيبان خطأ صريح + إعادة
        // محاولة؛ فشل صفحة تالية فوق بوستات ظاهرة ما بيغطيهاش
        // (زرار «تحميل المزيد» هو إعادة محاولته)
        if (!before && seq === loadSeqRef.current) setLoadError(true);
      } finally {
        if (seq === loadSeqRef.current) setTimelineBusy(false);
        if (isDefault) loadingRef.current = false;
      }
    },
    [filter, activeTag, saveTimelineCache, profile],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(
        (async () => {
          await loadTimeline(undefined, filter, activeTag, true);
        })(),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  }, [loadTimeline, filter, activeTag]);

  const switchFilter = useCallback(
    (f: TimelineFilter) => {
      setActiveTag(null);
      setFilter(f);
      // المعروض مبيتمسحش قبل نجاح التحميل الجديد — فشله يسيب
      // اللي ظاهر زي ما هو بدل صفحة فاضية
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
      // المعروض مبيتمسحش قبل نجاح تحميل التاج
      setTimelineDone(false);
      void loadTimeline(undefined, 'tag', params.tag, true);
    }
  }, [params.tag, loadTimeline]);

  useFocusEffect(
    useCallback(() => {
      loadTimeline();
    }, [loadTimeline]),
  );

  const isDesktopWeb = useIsDesktopWeb();
  const loadMore = useCallback(() => {
    if (timelineDone || timelineBusy || posts.length === 0 || loadError) return;
    void loadTimeline(posts[posts.length - 1]?.created_at);
  }, [timelineDone, timelineBusy, posts, loadError, loadTimeline]);
  useWebWindowScrollEndReached(loadMore, Platform.OS === 'web');

  // كولباكات ثابتة: inline كانت بتكسر memo بتاع PostCard
  // فكل إعادة رسم للشاشة تعيد رسم كل البطاقات الظاهرة.
  const onPostChanged = useCallback((np: Post) => {
    setPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)));
  }, []);
  const onPostDeleted = useCallback((id: string) => {
    setPosts((prev) => prev.filter((x) => x.id !== id));
  }, []);
  const onOpenComments = useCallback((pp: Post) => {
    router.push({ pathname: '/post/[id]', params: { id: pp.id } });
  }, []);

  if (!profile) return <Screen>{null}</Screen>;

  const listHeader = (
    <>
      <Text style={[styles.title, { marginTop: spacing.lg }]}>
        {t('timeline.title')}
      </Text>
      {activeTag ? (
        <TouchableOpacity
          style={styles.tagChip}
          hitSlop={2}
          accessibilityRole="button"
          accessibilityLabel={`${t('misc.a11yClearFilter')} #${activeTag}`}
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
              hitSlop={2}
              onPress={() => switchFilter(tab.key)}
              style={[styles.tab, filter === tab.key && styles.tabOn]}>
              <Text style={[styles.tabText, filter === tab.key && styles.tabTextOn]}>
                {t(tab.label)}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </>
  );

  return (
    <TabSwipe current="timeline">
      <Screen edgeToEdge>
        {Platform.OS === 'web' ? (
          <TabBarScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 96 }}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            }>
            {listHeader}
            {loadError && !timelineBusy ? (
              <RetryState
                icon="cloud-offline-outline"
                text={t('common.loadFailed')}
                onRetry={() => void loadTimeline(undefined, filter, activeTag, true)}
              />
            ) : null}
            {!loadError && (!firstLoaded || (timelineBusy && posts.length === 0)) ? (
              <View style={{ marginTop: spacing.md }}>
                <SkeletonPost />
                <SkeletonPost />
                <SkeletonPost />
              </View>
            ) : null}
            {posts.length === 0 && firstLoaded && !timelineBusy && !loadError ? (
              <View style={{ alignItems: 'center', paddingVertical: spacing.xl }}>
                <Ionicons name="chatbubbles-outline" size={36} color={colors.faint} />
                <Text style={{ color: colors.muted, marginTop: spacing.sm, textAlign: 'center' }}>
                  {filter === 'friends'
                    ? t('timeline.noFriendsPosts')
                    : filter === 'saved'
                      ? t('timeline.noSavedPosts')
                      : t('timeline.noPosts')}
                </Text>
              </View>
            ) : null}
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserId={activeIdentityId}
                isAdmin={profile.is_admin}
                onChanged={onPostChanged}
                onDeleted={onPostDeleted}
                onOpenComments={onOpenComments}
              />
            ))}
            {!timelineDone && posts.length > 0 && !loadError ? (
              <View style={{ marginBottom: spacing.xl, marginHorizontal: spacing.md }}>
                <NeonButton
                  title={t('common.loading')}
                  variant="ghost"
                  loading={timelineBusy}
                  onPress={loadMore}
                />
              </View>
            ) : (
              <View style={{ height: spacing.xxl }} />
            )}
            <View style={{ height: 86 }} />
          </TabBarScrollView>
        ) : (
          // الموبايل: نفس قائمة الرئيسية الافتراضية (FlatList +
          // جلب وسائط مجمّع) بدل ScrollView بكل البطاقات مركّبة
          // واستعلام وسائط لكل بطاقة — ده كان أصل التقطيع هنا.
          // فيزياء تمرير النظام الناتيف بلا أي تعديل.
          <HomeFeedList
            header={listHeader}
            posts={posts}
            feedLoaded={firstLoaded}
            feedBusy={timelineBusy}
            feedError={loadError}
            emptyText={
              filter === 'friends'
                ? t('timeline.noFriendsPosts')
                : filter === 'saved'
                  ? t('timeline.noSavedPosts')
                  : t('timeline.noPosts')
            }
            onRetry={() => void loadTimeline(undefined, filter, activeTag, true)}
            currentUserId={activeIdentityId}
            isAdmin={profile.is_admin}
            onChanged={onPostChanged}
            onDeleted={onPostDeleted}
            onOpenComments={onOpenComments}
            onEndReached={loadMore}
            onScrollY={reportTabBarScroll}
            maintainVisiblePosition={false}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            }
          />
        )}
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
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('misc.a11yCompose')}>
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
      paddingHorizontal: spacing.md,
    },
    tabsRow: {
      gap: spacing.sm,
      paddingBottom: spacing.md,
      paddingHorizontal: spacing.md,
    },
    tab: {
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      minHeight: 44,
      justifyContent: 'center',
    },
    tabOn: {},
    tabText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700' },
    tabTextOn: { color: colors.primaryBright },
    tagChip: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: spacing.sm,
      backgroundColor: colors.primary,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      minHeight: 44,
      marginBottom: spacing.md,
      marginHorizontal: spacing.md,
    },
    tagChipText: { color: colors.onPrimary, fontWeight: '700' },
    /** زر منشور جديد عايم — فوق الشريط السفلي على الطرف */
    fab: {
      position: 'absolute',
      bottom: spacing.lg,
      start: spacing.lg * 2,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
