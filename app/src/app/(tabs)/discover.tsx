import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import { useTranslation } from 'react-i18next';
import { Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { TabSwipe } from '../../components/TabSwipe';
import { Skeleton } from '../../components/Skeleton';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { INTEREST_KEYS } from '../../lib/interests';
import type { PublicProfile } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fetchDiscover, fetchPublicProfile, isPublicCode } from '../../services/social';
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

  const pickInterest = (k: string | null) => {
    setInterest(k);
    interestRef.current = k;
    load(0, search, true);
  };

  useEffect(() => {
    // تحميل أول صفحة عند فتح الشاشة (نمط جلب بيانات قياسي)
    load(0, '', true);
  }, [load]);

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
      await withTimeout(load(0, search, true, true), REFRESH_TIMEOUT_MS, 'refresh');
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  };

  // تحميل لا نهائي على سكرول الصفحة — ويب بس (بديل onEndReached بتاع
  // الـ FlatList). على الموبايل مفيش أي تغيير.
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (loading || ended) return;
      load(page + 1, search, false);
    }, [loading, ended, page, search, load]),
    Platform.OS === 'web',
  );

  return (
    <TabSwipe current="discover">
      <Screen>
      {/* حقل البحث أول عنصر وبلا إطار — أيقونة + مؤشر بس (ترتيب معتمد) */}
      <View style={styles.searchBar}>
        <Ionicons name="search-outline" size={21} color={colors.muted} />
        <TextInput
          value={search}
          onChangeText={onSearch}
          placeholder={t('discover.searchPlaceholder')}
          placeholderTextColor={colors.muted}
          cursorColor={colors.primaryBright}
          selectionColor={colors.primaryBright}
          autoCapitalize="none"
          returnKeyType="search"
          style={styles.searchInput}
        />
        {search ? (
          <TouchableOpacity onPress={() => onSearch('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {/* صف التصنيفات: سكرول أفقي بحشوة نهاية عشان آخر شريحة (أفلام)
          متتقصّش، ومؤشر سكرول ظاهر عشان يبان إن الصف بيتحرك. */}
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
          <Text style={[styles.filterText, !interest && { color: colors.primaryBright, fontWeight: '800' }]}>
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
                interest === k && { color: colors.primaryBright, fontWeight: '800' },
              ]}>
              {t(`interests.${k}`)}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {Platform.OS === 'web' ? (
        <View style={styles.webGrid}>
          {items.map((item) => (
            <View key={item.id} style={styles.webGridCell}>
              <DiscoverCard item={item} />
            </View>
          ))}
          {loading && items.length === 0 ? <DiscoverSkeletons /> : null}
          {loading && items.length > 0 ? (
            <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
          ) : null}
          {ended && items.length > 0 ? (
            <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
          ) : null}
          {items.length === 0 && !loading ? (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          ) : null}
        </View>
      ) : (
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        numColumns={2}
        columnWrapperStyle={{ gap: spacing.md }}
        contentContainerStyle={{
          gap: spacing.md,
          paddingBottom: spacing.xl,
        }}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEndReached={() => {
          if (!loading && !ended) load(page + 1, search, false);
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={() =>
          loading ? (
            // هياكل بطاقات اكتشاف (عمودين زي البطاقات) بدل صفحة فاضية
            // + سبينر تحت أثناء التحميل الأول
            <DiscoverSkeletons />
          ) : (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          )
        }
        ListFooterComponent={() =>
          loading && items.length > 0 ? (
            <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
          ) : ended && items.length > 0 ? (
            <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
          ) : null
        }
        renderItem={({ item }) => <DiscoverCard item={item} />}
      />
      )}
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
              <Skeleton height={150} borderRadius={12} />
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
      {item.bio ? (
        <Text style={styles.cardBio} numberOfLines={2}>
          {item.bio}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // شرائح نصية سادة من غير إطار — النشط بنفسجي بس
  filterChip: { paddingHorizontal: 4, paddingVertical: 6 },
  filterChipActive: {},
  filterText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.medium },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 3,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md + 1,
    paddingVertical: 0,
    // ويب: بلا إطار تركيز من المتصفح — المؤشر بس زي واتساب
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
  // شبكة الويب: نفس عمودين الـ FlatList بس كـ View عادية في تدفق
  // المستند، فالصفحة نفسها بتسكرول (WebPageScroll). الخلية 47% زي
  // بطاقات المتجر — عشان الـ gap ميفضلش عمود تاني على السطر.
  webGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingBottom: 96,
  },
  webGridCell: {
    width: '47%',
  },
  card: {
    flex: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  cardAvatar: { width: 72, height: 72, borderRadius: 36 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  cardBio: { color: colors.muted, fontSize: fonts.sizes.xs, textAlign: 'center' },
});
