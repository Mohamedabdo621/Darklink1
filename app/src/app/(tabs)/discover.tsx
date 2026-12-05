// REDESIGN 2026-12-05 — اكتشف زي الصورة 2 بالظبط:
// لوجو + جرس، بحث + أيقونة فلتر، تبويبات Explore / People / Posts /
// Trending، أشخاص مقترحون (بطاقات أفقية بزر تابِع)، وشبكة منشورات
// 3 أعمدة بعدّاد لايك، وترتيب حسب الشعبية/الأحدث.
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  FlatList,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Logo, Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { TabSwipe } from '../../components/TabSwipe';
import { Skeleton } from '../../components/Skeleton';
import { WebPageScroll } from '../../components/WebPageScroll';
import { INTEREST_KEYS } from '../../lib/interests';
import type { Post, PublicProfile, TrendingPost } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fetchDiscover, fetchPublicProfile, isPublicCode } from '../../services/social';
import { fetchTimeline, fetchTrending, postMediaUrl, toggleFollow } from '../../services/timeline';
import { fetchUnreadNotifications } from '../../services/wallet';
import { useAuth } from '../../contexts/AuthContext';
import { fonts, gradients, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DiscoverTab = 'explore' | 'people' | 'posts' | 'trending';
type SortMode = 'popular' | 'recent';

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export default function Discover() {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const [tab, setTab] = useState<DiscoverTab>('explore');
  const [sort, setSort] = useState<SortMode>('popular');
  const [people, setPeople] = useState<PublicProfile[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [trending, setTrending] = useState<TrendingPost[]>([]);
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [interest, setInterest] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interestRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ppl, tl, tr] = await Promise.all([
        fetchDiscover(0, '', interestRef.current),
        fetchTimeline(undefined, 'all', null),
        fetchTrending(),
      ]);
      setPeople(ppl);
      setPosts(tl);
      setTrending(tr);
      if (profile) setUnreadNotifs(await fetchUnreadNotifications(profile.id));
    } finally {
      setLoading(false);
    }
  }, [profile]);

  useEffect(() => {
    // تحميل أولي عند فتح الشاشة (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const onSearch = (v: string) => {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const term = v.trim();
      if (!term) {
        setPeople(await fetchDiscover(0, '', interestRef.current));
        return;
      }
      if (UUID_RE.test(term) || isPublicCode(term)) {
        const one = await fetchPublicProfile(term);
        setPeople(one ? [one] : []);
        return;
      }
      setPeople(await fetchDiscover(0, term, interestRef.current));
    }, 400);
  };

  const pickInterest = (k: string | null) => {
    setInterest(k);
    interestRef.current = k;
    void fetchDiscover(0, search.trim(), k).then(setPeople);
  };

  const imagePosts = useMemo(() => {
    const imgs = posts.filter((p) => p.media_type === 'image' && p.media_path);
    const sorted = [...imgs];
    if (sort === 'popular') sorted.sort((a, b) => b.likes_count - a.likes_count);
    else sorted.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return sorted;
  }, [posts, sort]);

  const trendingGrid = useMemo(() => {
    const imgs = trending.filter((p) => p.media_type === 'image' && p.media_path);
    return [...imgs].sort((a, b) => b.likes_count - a.likes_count);
  }, [trending]);

  const tabs: { key: DiscoverTab; label: string; icon: string }[] = [
    { key: 'explore', label: t('discover.explore'), icon: 'compass' },
    { key: 'people', label: t('discover.people'), icon: 'person' },
    { key: 'posts', label: t('discover.posts'), icon: 'image' },
    { key: 'trending', label: t('discover.trending'), icon: 'flame' },
  ];

  const header = (
    <>
      <View style={styles.header}>
        <Logo size={24} />
        <View style={{ flex: 1 }} />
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

      {/* بحث + فلتر */}
      <View style={styles.searchBar}>
        <Ionicons name="search-outline" size={20} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={onSearch}
          placeholder={t('discover.searchPeoplePosts')}
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          returnKeyType="search"
        />
        <TouchableOpacity onPress={() => setShowFilters((v) => !v)} hitSlop={8}>
          <Ionicons
            name="options-outline"
            size={22}
            color={showFilters ? colors.primaryBright : colors.primaryBright}
          />
        </TouchableOpacity>
      </View>
      {showFilters ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: spacing.md }}
          contentContainerStyle={{ gap: spacing.sm, paddingEnd: spacing.xl }}>
          <TouchableOpacity
            onPress={() => pickInterest(null)}
            style={[styles.filterChip, !interest && styles.filterChipActive]}>
            <Text style={[styles.filterText, !interest && { color: '#fff' }]}>
              {t('interests.all')}
            </Text>
          </TouchableOpacity>
          {INTEREST_KEYS.map((k) => (
            <TouchableOpacity
              key={k}
              onPress={() => pickInterest(interest === k ? null : k)}
              style={[styles.filterChip, interest === k && styles.filterChipActive]}>
              <Text style={[styles.filterText, interest === k && { color: '#fff' }]}>
                {t(`interests.${k}`)}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      {/* تبويبات: Explore / People / Posts / Trending */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.md }}
        contentContainerStyle={{ gap: spacing.sm }}>
        {tabs.map((tb) => {
          const active = tab === tb.key;
          return (
            <TouchableOpacity
              key={tb.key}
              onPress={() => setTab(tb.key)}
              activeOpacity={0.85}>
              {active ? (
                <LinearGradient
                  colors={
                    resolved === 'classic' ? [...gradients.classicGold] : ['#7C3AED', '#9333EA']
                  }
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.tabPillActive}>
                  <Ionicons name={tb.icon as never} size={16} color="#fff" />
                  <Text style={styles.tabPillActiveText}>{tb.label}</Text>
                </LinearGradient>
              ) : (
                <View style={styles.tabPill}>
                  <Ionicons name={tb.icon as never} size={16} color={colors.text} />
                  <Text style={styles.tabPillText}>{tb.label}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </>
  );

  const exploreContent = (
    <>
      {/* أشخاص مقترحون */}
      <View style={styles.sectionHead}>
        <View style={styles.sectionTitleRow}>
          <Ionicons name="people" size={22} color={colors.primaryBright} />
          <Text style={styles.sectionTitle}>{t('discover.suggestedPeople')}</Text>
        </View>
        <TouchableOpacity onPress={() => setTab('people')} hitSlop={8}>
          <Text style={styles.seeAll}>
            {t('home.seeAll')} {'›'}
          </Text>
        </TouchableOpacity>
      </View>
      {loading ? (
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} width={140} height={190} borderRadius={16} />
          ))}
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.md, paddingEnd: spacing.md }}>
          {people.slice(0, 10).map((p) => (
            <SuggestedCard key={p.id} item={p} />
          ))}
          {people.length === 0 ? (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          ) : null}
        </ScrollView>
      )}

      {/* منشورات للاستكشاف */}
      <View style={[styles.sectionHead, { marginTop: spacing.lg }]}>
        <View style={styles.sectionTitleRow}>
          <Ionicons name="grid-outline" size={20} color={colors.primaryBright} />
          <Text style={styles.sectionTitle}>{t('discover.explorePosts')}</Text>
        </View>
        <TouchableOpacity
          onPress={() => setSort((s) => (s === 'popular' ? 'recent' : 'popular'))}
          hitSlop={8}>
          <Text style={styles.sortText}>
            {t('discover.sortBy')}: {sort === 'popular' ? t('discover.popular') : t('discover.recent')} {'▾'}
          </Text>
        </TouchableOpacity>
      </View>
      <PostGrid posts={imagePosts} />
    </>
  );

  const peopleContent = (
    <FlatList
      data={people}
      keyExtractor={(item) => item.id}
      numColumns={2}
      columnWrapperStyle={{ gap: spacing.md }}
      contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
      scrollEnabled={Platform.OS !== 'web'}
      ListEmptyComponent={
        loading ? (
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            {[0, 1].map((i) => (
              <Skeleton key={i} width={160} height={190} borderRadius={16} />
            ))}
          </View>
        ) : (
          <Text style={styles.empty}>{t('discover.noResults')}</Text>
        )
      }
      renderItem={({ item }) => <SuggestedCard key={item.id} item={item} wide />}
    />
  );

  const postsContent = (
    <>
      <View style={[styles.sectionHead, { marginTop: 0 }]}>
        <View style={styles.sectionTitleRow}>
          <Ionicons name="grid-outline" size={20} color={colors.primaryBright} />
          <Text style={styles.sectionTitle}>{t('discover.explorePosts')}</Text>
        </View>
        <TouchableOpacity
          onPress={() => setSort((s) => (s === 'popular' ? 'recent' : 'popular'))}
          hitSlop={8}>
          <Text style={styles.sortText}>
            {t('discover.sortBy')}: {sort === 'popular' ? t('discover.popular') : t('discover.recent')} {'▾'}
          </Text>
        </TouchableOpacity>
      </View>
      <PostGrid posts={imagePosts} />
    </>
  );

  const trendingContent = (
    <>
      <View style={[styles.sectionHead, { marginTop: 0 }]}>
        <View style={styles.sectionTitleRow}>
          <Ionicons name="flame" size={20} color={colors.primaryBright} />
          <Text style={styles.sectionTitle}>{t('discover.trending')}</Text>
        </View>
      </View>
      <PostGrid posts={trendingGrid} />
    </>
  );

  return (
    <TabSwipe current="discover">
      <Screen>
        {Platform.OS === 'web' ? (
          <WebPageScroll showsVerticalScrollIndicator={false}>
            {header}
            {tab === 'explore'
              ? exploreContent
              : tab === 'people'
                ? peopleContent
                : tab === 'posts'
                  ? postsContent
                  : trendingContent}
            <View style={{ height: 86 }} />
          </WebPageScroll>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false}>
            {header}
            {tab === 'explore'
              ? exploreContent
              : tab === 'people'
                ? peopleContent
                : tab === 'posts'
                  ? postsContent
                  : trendingContent}
            <View style={{ height: spacing.xl }} />
          </ScrollView>
        )}
      </Screen>
    </TabSwipe>
  );
}

