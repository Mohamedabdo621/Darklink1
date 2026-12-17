import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { deferFocusWork } from '../../lib/deferFocusWork';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { Logo, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { IntentionalPressable } from '../../components/IntentionalPressable';
import { StoryRing } from '../../components/StoryRing';
import HomeFeedList from '../../components/HomeFeedList';
import CreateSheet from '../../components/CreateSheet';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline } from '../../services/timeline';
import { fetchFeedPage, startFeedSession } from '../../services/feed';
import { hasJustPublishedPost } from '../../lib/justPublished';
import { useAuth } from '../../contexts/AuthContext';
import { shownNameOf, type Post, type PublicProfile, type Story } from '../../lib/types';
import { fetchMyViewedStoryIds, fetchStories } from '../../services/stories';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/notifications';
import { askNotificationPermissionOnce } from '../../services/push';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { reportTabBarScroll } from '../../lib/tabBarScroll';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
interface StoryGroup {
  userId: string;
  user: PublicProfile | null;
  avatar: string | null;
  count: number;
  mine: boolean;
  /** معرّفات ستوريهات المجموعة — عشان تحديث حالة المشاهدة من غير إعادة جلب كاملة */
  storyIds: string[];
  /** فيه ستوري لسه مشفتهاش؟ — لافندر متوهج؛ false = كله اتشاف → رصاصي.
   *  ستوريّي أنا: true طول ما عندي ستوري (اللافندر بيظهر لما أنزّل ستوري). */
  hasUnseen: boolean;
  /** اسم الكاتب المجمّد من صف الستوري (لو الهجرة أضافته) — بيتفضّل
   *  على الحلّ الحي من الملف عند العرض */
  shownName?: string | null;
}

