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
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { RetryState, Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { TabSwipe } from '../../components/TabSwipe';
import { IntentionalPressable } from '../../components/IntentionalPressable';
import { Skeleton } from '../../components/Skeleton';
import { ProfilePeek } from '../../components/ProfilePeek';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { INTEREST_KEYS } from '../../lib/account/interests';
import type { FollowUser, PublicProfile } from '../../lib/types';
import { useAuth } from '../../contexts/AuthContext';
import { avatarSignedUrl } from '../../services/profile';
import {
  fetchDiscover,
  fetchMutuals,
  fetchPublicProfile,
  normalizePublicCodeInput,
} from '../../services/social';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  isEmptyTabCacheData,
  readTabCache,
  writeTabCache,
} from '../../lib/tabs/tabCache';
import { deferFocusWork } from '../../lib/tabs/deferFocusWork';
import { reportTabBarScroll } from '../../lib/tabs/tabBarScroll';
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
  const { session, profile } = useAuth();
  const myId = profile?.id;
  const [items, setItems] = useState<PublicProfile[]>([]);
  const [mutualById, setMutualById] = useState<Record<string, MutualInfo>>({});
  /** أشخاص اتطلب مشتركوهم خلاص — مفيش إعادة جلب لنفس الشخص في الجلسة */
  const mutualRequestedRef = useRef<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  /** آخر تحميل فشل فعلًا — خطأ صريح + إعادة محاولة (نمط home/profile)
   *  بدل «لا نتائج» كاذبة؛ المعروض/الكاش بيفضلوا زي ما هما تحته */
  const [loadError, setLoadError] = useState(false);
  /** وصف الطلب اللي فشل عشان إعادة المحاولة تعيد نفسه بالضبط
   *  (صفحة/بحث/اهتمام، أو بحث بالمعرف الدقيق) مش عرض تاني */
  const failedRef = useRef<{
    p: number;
    s: string;
    replace: boolean;
    interest: string | null;
    exact?: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [ended, setEnded] = useState(false);
  const [interest, setInterest] = useState<string | null>(null);
  const interestRef = useRef<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** كاش أولي (العرض الافتراضي بس: أول صفحة من غير بحث/اهتمام) +
   *  خنق 60 ثانية — نفس نمط home. المفتاح بمعرّف الحساب: بيانات
   *  حساب ما تظهرش لحساب تاني على نفس الموبايل. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  /** تسلسل طلبات البحث/التحميل: آخر طلب بس بيطبّق نتيجته، رد قديم
   *  وصل متأخر ما يغطيش نتيجة أحدث منه */
  const loadSeqRef = useRef(0);
  const networkLoadedRef = useRef(false);
  const CACHE_KEY = myId ? `tabcache:discover:${myId}` : null;

  // استرجاع الكاش: البطاقات المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!CACHE_KEY) return;
    let live = true;
    readTabCache<PublicProfile[]>(CACHE_KEY).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setItems(c.data);
      setEnded(c.data.length < 20);
      setPage(0);
      // كاش فاضي (مسموم من تحميل قبل الدخول مثلًا) ميختمش طزاجة —
      // التحميل الجاي لازم يحصل فعلًا مش يتخنق 60 ثانية
      if (!isEmptyTabCacheData(c.data)) lastLoadRef.current = c.savedAt;
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [CACHE_KEY]);

  const load = useCallback(async (p: number, s: string, replace: boolean, force = false) => {
    // بوابة الجلسة/البروفايل: قبل الدخول مفيش تحميل أصلًا — طلب بلا
    // جلسة بيرجع فراغًا، وتسجيله (طزاجة/networkLoaded) كان بيخنق أول
    // تحميل حقيقي بعد الدخول وبيعرض بحثًا فاضيًا. الانتظار هنا، وأول
    // تحميل بيضرب لوحده لما البروفايل يوصل (هوية load بتتغير).
    if (!session || !profile) return;
    const isDefault = p === 0 && s === '' && interestRef.current === null && replace;
    if (isDefault) {
      if (loadingRef.current) return;
      if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
      loadingRef.current = true;
    }
    const seq = ++loadSeqRef.current;
    const reqInterest = interestRef.current;
    try {
    setLoading(true);
    // بدء محاولة جديدة يمسح خطأ قديم — المعروض ثابت أثناءها
    setLoadError(false);
    const rows = await fetchDiscover(p, s, reqInterest);
    if (seq !== loadSeqRef.current) return;
    // الوصول هنا = نجاح مؤكد (الفشل بيرمي وبيقع في catch تحت) —
    // حتى لو النتيجة فاضية فعلًا بتتطبق وبتتختم
    setEnded(rows.length < 20);
    setItems((prev) => {
      if (replace) return rows;
      // المطابقة الدقيقة المقدّمة في أول صفحة ممكن تتكرر في صفحة
      // تالية بترتيب الخادم — الدمج بلا تكرار عشان المفاتيح ما تصطدمش
      const have = new Set(prev.map((x) => x.id));
      return [...prev, ...rows.filter((x) => !have.has(x.id))];
    });
    setPage(p);
    if (isDefault) {
      lastLoadRef.current = Date.now();
      networkLoadedRef.current = true;
      if (CACHE_KEY) await writeTabCache(CACHE_KEY, rows, { allowEmpty: true });
    }
    } catch {
      // فشل التحميل — المعروض والمحفوظ زي ما هما، بلا أي ختم ولا
      // كتابة فراغ؛ والخطأ بيبان صريح مع إعادة محاولة (رد قديم
      // متأخر ما يعلّمش خطأ على طلب أحدث نجح/لسه شغال)
      if (seq === loadSeqRef.current) {
        failedRef.current = { p, s, replace, interest: reqInterest };
        setLoadError(true);
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
      if (isDefault) loadingRef.current = false;
    }
  }, [CACHE_KEY, session, profile]);

  useEffect(() => {
    // تحميل أول صفحة عند فتح الشاشة — وبيعيد نفسه لما الجلسة/
    // البروفايل يوصلوا (load بتتغير هويتها)، فمفيش فراغ قبل الدخول
    return deferFocusWork(() => load(0, '', true), 0);
  }, [load]);

  // رجوع للتبويب: إعادة محاولة لو لسه مفيش نجاح مؤكد (أو الطزاجة
  // خلصت) — بس في العرض الافتراضي، بحث/اهتمام شغال ميتلمسش
  useFocusEffect(
    useCallback(
      () =>
        deferFocusWork(() => {
          if (search === '' && interestRef.current === null) load(0, '', true);
        }),
      [load, search],
    ),
  );

  /** بحث بالمعرف الدقيق (UUID أو الكود العام A-1…): يعمل حتى لمن
   *  أوقف الظهور في الاكتشاف. فشله خطأ صريح + إعادة محاولة زي
   *  باقي التحميل — مش «لا نتائج» والمعروض يفضل زي ما هو. */
  const lookupExact = useCallback(
    async (term: string) => {
      if (!session || !profile) return;
      const seq = ++loadSeqRef.current;
      try {
        setLoading(true);
        setLoadError(false);
        const one = await fetchPublicProfile(term);
        if (seq !== loadSeqRef.current) return;
        setItems(one ? [one] : []);
        setEnded(true);
      } catch {
        if (seq === loadSeqRef.current) {
          failedRef.current = {
            p: 0,
            s: term,
            replace: true,
            interest: interestRef.current,
            exact: term,
          };
          setLoadError(true);
        }
      } finally {
        if (seq === loadSeqRef.current) setLoading(false);
      }
    },
    [session, profile],
  );

  /** مسار بحث موحّد: الكود الدقيق (A-1…) أو UUID يروح lookupExact
   *  دايمًا، وأي نص تاني بحث بالاسم. الكتابة والتحديث واختيار
   *  الاهتمام وإعادة المحاولة كلهم بيعدّوا من هنا، فمفيش مسار
   *  يبحث بالكود كنص في الاسم ويفرّغ النتيجة. */
  const runSearch = useCallback(
    (term: string, force = false) => {
      const t = term.trim();
      if (UUID_RE.test(t)) return lookupExact(t);
      // الكود بصيغه كلها (A-1 / a-1 / a1) بحث دقيق بالكود —
      // «a1» مش يوزر محتمل (اليوزر ٣ حروف على الأقل)
      const code = normalizePublicCodeInput(t);
      if (code) return lookupExact(code);
      // مسح البحث لازم يرجّع العرض الافتراضي فورًا: من غير force
      // خنق كاش الـ60 ثانية كان بيمنع إعادة التحميل ونتائج البحث
      // تفضل معروضة بعد المسح
      return load(0, t, true, force || t === '');
    },
    [load, lookupExact],
  );

  const pickInterest = (k: string | null) => {
    setInterest(k);
    interestRef.current = k;
    runSearch(search);
  };

  /** إعادة المحاولة من حالة الخطأ: نفس الطلب اللي فشل بالضبط،
   *  وبتتجاوز خنق الكاش. لو العرض اتغير بعد الفشل (اهتمام تاني)
   *  بنعيد تحميل العرض الحالي بدل طلب مبقاش معروض. */
  const retryLoad = useCallback(() => {
    const f = failedRef.current;
    if (!f || f.interest !== interestRef.current) {
      void runSearch(search, true);
    } else if (f.exact) {
      void lookupExact(f.exact);
    } else {
      void load(f.p, f.s, f.replace, true);
    }
  }, [load, lookupExact, runSearch, search]);

  const onSearch = (v: string) => {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // مسح النص كله (يدويًا أو بزر المسح) فوري بلا انتظار الـ debounce
    if (v.trim() === '') {
      if (session && profile) void runSearch('');
      return;
    }
    searchTimer.current = setTimeout(() => {
      // قبل الدخول مفيش بحث ولا تسجيل فراغ
      if (!session || !profile) return;
      void runSearch(v);
    }, 400);
  };

  /** زر بحث الكيبورد: تنفيذ فوري بلا انتظار الـ debounce */
  const submitSearch = () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!session || !profile) return;
    void runSearch(search);
  };

  /** الأصدقاء المشتركون: طلب واحد مجمّع على الخادم لكل الأشخاص
   *  الجداد في الصفحة، بدل طلب لكل شخص. النتيجة بتتدمج مرة واحدة
   *  فالصفوف ما تقفزش، وفشل الجلب بيعدي بصمت والقائمة شغالة. */
  useEffect(() => {
    if (!myId || items.length === 0) return;
    const missing = items.filter(
      (it) => it.id !== myId && !mutualRequestedRef.current.has(it.id),
    );
    if (missing.length === 0) return;
    missing.forEach((it) => mutualRequestedRef.current.add(it.id));
    (async () => {
      const map = await fetchMutuals(missing.map((it) => it.id));
      if (Object.keys(map).length > 0) {
        setMutualById((prev) => ({ ...prev, ...map }));
      }
    })();
  }, [items, myId]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(runSearch(search, true), REFRESH_TIMEOUT_MS, 'refresh');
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
      // أثناء خطأ مفيش تحميل لا نهائي — إعادة المحاولة هي الطريق
      if (loading || ended || loadError) return;
      load(page + 1, search, false);
    }, [loading, ended, loadError, page, search, load]),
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
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          returnKeyType="search"
          onSubmitEditing={submitSearch}
          style={styles.searchInput}
        />
        {search ? (
          <TouchableOpacity
            onPress={() => onSearch('')}
            style={styles.searchClear}
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yClearSearch')}>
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
          {/* فشل التحميل: خطأ + إعادة محاولة فوق المعروض/الكاش —
              وبلا معروض بيحل محل «لا نتائج» الكاذبة */}
          {loadError && !loading ? (
            <RetryState
              icon="cloud-offline-outline"
              text={t('common.loadFailed')}
              onRetry={retryLoad}
            />
          ) : null}
          {items.map((item) => (
            <DiscoverCard key={item.id} item={item} mutual={mutualById[item.id]} />
          ))}
          {loading && items.length === 0 ? <DiscoverSkeletons /> : null}
          {loading && items.length > 0 ? (
            <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
          ) : null}
          {ended && items.length > 0 && !loadError ? (
            <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
          ) : null}
          {items.length === 0 && !loading && !loadError ? (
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
          if (!loading && !ended && !loadError) load(page + 1, search, false);
        }}
        onEndReachedThreshold={0.4}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        ListHeaderComponent={
          // فشل التحميل: خطأ + إعادة محاولة فوق المعروض/الكاش —
          // وبلا معروض بيحل محل «لا نتائج» الكاذبة
          loadError && !loading ? (
            <RetryState
              icon="cloud-offline-outline"
              text={t('common.loadFailed')}
              onRetry={retryLoad}
            />
          ) : undefined
        }
        ListEmptyComponent={() =>
          loading ? (
            // هياكل صفوف أشخاص بدل صفحة فاضية أثناء التحميل الأول
            <DiscoverSkeletons />
          ) : loadError ? null : (
            <Text style={styles.empty}>{t('discover.noResults')}</Text>
          )
        }
        ListFooterComponent={() =>
          loading && items.length > 0 ? (
            <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
          ) : ended && items.length > 0 && !loadError ? (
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
  const { t } = useTranslation();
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
      accessibilityLabel={t('misc.a11yOpenProfile', { name: user.shown_name })}
      onPress={() =>
        router.push({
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

  const [peek, setPeek] = useState(false);
  const peekAtRef = useRef(0);
  const handle = item.username ?? item.anonymous_alias ?? null;
  const showMutual = !!mutual && mutual.total > 0;
  const formatCount = (n: number) =>
    i18n.language?.startsWith('ar')
      ? String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])
      : String(n);
  return (
    // ضغطة مقصودة: لمسة طبيعية ثابتة بس تدخل البروفايل — اللمسة
    // الخفيفة العابرة أو الحركة أثناء اللمس لا تنفّذ شيئًا
    <>
    <IntentionalPressable
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.2 : 1 }]}
      onLongPress={() => {
        peekAtRef.current = Date.now();
        setPeek(true);
      }}
      delayLongPress={380}
      onPress={() => {
        // رفع الإصبع بعد المعاينة ما يفتحش البروفايل بالغلط
        if (Date.now() - peekAtRef.current < 600) return;
        router.push({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } });
      }}>
      <Avatar uri={avatar} name={item.shown_name} size={56} />
      <View style={{ flex: 1, minWidth: 0, paddingTop: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text style={[styles.rowName, { flexShrink: 1 }]} numberOfLines={1}>
            {item.shown_name}
          </Text>
          {(item as { is_private?: boolean }).is_private ? (
            <Ionicons name="lock-closed-outline" size={13} color={colors.muted} />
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
    <ProfilePeek
      userId={peek ? (item.public_code ?? item.id) : null}
      onClose={() => setPeek(false)}
    />
    </>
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
  // زر مسح البحث: هدف لمس 44×44 صريح (الأيقونة 18 بس) — hitSlop
  // لوحده كان ممكن يتقص عند حدود الشريط أو يتداخل مع حقل البحث.
  // الهوامش السالبة بتعوّض الحجم عشان الشريط ما يكبرش بصريًا.
  searchClear: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -10,
    marginEnd: -13,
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