/** بطاقة شخص مقترح: حلقة بنفسجي، الاسم، عدد المتابعين، زر تابِع */
function SuggestedCard({ item, wide }: { item: PublicProfile; wide?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    avatarSignedUrl(item.avatar_url).then((u) => {
      if (live) setAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [item.avatar_url]);

  const onFollow = async () => {
    if (busy) return;
    setBusy(true);
    const res = await toggleFollow(item.id);
    setBusy(false);
    if (res.ok && res.following !== undefined) setFollowing(res.following);
    else if (res.ok) setFollowing((v) => !v);
  };

  return (
    <TouchableOpacity
      style={[styles.personCard, wide && { flex: 1 }]}
      onPress={() =>
        router.push({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } })
      }
      activeOpacity={0.85}>
      <View style={styles.personRing}>
        <Avatar uri={avatar} name={item.shown_name} size={72} />
      </View>
      <Text style={styles.personName} numberOfLines={1}>
        {item.shown_name}
        {item.is_vip ? ' 👑' : ''}
      </Text>
      <Text style={styles.personFollowers}>
        {item.followers_count !== undefined
          ? `${formatCount(item.followers_count)} ${t('profile.followers')}`
          : '—'}
      </Text>
      <TouchableOpacity
        style={[styles.followBtn, following && styles.followBtnActive]}
        onPress={onFollow}
        disabled={busy}
        activeOpacity={0.85}>
        <Text style={[styles.followBtnText, following && { color: colors.text }]}>
          {following ? t('discover.following') : t('discover.follow')}
        </Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

/** شبكة منشورات 3 أعمدة — صورة + عدّاد لايك فوقها */
function PostGrid({
  posts,
}: {
  posts: (Post | TrendingPost)[];
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  if (posts.length === 0) {
    return <Text style={styles.empty}>{t('discover.noResults')}</Text>;
  }
  return (
    <View style={styles.grid}>
      {posts.map((p) => (
        <GridCell key={p.id} post={p} />
      ))}
    </View>
  );
}

function GridCell({ post }: { post: Post | TrendingPost }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (post.media_path) {
      postMediaUrl(post.media_path).then((u) => {
        if (live) setUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [post.media_path]);
  return (
    <TouchableOpacity
      style={styles.gridCell}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
      activeOpacity={0.85}>
      {url ? (
        <Image source={{ uri: url }} style={styles.gridImg} resizeMode="cover" />
      ) : (
        <View style={[styles.gridImg, { backgroundColor: colors.surfaceLight }]} />
      )}
      <View style={styles.gridLike}>
        <Ionicons name="heart-outline" size={14} color="#fff" />
        <Text style={styles.gridLikeText}>{formatCount(post.likes_count)}</Text>
      </View>
    </TouchableOpacity>
  );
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
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    marginBottom: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, paddingVertical: 0 },
  filterChip: {
    borderWidth: 1,
    borderColor: colors.stroke,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingHorizontal: 13,
    paddingVertical: 6,
  },
  filterChipActive: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  filterText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.medium },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  tabPillText: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  tabPillActive: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  tabPillActiveText: { color: '#fff', fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  seeAll: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  sortText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.medium },
  personCard: {
    width: 150,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  personRing: {
    borderWidth: 2.5,
    borderColor: '#7C3AED',
    borderRadius: 999,
    padding: 2,
  },
  personName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  personFollowers: { color: colors.muted, fontSize: fonts.sizes.sm },
  followBtn: {
    backgroundColor: '#7C3AED',
    borderRadius: radius.md,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginTop: 2,
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  followBtnActive: { backgroundColor: colors.surfaceLight },
  followBtnText: { color: '#fff', fontWeight: fonts.weights.bold, fontSize: fonts.sizes.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  gridCell: { width: '32.6%', aspectRatio: 1, borderRadius: 4, overflow: 'hidden' },
  gridImg: { width: '100%', height: '100%' },
  gridLike: {
    position: 'absolute',
    bottom: 6,
    start: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  gridLikeText: { color: '#fff', fontSize: fonts.sizes.xs, fontWeight: '700' },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
});