export default function Home() {
  const { colors } = useTheme();
  const isDesktopWeb = useIsDesktopWeb();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  /** أول تحميل اكتمل؟ — قبلها مفيش أي رقم/حالة بتتعرض: هياكل بس. بعد أول تحميل البيانات القديمة بتفضل
   *  ظاهرة لحد ما الجديد ييجي (مفيش وميض هياكل مع كل رجوع للصفحة). */
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** كاش أولي + خنق إعادة الجلب: آخر تحميل ناجح من الشبكة (أو من الكاش
   *  المحفوظ) — الجلب من الشبكة مبيتكررش قبل 60 ثانية إلا بتحديث
   *  مقصود (سحب/مطالبة/إعادة محاولة). loadingRef بيمنع تحميلين
   *  متزامنين لما تأثير التركيب والتركيز يضربوا مع بعض عند الفتح. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);

  type HomeCache = {
    avatar: string | null;
    unreadNotifs: number;
    storyGroups: StoryGroup[];
  };
  const cacheKey = profile ? `tabcache:home:${profile.id}` : null;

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
      setStoryGroups(c.data.storyGroups);
      lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  // إذن الإشعارات مرة واحدة: عند أول فتح للرئيسية بعد الدخول —
  // نافذة النظام بس، من غير أي شاشة إضافية (شاشة الأذونات المخصصة
  // مرفوضة). العلامة في AsyncStorage بتمنع إعادة السؤال للأبد.
  useEffect(() => {
    if (!profile?.id) return;
    void askNotificationPermissionOnce(profile.id);
  }, [profile?.id]);

  const load = useCallback(async (force = false) => {
    if (!profile) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    // طلبات مستقلة مع بعض: البيانات توصل في وقت أبطأ طلب، مش مجموعهم
    const [avatarUrl, unread, stories, viewed] = await Promise.all([
      avatarSignedUrl(profile.avatar_url),
      fetchUnreadNotifications(profile.id),
      fetchStories(),
      fetchMyViewedStoryIds(profile.id),
    ]);
    setAvatar(avatarUrl);
    setUnreadNotifs(unread);
    // الستوري: تجميع حسب المستخدم + حالة المشاهدة (لافندر / رصاصي)
    const byUser = new Map<string, Story[]>();
    for (const s of stories) {
      const arr = byUser.get(s.user_id) ?? [];
      arr.push(s);
      byUser.set(s.user_id, arr);
    }
    // حلّ هوية/صورة كل مجموعة بالتوازي بدل مجموعة ورا مجموعة
    const groups: StoryGroup[] = await Promise.all(
      [...byUser.entries()].map(async ([uid, arr]) => {
      // لقطة الكاتب المجمّدة من صف الستوري نفسه (shown_name /
      // author_avatar_url) بتتفضّل على الحلّ الحي من الملف — وإلا
      // السلوك القديم (fetchPublicProfile) زي ما هو.
      const snap = arr[0];
      const snapName = snap?.shown_name ?? null;
      const snapAvatar = snap?.author_avatar_url ?? null;
      const own = isMyIdentityId(uid);
      const pub = own || snapName ? null : await fetchPublicProfile(uid);
      return {
        userId: uid,
        user: pub,
        avatar: await avatarSignedUrl(
          own ? profile.avatar_url : (snapAvatar ?? pub?.avatar_url ?? null),
        ),
        count: arr.length,
        mine: own,
        storyIds: arr.map((s) => s.id),
        // ستوريّي: لافندر طول ما عندي ستوري؛ غيري: لافندر لو فيه واحدة مشفتهاش
        hasUnseen: own ? arr.length > 0 : arr.some((s) => !viewed.has(s.id)),
        shownName: snapName ?? pub?.shown_name ?? null,
      };
      }),
    );
    groups.sort((a, b) => Number(b.mine) - Number(a.mine));
    setStoryGroups(groups);
    setFirstLoaded(true);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) {
      await writeTabCache(cacheKey, {
        avatar: avatarUrl,
        unreadNotifs: unread,
        storyGroups: groups,
      } satisfies HomeCache);
    }
    } finally {
      loadingRef.current = false;
    }
  }, [profile, cacheKey, isMyIdentityId]);

  // جلب مسبق: الشاشة دي بتتركّب على البارد والفيديو الافتتاحي لسه
  // شغال (~2.2 ثانية) — فالجلب بيبدأ ورا الفيديو والبيانات بتكون
  // جاهزة (أو شبه جاهزة) لما يخلص. حارس التحميل المتزامن بيمنع
  // ازدواج مع useFocusEffect اللي بيضرب هو كمان عند التركيب.
  useEffect(() => {
    void load();
  }, [load]);

  // تحديث حالة مشاهدة الستوري بس (من غير إعادة جلب كاملة): بعد ما
  // أرجع من عارض الستوري البرواز لازم يقلب رصاصي فورًا، حتى لو load()
  // متخنّق بكاش الـ 60 ثانية.
  const refreshStorySeen = useCallback(async () => {
    if (!profile) return;
    const viewed = await fetchMyViewedStoryIds(profile.id);
    setStoryGroups((prev) =>
      prev.map((g) =>
        g.mine
          ? g
          : {
              ...g,
              hasUnseen: (g.storyIds ?? []).some((id) => !viewed.has(id)),
            },
      ),
    );
  }, [profile]);

  useFocusEffect(
    useCallback(
      () =>
        deferFocusWork(() => {
          load();
          void refreshStorySeen();
        }),
      [load, refreshStorySeen],
    ),
  );

  // فيد المجتمع على الرئيسية: هيدر خفيف ← ستوري ← منشورات فورًا
  // (ترتيب معتمد 2026-12-15) بتحميل لا نهائي على سكرول الصفحة.
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const feedLoadingRef = useRef(false);
  // جلسة Feed الثابتة (خوارزمية 8/8/4 + Seen + cooldown): بتتبدأ عند
  // الفتح/السحب للتحديث بس، والصفحات بتتكمل بـ Cursor بالموضع.
  // لو الـ RPCs لسه مش حية (الـ migration ما اتطبقتش) بنرجع للتايم
  // لاين القديم تلقائيًا — الرئيسية شغالة قبل التطبيق وبعده.
  const feedSessionRef = useRef<{ sessionId: string; cursor: number | null } | null>(null);
  const loadFeed = useCallback(async (reset = false) => {
    if (feedLoadingRef.current) return;
    feedLoadingRef.current = true;
    setFeedBusy(true);
    try {
      if (reset || !feedSessionRef.current) {
        const session = await startFeedSession();
        if (session) {
          const page = await fetchFeedPage(session.sessionId, 0);
          if (page) {
            feedSessionRef.current = {
              sessionId: session.sessionId,
              cursor: page.nextCursor,
            };
            setFeedPosts(page.posts);
            setFeedDone(page.nextCursor === null);
            setFeedLoaded(true);
            return;
          }
        }
        // مفيش جلسة (RPC مش حية/فشلت): تايم لاين قديم من الأول
        feedSessionRef.current = null;
        const rows = await fetchTimeline(undefined, 'all', null);
        setFeedPosts(rows);
        setFeedDone(rows.length < 20);
        setFeedLoaded(true);
        return;
      }
      const current = feedSessionRef.current;
      if (current.cursor === null) {
        setFeedDone(true);
        return;
      }
      const page = await fetchFeedPage(current.sessionId, current.cursor);
      if (!page) {
        // الجلسة انتهت/فشلت في النص: منكمّلش بترتيب مخلوط — الصفحة
        // الجاية (سحب/فتح) تبدأ جلسة جديدة، واللي ظاهر يفضل زي ما هو
        feedSessionRef.current = null;
        setFeedDone(true);
        return;
      }
      feedSessionRef.current = {
        sessionId: current.sessionId,
        cursor: page.nextCursor,
      };
      setFeedDone(page.nextCursor === null);
      setFeedPosts((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...page.posts.filter((x) => !seen.has(x.id))];
      });
    } finally {
      setFeedBusy(false);
      feedLoadingRef.current = false;
    }
  }, []);
  // صفحة تايم لاين قديمة (وضع التراجع بس): مؤشرها آخر created_at
  const loadMoreTimeline = useCallback(async () => {
    if (feedLoadingRef.current || feedSessionRef.current) return;
    feedLoadingRef.current = true;
    setFeedBusy(true);
    try {
      const last = feedPostsRef.current[feedPostsRef.current.length - 1];
      if (!last) return;
      const rows = await fetchTimeline(last.created_at, 'all', null);
      if (rows.length < 20) setFeedDone(true);
      setFeedPosts((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...rows.filter((x) => !seen.has(x.id))];
      });
    } finally {
      setFeedBusy(false);
      feedLoadingRef.current = false;
    }
  }, []);
  const feedPostsRef = useRef<Post[]>([]);
  useEffect(() => {
    feedPostsRef.current = feedPosts;
  }, [feedPosts]);
  const loadMoreFeed = useCallback(() => {
    if (feedDone || feedBusy || !feedLoaded) return;
    if (feedSessionRef.current) void loadFeed(false);
    else void loadMoreTimeline();
  }, [feedDone, feedBusy, feedLoaded, loadFeed, loadMoreTimeline]);
  // معالجات ثابتة لبطاقات البوستات — عشان React.memo في PostCard
  // يشتغل فعلًا ومفيش بطاقة تترسم من غير سبب
  const onPostChanged = useCallback((updated: Post) => {
    setFeedPosts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
  }, []);
  const onPostDeleted = useCallback((deletedId: string) => {
    setFeedPosts((prev) => prev.filter((x) => x.id !== deletedId));
  }, []);
  const onOpenComments = useCallback((post: Post) => {
    router.push({ pathname: '/post/[id]', params: { id: post.id } });
  }, []);
  // الرئيسية هي التايم لاين (معتمد 2026-12-15): الفيد بيتحمّل ويتعرض
  // على الموبايل والويب زي بعض — نفس الجلب الحالي، عرض بس.
  useEffect(() => {
    void loadFeed(true);
  }, [loadFeed]);
  // رجوع للرئيسية بعد نشر بوست: جلسة Feed جديدة فورًا عشان البوست
  // اللي لسه منشور يتصدّر (startFeedSession بيستهلك justPublished).
  // من غير نشر معلّق مفيش إعادة تحميل — الرجوع العادي زي ما هو.
  useFocusEffect(
    useCallback(() => {
      if (hasJustPublishedPost()) void loadFeed(true);
    }, [loadFeed]),
  );
  useWebWindowScrollEndReached(
    useCallback(() => {
      loadMoreFeed();
    }, [loadMoreFeed]),
    Platform.OS === 'web',
  );

  // سحب للتحديث: بيجدد الستوري/الإشعارات والفيد مع بعض، بمهلة
  // قصوى عشان مؤشر التحديث ميفضلش معلق لو طلب شبكة وقف.
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setFeedDone(false);
    try {
      await withTimeout(
        Promise.all([load(true), loadFeed(true)]),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — المؤشر يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  }, [load, loadFeed]);

  // Nova: بتختفي مع التمرير لتحت وترجع مع الطلوع (عرض بس).
  // الشيت/الحوار: خيارات البوست شيت داخلي في PostCard ومفيش إشارة
  // بتوصل هنا، فإخفاؤها معاه محتاج منطق جديد بره النطاق — متعملش.
  const [novaHidden, setNovaHidden] = useState(false);
  const [novaAnim] = useState(() => new Animated.Value(1));
  const [novaFloatAnim] = useState(() => new Animated.Value(0));
  const [homeFocused, setHomeFocused] = useState(false);
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const lastScrollYRef = useRef(0);
  const handleScrollY = useCallback((y: number) => {
    // شريط التبويبات بيختفي/يرجع مع نفس اتجاه Nova
    reportTabBarScroll(y);
    const last = lastScrollYRef.current;
    if (y > last + 6 && y > 60) {
      setNovaHidden(true);
      lastScrollYRef.current = y;
    } else if (y < last - 6 || y <= 60) {
      setNovaHidden(false);
      lastScrollYRef.current = y;
    }
  }, []);
  useEffect(() => {
    Animated.timing(novaAnim, {
      toValue: novaHidden ? 0 : 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [novaHidden, novaAnim]);

  useFocusEffect(
    useCallback(() => {
      setHomeFocused(true);
      return () => setHomeFocused(false);
    }, []),
  );

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(enabled);
      })
      .catch(() => {
        // لو تعذّرت القراءة، تفضل الحركة الهادية شغالة كالمعتاد.
        if (mounted) setReduceMotion(false);
      });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  // طفو هادي: 5px لفوق ورجوع في دورة 2.8 ثانية. بيقف وهي مخفية
  // أو الشاشة مش في التركيز أو تقليل الحركة مفعّل، ويرجع لموضعه بسلاسة.
  useEffect(() => {
    if (novaHidden || !homeFocused || reduceMotion !== false) {
      const settle = Animated.timing(novaFloatAnim, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      });
      settle.start();
      return () => settle.stop();
    }

    const float = Animated.loop(
      Animated.sequence([
        Animated.timing(novaFloatAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(novaFloatAnim, {
          toValue: 0,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    float.start();
    return () => float.stop();
  }, [homeFocused, novaFloatAnim, novaHidden, reduceMotion]);

  // الويب: الصفحة نفسها بتسكرول، فبنرصد سكرول النافذة
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onScroll = () =>
      handleScrollY(
        window.scrollY ||
          document.documentElement.scrollTop ||
          document.body.scrollTop ||
          0,
      );
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [handleScrollY]);

  if (!profile) return <Screen>{null}</Screen>;

  const name = shownNameOf(profile);
  // مجموعتي أنا (لو عندي ستوريهات) — بتظهر أول واحد في الصف
  const myGroup = storyGroups.find((g) => g.mine);

  // الهيدر + الستوري: بيوصلوا لقائمة الرئيسية الافتراضية كرأس لها
  // (HomeFeedList) بنفس الشكل والترتيب المعتمدين من غير أي تغيير بصري
  const homeHeader = (
    <>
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
          {/* الهيدر بينعكس مع اللغة (Alex 2026-12-16): + في البداية
              والجرس في النهاية وDARKLINK في النص بالظبط — عربي:
              + يمين وجرس شمال، إنجليزي: العكس. اللوجو متمركز
              مطلقاً مهما اختلف عرض الجنبين. أيقونة المجتمع اتشالت
              من الهيدر بطلب Alex (الشاشة نفسها باقية) */}
          <TouchableOpacity
            onPress={() => setCreateOpen(true)}
            style={styles.bell}
            hitSlop={2}
            accessibilityLabel={t('misc.a11yCompose')}>
            <Ionicons name="add-outline" size={28} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.headerLogo} pointerEvents="none">
            <Logo size={24} />
          </View>
          <View style={styles.headerIcons}>
            <TouchableOpacity
              onPress={() => router.push('/notifications')}
              style={styles.bell}
              hitSlop={2}>
              <Ionicons name="notifications-outline" size={24} color={colors.text} />
              {/* الشارة بتظهر بس بعد ما عدد غير المقروء يتحمل فعلًا:
                  قبلها 0 مش معناها "مفيش إشعارات" — معناها "لسه متحملش".
                  والعدد بيتصفّر بجد لما تفتح صفحة الإشعارات (هي اللي بتعلّم
                  الكل كمقروء)، فمقارنة لقطتين قبل/بعد فتحها مش اختلاف ثيم. */}
              {firstLoaded && unreadNotifs > 0 ? (
                <View style={styles.bellBadge}>
                  <Text style={{ color: colors.white, fontSize: 9, fontWeight: '700' }}>
                    {unreadNotifs}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
          </View>
        </View>

        {/* شريط الستوري */}
        {!firstLoaded ? (
          <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md, paddingHorizontal: spacing.md }}>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} width={68} height={68} borderRadius={34} />
            ))}
          </View>
        ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: spacing.md }}
          contentContainerStyle={{ gap: spacing.md, paddingVertical: 2, paddingHorizontal: spacing.md }}>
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
              {myGroup ? (
                <StoryRing uri={avatar} name={name} size={72} seen={false} />
              ) : (
                <Avatar uri={avatar} name={name} size={72} />
              )}
              <TouchableOpacity
                style={styles.storyPlus}
                onPress={() => router.push('/story-new')}>
                <Text style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '700' }}>
                  +
                </Text>
              </TouchableOpacity>
            </View>
            <IntentionalPressable
              hitSlop={6}
              onPress={() => router.navigate('/(tabs)/profile')}>
              <Text style={styles.storyLabel}>{t('home.yourStory')}</Text>
            </IntentionalPressable>
          </TouchableOpacity>
          {storyGroups
            .filter((g) => !g.mine)
            .map((g) => (
              <View key={g.userId} style={styles.storyItem}>
                {/* الحلقة تفتح الستوري، والاسم يدخل البروفايل */}
                <TouchableOpacity
                  onPress={() =>
                    router.push({
                      pathname: '/story-viewer',
                      params: { userId: g.userId },
                    })
                  }
                  onLongPress={() =>
                    router.push({ pathname: '/user/[id]', params: { id: g.userId } })
                  }>
                  <StoryRing
                    uri={g.avatar}
                    name={g.shownName ?? g.user?.shown_name}
                    size={72}
                    seen={g.hasUnseen === false}
                  />
                </TouchableOpacity>
                <IntentionalPressable
                  hitSlop={6}
                  onPress={() =>
                    router.push({ pathname: '/user/[id]', params: { id: g.userId } })
                  }>
                  <Text style={styles.storyLabel} numberOfLines={1}>
                    {g.shownName ?? g.user?.shown_name ?? '—'}
                  </Text>
                </IntentionalPressable>
              </View>
            ))}
        </ScrollView>
        )}
    </>
  );

  return (
    <TabSwipe current="home">
      {/* edgeToEdge: ميديا المنشورات من الحافة للحافة؛ الهيدر والستوري بهوامشهما */}
      <Screen edgeToEdge>
      <HomeFeedList
        header={homeHeader}
        posts={feedPosts}
        feedLoaded={feedLoaded}
        feedBusy={feedBusy}
        currentUserId={activeIdentityId}
        isAdmin={profile.is_admin}
        onChanged={onPostChanged}
        onDeleted={onPostDeleted}
        onOpenComments={onOpenComments}
        onEndReached={loadMoreFeed}
        onScrollY={handleScrollY}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      />
      {/* Nova عايمة في الرئيسية فقط — أصغر وأنزل قرب التابات،
          وبتختفي مع التمرير لتحت وترجع مع الطلوع */}
      <Animated.View
        pointerEvents={novaHidden ? 'none' : 'auto'}
        style={[
          styles.novaWrap,
          {
            // فوق شريط التبويبات: 56 ارتفاع الشريط + هامشه السفلي +
            // مسافة الأمان، مرفوعة 12 عن موضعها المنخفض السابق بطلب Alex
            bottom: 56 + spacing.sm + insets.bottom - 8,
            opacity: novaAnim,
            transform: [
              {
                translateY: novaAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [14, 0],
                }),
              },
            ],
          },
        ]}>
        <Animated.View
          style={{
            transform: [
              {
                translateY: novaFloatAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, -5],
                }),
              },
            ],
          }}>
          <TouchableOpacity
            onPress={() => router.push('/ai-chat')}
            accessibilityLabel="Nova">
            <LinearGradient
              colors={[colors.accent, colors.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.novaFab}>
              <Ionicons name="sparkles-outline" size={22} color={colors.onPrimary} />
            </LinearGradient>
          </TouchableOpacity>
        </Animated.View>
      </Animated.View>
    </Screen>
      <CreateSheet visible={createOpen} onClose={() => setCreateOpen(false)} />
    </TabSwipe>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    // بينعكس مع اتجاه الواجهة (+ بداية، جرس نهاية، لوجو في النص)
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    marginVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  headerIcons: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  headerLogo: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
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
    marginTop: 5,
    textAlign: 'center',
  },
  avatar: { width: 56, height: 56, borderRadius: 28 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  novaWrap: {
    position: 'absolute',
    // bottom بيتحسب في الـ JSX فوق الشريط مباشرة
    start: spacing.md,
    zIndex: 6,
  },
  novaFab: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 6,
  },
});
