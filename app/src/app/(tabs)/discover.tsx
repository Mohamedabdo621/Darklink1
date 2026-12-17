import { pushOnce } from '../../lib/nav';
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
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { TabSwipe } from '../../components/TabSwipe';
import { IntentionalPressable } from '../../components/IntentionalPressable';
import { Skeleton } from '../../components/Skeleton';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { INTEREST_KEYS } from '../../lib/interests';
import type { FollowUser, PublicProfile } from '../../lib/types';
import { useAuth } from '../../contexts/AuthContext';
import { avatarSignedUrl } from '../../services/profile';
import { fetchDiscoverResult, fetchPublicProfile, isPublicCode } from '../../services/social';
import { LoadError } from '../../components/LoadError';
import { fetchFollowers, fetchFollowing } from '../../services/timeline';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { reportTabBarScroll } from '../../lib/tabBarScroll';
import { logError } from '../../services/errorLog';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** مشتركون لشخص ظاهر: أول ٣ للصور المتراكبة + العدد الكلي + هل أتابعه أنا */
interface MutualInfo {
  mutuals: FollowUser[];
  total: number;
  iFollow: boolean;
}

export default function Discover() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const myId = profile?.id;
  const [items, setItems] = useState<PublicProfile[]>([]);
  const [mutualById, setMutualById] = useState<Record<string, MutualInfo>>({});
  /** أشخاص اتطلب مشتركوهم خلاص — مفيش إعادة جلب لنفس الشخص في الجلسة */
  const mutualRequestedRef = useRef<Set<string>>(new Set());
  /** قائمة اللي بتابعهم: بتتجاب مرة واحدة لكل حساب وتتخزن كوعد مشترك */
  const myFollowingRef = useRef<{ id: string; promise: Promise<FollowUser[]> } | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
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
    const { rows, error } = await withTimeout(
      fetchDiscoverResult(p, s, interestRef.current),
      10_000,
      'discover',
    ).catch(() => ({ rows: [] as PublicProfile[], error: true }));
    setLoading(false);
    setLoadError(error && p === 0);
    if (error) return;
    setEnded(rows.length < 20);
    setItems((prev) => (replace ? rows : [...prev, ...rows]));
    setPage(p);
    if (isDefault) {
      lastLoadRef.current = Date.now();
      networkLoadedRef.current = true;
      await writeTabCache(CACHE_KEY, rows);
    }
    } catch (e) {
      // فشل الجلب كان بيبقى unhandled rejection والهياكل معلّقة
      void logError(e, 'discover/load');
      setLoading(false);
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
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

  /**
   * تجربة مؤقتة عميل-فقط للمشتركين (N+1): fetchFollowing(أنا) مرة
   * واحدة، وبعدها fetchFollowers لكل شخص ظاهر جديد بالتوازي، والتقاطع
   * بيتحسب محليًا. ده غالي: صفحة ٢٠ شخص = ٢١ طلب RPC، وكل صفحة/بحث
   * جديد بيضيف طلب لكل شخص جديد. الحل الصح لاحقًا RPC مجمّعة واحدة
   * على الخادم ترجع المشتركين لكل القائمة مرة واحدة — لحد ما تتعمل،
   * دي تجربة للتحقق من الشكل بس. النتائج بتتدمج في setState واحدة
   * للكل عشان الصفوف متقفزش واحدة واحدة، وبتتخزن بالمعرف فالرجوع
   * لنفس الأشخاص مبيعيدش الجلب ولا القفزة. فشل أي جلب بيعدي بصمت
   * والقائمة بتفضل شغالة من غير سطر مشتركين.
   */
  useEffect(() => {
    if (!myId || items.length === 0) return;
    const missing = items.filter(
      (it) => it.id !== myId && !mutualRequestedRef.current.has(it.id),
    );
    if (missing.length === 0) return;
    missing.forEach((it) => mutualRequestedRef.current.add(it.id));
    (async () => {
      try {
        if (!myFollowingRef.current || myFollowingRef.current.id !== myId) {
          myFollowingRef.current = {
            id: myId,
            promise: fetchFollowing(myId).catch(() => [] as FollowUser[]),
          };
        }
        const mine = await myFollowingRef.current.promise;
        const mineIds = new Set(mine.map((u) => u.user_id));
        const results = await Promise.all(
          missing.map(async (it) => {
            try {
              // حساب خاص مش بتابع صاحبه: قائمته محجوبة خادميًا، بلا طلب
              if (
                (it as { is_private?: boolean }).is_private &&
                !mineIds.has(it.id)
              ) {
                return [it.id, { mutuals: [], total: 0, iFollow: false }] as const;
              }
              const followers = await fetchFollowers(it.id);
              const mutuals = followers.filter(
                (f) => f.user_id !== myId && f.user_id !== it.id && mineIds.has(f.user_id),
              );
              const info: MutualInfo = {
                mutuals: mutuals.slice(0, 3),
                total: mutuals.length,
                iFollow: mineIds.has(it.id),
              };
              return [it.id, info] as const;
            } catch {
              return null;
            }
          }),
        );
        const entries = results.filter(
          (r): r is readonly [string, MutualInfo] => r !== null,
        );
        // الدمج بيحصل حتى لو القائمة اتغيرت في النص: النتيجة مربوطة
        // بالمعرف، فهتظهر جاهزة من غير قفزة لو الشخص رجع للعرض.
        if (entries.length > 0) {
          setMutualById((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
        }
      } catch {
        // فشل الجلب لا يكسر القائمة — الصفوف بتفضل بسطرين
      }
    })();
  }, [items, myId]);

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
      {/* اهتمامات نصية هادية بلا إطار وبلا مؤشر تمرير ظاهر —
          النشط بنفسجي عريض بس */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.sm, flexGrow: 0, height: 64 }}
        contentContainerStyle={{
          gap: 20,
          // حشو بداية/رأسي أوسع: أول شريحة وحروف العربي (نقط/تشكيل)
          // كانت بتتقص عند حافة منطقة التمرير
          paddingStart: spacing.md,
          paddingEnd: spacing.xl,
          paddingVertical: spacing.sm,
          alignItems: 'center',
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
        <View style={styles.webList}>
          {items.map((item) => (
            <DiscoverCard key={item.id} item={item} mutual={mutualById[item.id]} />
          ))}
          {loading && items.length === 0 ? <DiscoverSkeletons /> : null}
          {loading && items.length > 0 ? (
            <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
          ) : null}
          {ended && items.length > 0 ? (
            <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
          ) : null}
          {items.length === 0 && !loading && loadError ? (
            <LoadError compact onRetry={() => load(0, search, true, true)} />
          ) : items.length === 0 && !loading ? (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          ) : null}
        </View>
      ) : (
      <FlatList
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => reportTabBarScroll(e.nativeEvent.contentOffset.y)}
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{
          // الشريط عايم فوق المحتوى — آخر كارت لازم يعدّي فوقه
          paddingBottom: 96,
        }}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEndReached={() => {
          if (!loading && !ended) load(page + 1, search, false);
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={() =>
          loadError && !loading ? (
            <LoadError compact onRetry={() => load(0, search, true, true)} />
          ) : loading ? (
            // هياكل صفوف أشخاص بدل صفحة فاضية أثناء التحميل الأول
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
        renderItem={({ item }) => (
          <DiscoverCard item={item} mutual={mutualById[item.id]} />
        )}
      />
      )}
    </Screen>
    </TabSwipe>
  );
}

function DiscoverSkeletons() {
  return (
    <View>
      {[0, 1, 2, 3, 4].map((i) => (
        <View
          key={i}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 13,
            paddingVertical: 11,
          }}>
          <Skeleton width={56} height={56} borderRadius={28} />
          <View style={{ flex: 1, gap: 7 }}>
            <Skeleton width="42%" height={15} borderRadius={7} />
            <Skeleton width="28%" height={12} borderRadius={6} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** صورة مشترك صغيرة ٢٢ بإطار بلون الخلفية — للتراكب في سطر المشتركين */
function MutualAvatar({ user, overlap }: { user: FollowUser; overlap: boolean }) {
  const { colors } = useTheme();
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    avatarSignedUrl(user.avatar_url)
      .then((u) => {
        if (live) setUri(u);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [user.avatar_url]);

  return (
    <IntentionalPressable
      hitSlop={8}
      onPress={() =>
        pushOnce({
          pathname: '/user/[id]',
          params: { id: user.public_code ?? user.user_id },
        })
      }
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        padding: 2,
        backgroundColor: colors.bg,
        marginStart: overlap ? -8 : 0,
      }}>
      <Avatar uri={uri} name={user.shown_name} size={18} />
    </IntentionalPressable>
  );
}

function DiscoverCard({ item, mutual }: { item: PublicProfile; mutual?: MutualInfo }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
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

  const handle = item.username ?? item.anonymous_alias ?? null;
  const showMutual = !!mutual && mutual.total > 0;
  const formatCount = (n: number) =>
    i18n.language?.startsWith('ar')
      ? String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])
      : String(n);
  return (
    // ضغطة مقصودة: لمسة طبيعية ثابتة بس تدخل البروفايل — اللمسة
    // الخفيفة العابرة أو الحركة أثناء اللمس لا تنفّذ شيئًا
    <IntentionalPressable
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.2 : 1 }]}
      onPress={() =>
        pushOnce({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } })
      }>
      <Avatar uri={avatar} name={item.shown_name} size={56} />
      <View style={{ flex: 1, minWidth: 0, paddingTop: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text style={[styles.rowName, { flexShrink: 1 }]} numberOfLines={1}>
            {item.shown_name}
          </Text>
          {(item as { is_private?: boolean }).is_private ? (
            <Ionicons name="lock-closed" size={13} color={colors.muted} />
          ) : null}
        </View>
        {handle ? (
          <Text style={styles.rowHandle} numberOfLines={1}>
            @{handle}
          </Text>
        ) : item.bio ? (
          <Text style={styles.rowHandle} numberOfLines={1}>
            {item.bio}
          </Text>
        ) : null}
        {showMutual ? (
          <View style={styles.mutualRow}>
            <View style={styles.mutualStack}>
              {mutual.mutuals.map((u, i) => (
                <MutualAvatar key={u.user_id} user={u} overlap={i > 0} />
              ))}
            </View>
            <Text style={styles.mutualText} numberOfLines={1}>
              {mutual.iFollow ? (
                <>
                  <Text style={styles.mutualName}>{t('discover.youFollow')}</Text>
                  {' · '}
                </>
              ) : null}
              {t('discover.mutualPrefix')}{' '}
              <Text style={styles.mutualName}>{mutual.mutuals[0]?.shown_name}</Text>
              {mutual.total === 2 ? (
                <>
                  {' '}
                  {t('discover.mutualAnd')}{' '}
                  <Text style={styles.mutualName}>{mutual.mutuals[1]?.shown_name}</Text>
                </>
              ) : mutual.total > 2 ? (
                <>
                  {' '}
                  <Text style={styles.mutualName}>
                    {t('discover.mutualOthers', { count: formatCount(mutual.total - 1) })}
                  </Text>
                </>
              ) : null}
            </Text>
          </View>
        ) : null}
      </View>
    </IntentionalPressable>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // شرائح نصية سادة من غير إطار — النشط بنفسجي بس.
  // flexShrink 0 + lineHeight 22: الشريحة متتضغطش والنص العربي ميتقصش
  filterChip: { paddingHorizontal: 4, paddingVertical: 8, flexShrink: 0, minHeight: 44, justifyContent: 'center' },
  filterChipActive: {},
  filterText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
    // صندوق سطر أوسع + حشو رأسي: حروف العربي (نقط فوق/تحت) كانت
    // بتتقص وباين نص الشريحة على موبايل Alex رغم lineHeight 22
    lineHeight: 28,
    paddingVertical: 2,
    includeFontPadding: false,
    flexShrink: 0,
  },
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
  // قائمة الويب: صفوف أشخاص في تدفق المستند فالصفحة نفسها بتسكرول
  webList: {
    paddingBottom: 96,
  },
  /** صف شخص هادي: صورة صغيرة يمين واسم و@ جنبها — بلا كارت ولا إطار.
      زر متابعة مش هنا: حالة المتابعة مش موجودة في بيانات الاكتشاف،
      وزر بحالة مجهولة ممكن يلغي متابعة موجودة بالغلط. */
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 13,
    paddingVertical: 11,
  },
  rowName: {
    color: colors.text,
    fontSize: fonts.sizes.md + 1,
    fontWeight: fonts.weights.bold,
  },
  rowHandle: { color: colors.muted, fontSize: fonts.sizes.sm + 1, marginTop: 3 },
  // سطر المشتركين: صور متراكبة + نص هادي والأسماء بنفسجي (المعاينة)
  mutualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 7,
  },
  mutualStack: { flexDirection: 'row', flexShrink: 0 },
  mutualText: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    lineHeight: 18,
    flexShrink: 1,
  },
  mutualName: { color: colors.primaryBright, fontWeight: '600' },
});
