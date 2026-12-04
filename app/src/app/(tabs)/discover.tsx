import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Bell, Heart, Menu, MessageCircle, Search, SlidersHorizontal } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Chip, Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { TabSwipe } from '../../components/TabSwipe';
import { Skeleton } from '../../components/Skeleton';
import { WebPageScroll } from '../../components/WebPageScroll';
import { INTEREST_KEYS } from '../../lib/interests';
import type { Post, PublicProfile, TrendingPost } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fetchDiscover, fetchPublicProfile, isPublicCode } from '../../services/social';
import { fetchTimeline, fetchTrending, postMediaUrl } from '../../services/timeline';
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
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// شاشة البحث — إعادة تصميم 2026-12-04 (كانت "اكتشف"):
// شريط بحث حبة + فلتر، جريد "المميز" بصور بس، وقسم "الرائج"
// بكروت صور كبيرة. مفيش لايف ولا فيديو: البوستات صور/نص/فويس بس.
export default function Discover() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [items, setItems] = useState<PublicProfile[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [ended, setEnded] = useState(false);
  const [interest, setInterest] = useState<string | null>(null);
  const interestRef = useRef<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** كاش أولي (العرض الافتراضي بس: أول صفحة من غير بحث/اهتمام) +
   *  خنق 60 ثانية — نفس نمط home. القايمة عامة فالمفتاح من غير
   *  معرّف مستخدم. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const CACHE_KEY = 'tabcache:discover';

  // المميز + الرائج — صور بس (من غير لايف/فيديو)
  const [featured, setFeatured] = useState<Post[]>([]);
  const [trending, setTrending] = useState<TrendingPost[]>([]);
  const [featuredLoaded, setFeaturedLoaded] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const featuredLoadRef = useRef(0);

  // البحث أو فلتر الاهتمامات شغال؟ — ساعتها بنعرض نتائج الأشخاص
  // بدل أقسام المميز/الرائج.
  const searching = search.trim() !== '' || interest !== null;

  // استرجاع الكاش: البطاقات المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    let live = true;
    readTabCache<PublicProfile[]>(CACHE_KEY).then((c) => {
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

  const load = useCallback(async (p: number, s: string, replace: boolean, force = false) => {
    const isDefault = p === 0 && s === '' && interestRef.current === null && replace;
    if (isDefault) {
      if (loadingRef.current) return;
      if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
      loadingRef.current = true;
    }
    try {
    setLoading(true);
    const rows = await fetchDiscover(p, s, interestRef.current);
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

  const loadFeatured = useCallback(async (force = false) => {
    if (!force && Date.now() - featuredLoadRef.current < TAB_CACHE_TTL_MS) return;
    featuredLoadRef.current = Date.now();
    const [all, trend] = await Promise.all([
      fetchTimeline(undefined, 'all', null),
      fetchTrending(),
    ]);
    // المميز: بوستات بصور بس (أول 6) — من غير فيديو
    setFeatured(all.filter((p) => p.media_type === 'image' && p.media_path).slice(0, 6));
    setTrending(trend);
    setFeaturedLoaded(true);
  }, []);

  const pickInterest = (k: string | null) => {
    setInterest(k);
    interestRef.current = k;
    load(0, search, true);
  };

  useEffect(() => {
    // تحميل أول صفحة عند فتح الشاشة (نمط جلب بيانات قياسي)
    load(0, '', true);
    void loadFeatured();
  }, [load, loadFeatured]);

  useFocusEffect(
    useCallback(() => {
      void loadFeatured();
    }, [loadFeatured]),
  );

  const onSearch = (v: string) => {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const term = v.trim();
      if (UUID_RE.test(term) || isPublicCode(term)) {
        // بحث بالمعرف الدقيق (UUID أو الكود العام A-1…): يعمل حتى لمن
        // أوقف الظهور في الاكتشاف
        const one = await fetchPublicProfile(term);
        setItems(one ? [one] : []);
        setEnded(true);
        return;
      }
      load(0, term, true);
    }, 400);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(
        (async () => {
          await load(0, search, true, true);
          await loadFeatured(true);
        })(),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <TabSwipe current="discover">
      <Screen>
      <WebPageScroll
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }>
        {/* هيدر موحّد: أيقونة شمال، العنوان في النص، الجرس يمين */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.push('/settings')} hitSlop={8}>
            <Menu size={26} color={colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>{t('tabs.search')}</Text>
          <TouchableOpacity onPress={() => router.push('/notifications')} hitSlop={8}>
            <Bell size={26} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* شريط بحث حبة + زرار فلتر */}
        <View style={styles.searchPill}>
          <Search size={20} color={colors.muted} />
          <TextInput
            value={search}
            onChangeText={onSearch}
            placeholder={t('discover.searchPlaceholder')}
            placeholderTextColor={colors.faint}
            autoCapitalize="none"
            style={styles.searchInput}
          />
          <TouchableOpacity
            onPress={() => setShowFilters((v) => !v)}
            hitSlop={8}
            style={[styles.filterBtn, showFilters && styles.filterBtnOn]}>
            <SlidersHorizontal
              size={20}
              color={showFilters ? colors.onPrimary : colors.muted}
            />
          </TouchableOpacity>
        </View>

        {/* صف التصنيفات: بيظهر لما تدوس زرار الفلتر */}
        {showFilters ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            style={{ marginBottom: spacing.md, flexGrow: 0 }}
            contentContainerStyle={{
              gap: spacing.sm,
              paddingStart: 2,
              paddingEnd: spacing.xl,
            }}>
            <TouchableOpacity
              onPress={() => pickInterest(null)}
              style={[styles.filterChip, !interest && styles.filterChipActive]}>
              <Text style={[styles.filterText, !interest && { color: colors.onPrimary }]}>
                {t('interests.all')}
              </Text>
            </TouchableOpacity>
            {INTEREST_KEYS.map((k) => (
              <TouchableOpacity
                key={k}
                onPress={() => pickInterest(interest === k ? null : k)}
                style={[styles.filterChip, interest === k && styles.filterChipActive]}>
                <Text
                  style={[
                    styles.filterText,
                    interest === k && { color: colors.onPrimary },
                  ]}>
                  {t(`interests.${k}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : null}

        {searching ? (
          /* نتائج البحث: أشخاص */
          <View>
            <Text style={styles.sectionTitle}>{t('discover.people')}</Text>
            {loading && items.length === 0 ? <DiscoverSkeletons /> : null}
            <View style={styles.webGrid}>
              {items.map((item) => (
                <View key={item.id} style={styles.webGridCell}>
                  <DiscoverCard item={item} />
                </View>
              ))}
            </View>
            {loading && items.length > 0 ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : null}
            {items.length === 0 && !loading ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : null}
            {!ended && items.length > 0 ? (
              <TouchableOpacity
                style={styles.moreBtn}
                onPress={() => load(page + 1, search, false)}>
                <Text style={styles.moreBtnText}>{t('common.loading')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          /* الوضع الافتراضي: المميز + الرائج — صور بس */
          <View>
            <Text style={styles.sectionTitle}>{t('discover.featured')}</Text>
            {!featuredLoaded ? (
              <DiscoverSkeletons />
            ) : featured.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noFeatured')}</Text>
            ) : (
              <View style={styles.webGrid}>
                {featured.map((p) => (
                  <View key={p.id} style={styles.webGridCell}>
                    <FeaturedCard post={p} />
                  </View>
                ))}
              </View>
            )}

            <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>
              {t('discover.trending')}
            </Text>
            {!featuredLoaded ? (
              <DiscoverSkeletons />
            ) : trending.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noTrending')}</Text>
            ) : (
              trending.map((p) => <TrendingCard key={p.id} post={p} />)
            )}
          </View>
        )}
        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
        <View style={{ height: Platform.OS === 'web' ? 100 : spacing.xl }} />
      </WebPageScroll>
    </Screen>
    </TabSwipe>
  );
}

function DiscoverSkeletons() {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      {[0, 1].map((col) => (
        <View key={col} style={{ flex: 1, gap: spacing.md }}>
          {[0, 1].map((i) => (
            <View key={i} style={{ gap: spacing.sm }}>
              <Skeleton height={150} borderRadius={radius.lg} />
              <Skeleton width="70%" height={14} borderRadius={7} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function DiscoverCard({ item }: { item: PublicProfile }) {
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

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={() =>
        router.push({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } })
      }>
      <Avatar uri={avatar} name={item.shown_name} size={72} />
      <Text style={styles.cardName} numberOfLines={1}>
        {item.shown_name}
      </Text>
      <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Chip
          label={
            item.identity_mode === 'anonymous'
              ? `🕶 ${t('common.anonymous')}`
              : `🌐 ${t('common.public')}`
          }
        />
        {item.is_vip ? <Chip label="👑 VIP" gold /> : null}
      </View>
      {item.bio ? (
        <Text style={styles.cardBio} numberOfLines={2}>
          {item.bio}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

/** كارت صورة مميزة: صورة مربعة بزوايا كبيرة + عدد اللايكات تحتها */
function FeaturedCard({ post }: { post: Post }) {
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
      style={styles.featuredCard}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {url ? (
        <Image
          source={{ uri: url }}
          style={styles.featuredImg}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={url}
        />
      ) : (
        <View style={[styles.featuredImg, { backgroundColor: colors.surfaceLight }]} />
      )}
      <View style={styles.featuredMeta}>
        <Text style={styles.featuredName} numberOfLines={1}>
          {post.shown_name}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Heart size={14} color={colors.vibelyPink} fill={colors.vibelyPink} />
          <Text style={styles.featuredLikes}>{post.likes_count}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

/** كارت رائج كبير: صورة مالية الكارت + اسم الكاتب فوقها */
function TrendingCard({ post }: { post: TrendingPost }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  const hasImage = post.media_type === 'image' && post.media_path;
  useEffect(() => {
    if (!hasImage) return;
    let live = true;
    postMediaUrl(post.media_path).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [hasImage, post.media_path]);
  return (
    <TouchableOpacity
      style={styles.trendCard}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {url ? (
        <Image
          source={{ uri: url }}
          style={styles.trendImg}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={url}
        />
      ) : (
        <View style={[styles.trendImg, { backgroundColor: colors.surfaceLight }]} />
      )}
      <View style={styles.trendOverlay}>
        <Text style={styles.trendName} numberOfLines={1}>
          {post.shown_name}
          {post.is_vip ? ' 👑' : ''}
        </Text>
        {post.body ? (
          <Text style={styles.trendBody} numberOfLines={2}>
            {post.body}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Heart size={14} color={colors.vibelyPink} fill={colors.vibelyPink} />
            <Text style={styles.trendLikes}>{post.likes_count}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <MessageCircle size={14} color={colors.muted} />
            <Text style={styles.trendLikes}>{post.comments_count}</Text>
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontFamily: fonts.families.jakartaBold,
    marginBottom: spacing.md,
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    height: 48,
    marginBottom: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, height: '100%', fontFamily: fonts.families.jakarta },
  filterBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnOn: { backgroundColor: colors.primary },
  filterChip: {
    borderWidth: 1,
    borderColor: colors.stroke,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingHorizontal: 13,
    paddingVertical: 6,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakartaSemiBold },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
  moreBtn: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  moreBtnText: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold },
  webGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingBottom: spacing.sm,
  },
  webGridCell: {
    width: '47%',
  },
  card: {
    flex: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  cardName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakartaBold,
    textAlign: 'center',
  },
  cardBio: { color: colors.muted, fontSize: fonts.sizes.xs, textAlign: 'center', fontFamily: fonts.families.inter },
  featuredCard: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  featuredImg: { width: '100%', aspectRatio: 1, backgroundColor: colors.surfaceLight },
  featuredMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  featuredName: { color: colors.text, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakartaSemiBold, flex: 1 },
  featuredLikes: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.interSemiBold },
  trendCard: {
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    marginBottom: spacing.md,
  },
  trendImg: { width: '100%', height: 260, backgroundColor: colors.surfaceLight },
  trendOverlay: {
    padding: spacing.md,
    gap: 4,
  },
  trendName: { color: colors.text, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold },
  trendBody: { color: colors.muted, fontSize: fonts.sizes.sm, lineHeight: 19, fontFamily: fonts.families.jakarta },
  trendLikes: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.interSemiBold },
});
