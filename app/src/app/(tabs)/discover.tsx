import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { NeonInput, Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { Skeleton } from '../../components/Skeleton';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import type { Post, PublicProfile } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import {
  fetchDiscover,
  fetchPublicProfile,
  isPublicCode,
  searchPostsMedia,
  type DiscoverProfile,
} from '../../services/social';
import { fetchFollowers, fetchFollowing, postMediaUrl, toggleFollow } from '../../services/timeline';
import PostCard from '../../components/PostCard';
import { useAuth } from '../../contexts/AuthContext';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, radius, spacing } from '../../theme';
import {
  useTabBarHeight,
  useTabBarScrollHandler,
} from '../../lib/tabBarVisibility';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ContentTab = 'all' | 'people' | 'posts' | 'media';

const CONTENT_TABS: { key: ContentTab; label: string }[] = [
  { key: 'all', label: 'discover.tabAll' },
  { key: 'people', label: 'discover.tabPeople' },
  { key: 'posts', label: 'discover.tabPosts' },
  { key: 'media', label: 'discover.tabMedia' },
];

export default function Discover() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me, activeIdentityId } = useAuth();
  // البند 107: سكرول القوايم بيخفي/يظهر شريط التبويبات (زي فيسبوك)
  const tabBarScroll = useTabBarScrollHandler();
  const tabBarHeight = useTabBarHeight();
  const [items, setItems] = useState<DiscoverProfile[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [ended, setEnded] = useState(false);
  const [contentTab, setContentTab] = useState<ContentTab>('all');
  const [contentPosts, setContentPosts] = useState<Post[]>([]);
  const [contentLoading, setContentLoading] = useState(false);
  const [explorePosts, setExplorePosts] = useState<Post[]>([]);
  /** أنا بتابعه / بيتابعني — لتحديد «أصدقاء» (متابعة متبادلة).
   *  العرض لسه مفيهوش i_follow/follows_me فبتتقرا من قوايم المتابعة
   *  (RPCs موجودة)؛ لو العرض جاب الحقلين بعدين الصف بيستخدمهم. */
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(new Set());
  /** البند 68 (القسم الرابع): أزرار متابعة مشغولة حالياً — مؤشر
   *  بدل الدوسة الميتة */
  const [followBusyIds, setFollowBusyIds] = useState<Set<string>>(new Set());
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef('');
  /** البند 72: «جارٍ البحث» — زمن الانتظار 400ms + الجلب نفسه */
  const [searchPending, setSearchPending] = useState(false);
  /** البند 11: دوسة البروفايل تتفتح بدوسة مقصودة بس — أثناء
   *  تقليب القايمة الدوسات بتتجاهل */
  const listScrollingRef = useRef(false);
  const scrollEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** كاش أولي (العرض الافتراضي بس: أول صفحة من غير بحث) +
   *  خنق 60 ثانية — نفس نمط home. القايمة عامة فالمفتاح من غير
   *  معرّف مستخدم. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const CACHE_KEY = 'tabcache:discover';

  // استرجاع الكاش: الصفوف المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    let live = true;
    readTabCache<DiscoverProfile[]>(CACHE_KEY).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setItems(c.data);
      setEnded(c.data.length < 20);
      setPage(0);
      lastLoadRef.current = c.savedAt;
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, []);

  // قوايم المتابعة بتاعتي — مرة واحدة عند الدخول (لتحديد الأصدقاء
  // ولفلترة «اكتشف المحتوى» من غير المتابَعين).
  useEffect(() => {
    if (!me) return;
    let live = true;
    Promise.all([fetchFollowing(me.id), fetchFollowers(me.id)]).then(
      ([following, followers]) => {
        if (!live) return;
        setFollowingIds(new Set(following.map((u) => u.user_id)));
        setFollowerIds(new Set(followers.map((u) => u.user_id)));
      },
    );
    return () => {
      live = false;
    };
  }, [me]);

  const load = useCallback(async (p: number, s: string, replace: boolean, force = false) => {
    const isDefault = p === 0 && s === '' && replace;
    if (isDefault) {
      if (loadingRef.current) return;
      if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
      loadingRef.current = true;
    }
    try {
    setLoading(true);
    const rows = await fetchDiscover(p, s, null);
    setLoading(false);
    setEnded(rows.length < 20);
    setItems((prev) => (replace ? rows : [...prev, ...rows]));
    setPage(p);
    if (isDefault) {
      lastLoadRef.current = Date.now();
      networkLoadedRef.current = true;
      await writeTabCache(CACHE_KEY, rows);
    }
    } finally {
      if (isDefault) loadingRef.current = false;
    }
  }, []);

  /** بحث المحتوى (بوستات/وسائط) عبر RPC — لنفس كلمة البحث، أو
   *  استكشاف عام لما مفيش كلمة (قسم «اكتشف المحتوى»). */
  const loadContent = useCallback(async (q: string, forExplore = false) => {
    if (forExplore) {
      const rows = await searchPostsMedia('', 12);
      const mine = me?.id;
      setExplorePosts(
        rows.filter(
          (p) => p.author_id !== mine && !followingIds.has(p.author_id),
        ),
      );
      return;
    }
    setContentLoading(true);
    try {
      setContentPosts(await searchPostsMedia(q, 20));
    } finally {
      setContentLoading(false);
    }
  }, [me?.id, followingIds]);

  useEffect(() => {
    // تحميل أول صفحة عند فتح الشاشة (نمط جلب بيانات قياسي)
    load(0, '', true);
  }, [load]);

  // «اكتشف المحتوى» بيتجلب لما قوايم المتابعة تجهز (الفلترة محتاجاها)
  const exploreLoadedRef = useRef(false);
  useEffect(() => {
    if (exploreLoadedRef.current) return;
    if (!me) return;
    exploreLoadedRef.current = true;
    // الجلب في استمرار غير متزامن (مش setState متزامن جوه الـ effect):
    // loadContent بتحدّث الحالة بس بعد await الجلب.
    void (async () => {
      await loadContent('', true);
    })();
  }, [me, loadContent]);

  const onSearch = (v: string) => {
    setSearch(v);
    searchRef.current = v;
    // البند 72: مؤشر «جارٍ البحث» من أول ضغطة لحد ما النتايج توصل
    setSearchPending(true);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const term = v.trim();
      if (UUID_RE.test(term) || isPublicCode(term)) {
        // بحث بالمعرف الدقيق (UUID أو الكود العام A-1…): يعمل حتى لمن
        // أوقف الظهور في الاكتشاف
        const one = await fetchPublicProfile(term);
        setItems(one ? [one as DiscoverProfile] : []);
        setEnded(true);
        setSearchPending(false);
        return;
      }
      await load(0, term, true);
      if (contentTab === 'posts' || contentTab === 'media') {
        await loadContent(term);
      }
      setSearchPending(false);
    }, 400);
  };

  /** البند 72: مسح البحث — بيرجع القايمة الافتراضية */
  const clearSearch = useCallback(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setSearch('');
    searchRef.current = '';
    setSearchPending(false);
    void load(0, '', true);
  }, [load]);

  const switchContentTab = (tab: ContentTab) => {
    setContentTab(tab);
    if (tab === 'posts' || tab === 'media') {
      void loadContent(searchRef.current.trim());
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(load(0, search, true, true), REFRESH_TIMEOUT_MS, 'refresh');
      if (contentTab === 'posts' || contentTab === 'media') {
        await loadContent(searchRef.current.trim());
      }
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      // تحديث خفيف عند الرجوع — القايمة نفسها متخنّقة بكاش 60 ثانية
      if (contentTab === 'all') void loadContent('', true);
    }, [contentTab, loadContent]),
  );

  // تحميل لا نهائي على سكرول الصفحة — ويب بس (بديل onEndReached بتاع
  // الـ FlatList). على الموبايل مفيش أي تغيير.
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (loading || ended) return;
      load(page + 1, search, false);
    }, [loading, ended, page, search, load]),
    Platform.OS === 'web',
  );

  /** صديق = متابعة متبادلة: أنا بتابعه وهو بيتابعني. الحقلان من
   *  العرض لو موجودين، وإلا قوايم المتابعة. */
  const isFriend = useCallback(
    (item: DiscoverProfile) => {
      const iFollow = item.i_follow ?? followingIds.has(item.id);
      const followsMe = item.follows_me ?? followerIds.has(item.id);
      return iFollow && followsMe;
    },
    [followingIds, followerIds],
  );

  const onToggleFollow = useCallback(
    async (item: DiscoverProfile) => {
      if (followBusyIds.has(item.id)) return;
      const wasFollowing = followingIds.has(item.id);
      setFollowBusyIds((prev) => new Set(prev).add(item.id));
      setFollowingIds((prev) => {
        const next = new Set(prev);
        if (wasFollowing) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      const res = await toggleFollow(item.id);
      setFollowBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      if (!res.ok || res.following === wasFollowing) {
        // فشل — رجّع الحالة
        setFollowingIds((prev) => {
          const next = new Set(prev);
          if (wasFollowing) next.add(item.id);
          else next.delete(item.id);
          return next;
        });
      }
    },
    [followingIds, followBusyIds],
  );

  // اقتراحات حيّة تحت البحث: من النتايج المحمّلة (اسم + @username)
  const query = search.trim().toLowerCase();
  const suggestions = useMemo(() => {
    if (!query) return [];
    return items
      .filter(
        (it) =>
          (it.shown_name ?? '').toLowerCase().includes(query) ||
          (it.username ?? '').toLowerCase().includes(query),
      )
      .slice(0, 5);
  }, [items, query]);

  const openProfile = (item: PublicProfile) => {
    // البند 11: لمسة أثناء تقليب القايمة متفتحش حاجة — الدوسة
    // المقصودة والقايمة واقفة بس هي اللي بتفتح البروفايل
    if (listScrollingRef.current) return;
    router.push({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } });
  };

  /** البند 11: تتبّع تقليب القايمة — الدوسات بتتجاهل من أول
   *  السحب لحد ~150ms بعد وقوف القايمة */
  const onListScrollBegin = useCallback(() => {
    if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    listScrollingRef.current = true;
  }, []);
  const onListScrollEnd = useCallback(() => {
    if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    scrollEndTimer.current = setTimeout(() => {
      listScrollingRef.current = false;
    }, 150);
  }, []);

  const header = (
    <>
      <Text style={styles.title}>{t('discover.title')}</Text>
      {/* البند 72: مؤشر بحث + زر مسح جنب الحقل */}
      <View style={styles.searchRow}>
        <View style={{ flex: 1 }}>
          <NeonInput
            value={search}
            onChangeText={onSearch}
            placeholder={t('discover.searchPlaceholder')}
            autoCapitalize="none"
          />
        </View>
        {searchPending || (loading && query) ? (
          <ActivityIndicator
            color={colors.muted}
            style={styles.searchSideBtn}
          />
        ) : search ? (
          <TouchableOpacity
            onPress={clearSearch}
            hitSlop={8}
            style={styles.searchSideBtn}
            accessibilityLabel="clear-search">
            <Ionicons name="close-circle" size={24} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {/* اقتراحات حيّة تحت البحث — صف (اسم + @username)، الدوسة
          بتفتح الملف؛ الصورة الحقيقية مش البديلة (البند 72) */}
      {suggestions.length > 0 ? (
        <View style={styles.suggestBox}>
          {suggestions.map((s) => (
            <SuggestRow key={s.id} item={s} onOpen={() => openProfile(s)} />
          ))}
        </View>
      ) : null}
      {/* تبويبات نوع المحتوى — بدل شرايح الاهتمامات */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.md, flexGrow: 0 }}
        contentContainerStyle={{ gap: spacing.sm, paddingStart: 2, paddingEnd: spacing.xl }}>
        {CONTENT_TABS.map((tab) => (
          <TouchableOpacity
            key={tab.key}
            onPress={() => switchContentTab(tab.key)}
            hitSlop={6}
            style={[styles.filterChip, contentTab === tab.key && styles.filterChipActive]}>
            <Text
              style={[
                styles.filterText,
                contentTab === tab.key && { color: colors.onPrimary },
              ]}>
              {t(tab.label)}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {(contentTab === 'all' || contentTab === 'people') && !query ? (
        <Text style={styles.sectionTitle}>{t('discover.suggestedPeople')}</Text>
      ) : null}
    </>
  );

  const renderPerson = ({ item }: { item: DiscoverProfile }) => (
    <DiscoverRow
      item={item}
      friend={isFriend(item)}
      following={followingIds.has(item.id)}
      followBusy={followBusyIds.has(item.id)}
      onToggleFollow={() => void onToggleFollow(item)}
      onOpen={() => openProfile(item)}
    />
  );

  const renderPostCard = ({ item: post }: { item: Post }) => (
    <PostCard
      post={post}
      currentUserId={activeIdentityId}
      isAdmin={me?.is_admin ?? false}
      onChanged={(updated) =>
        setContentPosts((prev) =>
          prev.map((p) => (p.id === updated.id ? updated : p)),
        )
      }
      onDeleted={(deletedId) =>
        setContentPosts((prev) => prev.filter((p) => p.id !== deletedId))
      }
      onOpenComments={(p) =>
        router.push({ pathname: '/post/[id]', params: { id: p.id } })
      }
    />
  );

  const mediaPosts = useMemo(
    () => contentPosts.filter((p) => p.media_path && (p.media_type === 'image' || p.media_type === 'video')),
    [contentPosts],
  );

  const exploreSection =
    contentTab === 'all' && !query && explorePosts.length > 0 ? (
      <View style={{ marginTop: spacing.lg }}>
        <Text style={styles.sectionTitle}>{t('discover.exploreContent')}</Text>
        <View style={styles.mediaGrid}>
          {explorePosts
            .filter((p) => p.media_path)
            .slice(0, 9)
            .map((p) => (
              <MediaCell key={p.id} post={p} />
            ))}
        </View>
        {explorePosts.filter((p) => p.media_path).length === 0
          ? explorePosts.slice(0, 5).map((p) => (
              <PostCard
                key={p.id}
                post={p}
                currentUserId={activeIdentityId}
                isAdmin={me?.is_admin ?? false}
                onChanged={() => {}}
                onDeleted={(id) =>
                  setExplorePosts((prev) => prev.filter((x) => x.id !== id))
                }
                onOpenComments={(pp) =>
                  router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                }
              />
            ))
          : null}
      </View>
    ) : null;

  // --- الويب: الصفحة نفسها بتسكرول (View عادية) ---
  if (Platform.OS === 'web') {
    return (
      <Screen>
        {header}
        {contentTab === 'posts' ? (
          <View>
            {contentLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : contentPosts.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : (
              contentPosts.map((p) => <View key={p.id}>{renderPostCard({ item: p })}</View>)
            )}
          </View>
        ) : contentTab === 'media' ? (
          <View style={styles.mediaGrid}>
            {contentLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : mediaPosts.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : (
              mediaPosts.map((p) => <MediaCell key={p.id} post={p} />)
            )}
          </View>
        ) : (
          <View>
            {items.map((item) => (
              <View key={item.id}>{renderPerson({ item })}</View>
            ))}
            {loading && items.length === 0 ? <DiscoverSkeletons /> : null}
            {loading && items.length > 0 ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : null}
            {/* البند 73: قسم الاستكشاف قبل سطر النهاية */}
            {exploreSection}
            {ended && items.length > 0 ? (
              <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
            ) : null}
            {items.length === 0 && !loading ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : null}
          </View>
        )}
        <View style={{ height: 96 }} />
      </Screen>
    );
  }

  if (contentTab === 'posts') {
    return (
      <Screen>
        <FlatList
          key="discover-posts-list"
          data={contentPosts}
          keyExtractor={(p) => p.id}
          ListHeaderComponent={header}
          renderItem={renderPostCard}
          refreshing={refreshing}
          onRefresh={onRefresh}
          onScroll={tabBarScroll}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingBottom: spacing.xl + tabBarHeight }}
          ListEmptyComponent={() =>
            contentLoading ? (
              <View style={{ marginTop: spacing.md }}>
                <Skeleton height={180} borderRadius={12} />
              </View>
            ) : (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            )
          }
        />
      </Screen>
    );
  }

  if (contentTab === 'media') {
    return (
      <Screen>
        <FlatList
          key="discover-media-list"
          data={mediaPosts}
          keyExtractor={(p) => p.id}
          numColumns={3}
          ListHeaderComponent={header}
          renderItem={({ item }) => <MediaCell post={item} />}
          refreshing={refreshing}
          onRefresh={onRefresh}
          onScroll={tabBarScroll}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingBottom: spacing.xl + tabBarHeight }}
          ListEmptyComponent={() =>
            contentLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            )
          }
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <FlatList
        key="discover-people-list"
        data={items}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: spacing.xl + tabBarHeight }}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onScroll={tabBarScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={onListScrollBegin}
        onScrollEndDrag={onListScrollEnd}
        onMomentumScrollEnd={onListScrollEnd}
        onEndReached={() => {
          if (!loading && !ended) load(page + 1, search, false);
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={() =>
          loading ? (
            <DiscoverSkeletons />
          ) : (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          )
        }
        ListFooterComponent={() => (
          <>
            {loading && items.length > 0 ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : null}
            {/* البند 73: قسم الاستكشاف قبل سطر النهاية */}
            {exploreSection}
            {ended && items.length > 0 ? (
              <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
            ) : null}
          </>
        )}
        renderItem={renderPerson}
      />
    </Screen>
  );
}

function DiscoverSkeletons() {
  return (
    <View style={{ gap: spacing.md }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
          <Skeleton width={56} height={56} borderRadius={28} />
          <View style={{ flex: 1, gap: 6 }}>
            <Skeleton width="60%" height={14} borderRadius={7} />
            <Skeleton width="40%" height={12} borderRadius={6} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** دواير متداخلة لصور الأصدقاء المشتركين — بتظهر بس لما العدد > 0 */
function MutualAvatars({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<(string | null)[]>([]);
  useEffect(() => {
    let live = true;
    Promise.all(paths.slice(0, 3).map((p) => avatarSignedUrl(p))).then((u) => {
      if (live) setUrls(u);
    });
    return () => {
      live = false;
    };
  }, [paths]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {urls.map((u, i) => (
        <View key={i} style={{ marginStart: i === 0 ? 0 : -8 }}>
          <Avatar uri={u} name="" size={20} />
        </View>
      ))}
    </View>
  );
}

/** صف اقتراح بحث — بيحلّ الصورة الحقيقية (البند 72) بدل
 *  البديلة بالأحرف الأولى */
function SuggestRow({
  item,
  onOpen,
}: {
  item: DiscoverProfile;
  onOpen: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [avatar, setAvatar] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    avatarSignedUrl(item.avatar_url).then((u) => {
      if (live) setAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [item.avatar_url]);
  return (
    <TouchableOpacity style={styles.suggestRow} onPress={onOpen}>
      <Avatar uri={avatar} name={item.shown_name} size={36} />
      <View style={{ flex: 1 }}>
        <Text style={styles.suggestName} numberOfLines={1}>
          {item.shown_name}
        </Text>
        <Text style={styles.suggestHandle} numberOfLines={1}>
          @{item.username ?? item.anonymous_alias ?? '—'}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

/** صف اكتشاف عمودي — مش بطاقة مربعة (item 16) */
function DiscoverRow({
  item,
  friend,
  following,
  followBusy,
  onToggleFollow,
  onOpen,
}: {
  item: DiscoverProfile;
  friend: boolean;
  following: boolean;
  followBusy: boolean;
  onToggleFollow: () => void;
  onOpen: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [avatar, setAvatar] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    avatarSignedUrl(item.avatar_url).then((u) => {
      if (live) setAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [item.avatar_url]);

  const mutualCount = item.mutual_friends_count ?? 0;

  return (
    <TouchableOpacity style={styles.row} onPress={onOpen} activeOpacity={0.8}>
      <Avatar uri={avatar} name={item.shown_name} size={56} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowName} numberOfLines={1}>
          {item.shown_name}
        </Text>
        <Text style={styles.rowHandle} numberOfLines={1}>
          @{item.username ?? item.anonymous_alias ?? '—'}
        </Text>
        {item.bio ? (
          <Text style={styles.rowBio} numberOfLines={1}>
            {item.bio}
          </Text>
        ) : null}
        {mutualCount > 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            {item.mutual_friend_avatars?.length ? (
              <MutualAvatars paths={item.mutual_friend_avatars} />
            ) : null}
            <Text style={styles.mutualText}>
              {t('discover.mutualFriends', { count: mutualCount })}
            </Text>
          </View>
        ) : null}
        {(item.followers_count ?? 0) > 0 ? (
          <Text style={styles.followersText}>
            {t('discover.followersCount', { count: item.followers_count })}
          </Text>
        ) : null}
      </View>
      {friend ? (
        <View style={styles.friendBadge}>
          <Text style={styles.friendBadgeText}>{t('discover.friends')} ✓</Text>
        </View>
      ) : (
        <TouchableOpacity
          style={[
            styles.followBtn,
            following && styles.followBtnOn,
            followBusy && { opacity: 0.6 },
          ]}
          onPress={onToggleFollow}
          disabled={followBusy}
          activeOpacity={0.8}>
          {followBusy ? (
            <ActivityIndicator size="small" color={following ? colors.text : colors.onPrimary} />
          ) : (
            <Text
              style={[styles.followBtnText, following && { color: colors.text }]}>
              {following ? t('timeline.following') : t('timeline.follow')}
            </Text>
          )}
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
}

/** خلية وسائط في شبكة الصور/الفيديوهات وقسم «اكتشف المحتوى» */
function MediaCell({ post }: { post: Post }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    postMediaUrl(post.media_path).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [post.media_path]);
  return (
    <TouchableOpacity
      style={styles.mediaCell}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {url ? (
        <Image source={{ uri: url }} style={styles.mediaImg} contentFit="cover" />
      ) : (
        // البند 78 (القسم الرابع): هيكل وميض بدل مربع رمادي سادة
        <Skeleton width="100%" height="100%" />
      )}
      {post.media_type === 'video' ? (
        <Text style={styles.mediaVideoMark}>▶</Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** البند 13: شيبس اكتشف أوضح — نص أفتح وخط أتقل، سطح باين،
   *  ودوسة أكبر. المفعّلة تفضل بنفسجي. */
  filterChip: {
    borderWidth: 1,
    borderColor: colors.stroke,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
  /** البند 72: صف البحث — الحقل + مؤشر/زر مسح جنبه */
  searchRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  searchSideBtn: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.sm,
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
  /** اقتراحات البحث الحيّة — صفوف اسم + @username تحت البحث */
  suggestBox: {
    marginBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  suggestName: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '700' },
  suggestHandle: { color: colors.muted, fontSize: fonts.sizes.sm },
  /** صف شخص عمودي — فاصل شعري بس، من غير كرت/حدود */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  rowName: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  rowHandle: { color: colors.faint, fontSize: fonts.sizes.sm },
  rowBio: { color: colors.muted, fontSize: fonts.sizes.sm },
  mutualText: { color: colors.muted, fontSize: fonts.sizes.xs },
  followersText: { color: colors.faint, fontSize: fonts.sizes.xs },
  /** شارة «أصدقاء ✓» خضرا — بدل زر المتابعة */
  friendBadge: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  friendBadgeText: { color: '#22c55e', fontSize: fonts.sizes.sm, fontWeight: '700' },
  /** زر المتابعة الموحّد (البند 68 — القسم الرابع): متابعة = تعبئة
   *  أساسية؛ أتابعه = محيطي محايد (مش سطح رمادي يبان معطّل) */
  followBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 7,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followBtnOn: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  followBtnText: { color: colors.onPrimary, fontSize: fonts.sizes.sm, fontWeight: '700' },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
  },
  mediaCell: {
    width: '32%',
    aspectRatio: 1,
    overflow: 'hidden',
  },
  mediaImg: { width: '100%', height: '100%' },
  mediaVideoMark: {
    position: 'absolute',
    top: 6,
    end: 6,
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
  },
});
