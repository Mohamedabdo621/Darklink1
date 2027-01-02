import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { deferFocusWork } from '../../lib/tabs/deferFocusWork';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { Logo, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { IntentionalPressable } from '../../components/IntentionalPressable';
import { StoryRing } from '../../components/StoryRing';
import HomeFeedList, {
  type HomeFeedListHandle,
} from '../../components/HomeFeedList';
import { subscribeHomeTabScrollRefresh } from '../../lib/tabs/homeTabPress';
import CreateSheet from '../../components/CreateSheet';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline } from '../../services/timeline';
import {
  clearSeenState,
  fetchFeedPage,
  startFeedSession,
} from '../../services/feed';
import { useAuth } from '../../contexts/AuthContext';
import { shownNameOf, type Post, type PublicProfile, type Story } from '../../lib/types';
import { fetchMyViewedStoryIds, fetchStories } from '../../services/stories';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/notifications';
import {
  isUnreadNotificationsKnown,
  setUnreadNotificationsCount,
  useUnreadNotificationsCount,
} from '../../lib/badges/unreadNotifications';
import { askNotificationPermissionOnce } from '../../services/push';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  isEmptyTabCacheData,
  readTabCache,
  writeTabCache,
} from '../../lib/tabs/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { reportTabBarScroll } from '../../lib/tabs/tabBarScroll';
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
  /** أحدث انتهاء في المجموعة (ISO) — الكاش الأوفلاين مبيعرضش
   *  مجموعة منتهية مهما طال غياب النت. غايب في كاش قديم: بيتحسم
   *  بعمر الكاش نفسه (أكتر من 24 ساعة = منتهي). */
  expiresAt?: string | null;
}

/** ترتيب صف الستوري: قصتي أولًا، ثم اللي فيه جديد مشفتهوش،
 *  ثم اللي اتشاف كله — وجوّه كل مجموعة الترتيب الأصلي (الأحدث)
 *  ثابت، فالصف ما بيتنططش بين تحديث والتاني. */
function sortStoryGroups(groups: StoryGroup[]): StoryGroup[] {
  return [...groups].sort(
    (a, b) =>
      Number(b.mine) - Number(a.mine) ||
      Number(b.hasUnseen) - Number(a.hasUnseen),
  );
}

export default function Home() {
  const { colors } = useTheme();
  const isDesktopWeb = useIsDesktopWeb();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  // شارة الجرس من مخزن مشترك: شاشة الإشعارات بتنقّصها لحظيًا عند
  // التعليم كمقروء، فالرجوع للرئيسية ما يستناش إعادة جلب/كاش
  const unreadNotifs = useUnreadNotificationsCount();
  // تأرجح هادي للجرس لما يوصل إشعار جديد
  const [bellSwing] = useState(() => new Animated.Value(0));
  const prevUnreadRef = useRef(0);
  useEffect(() => {
    if (unreadNotifs > prevUnreadRef.current && prevUnreadRef.current !== 0) {
      bellSwing.setValue(0);
      Animated.sequence([
        Animated.timing(bellSwing, { toValue: 1, duration: 110, useNativeDriver: true }),
        Animated.timing(bellSwing, { toValue: -1, duration: 140, useNativeDriver: true }),
        Animated.timing(bellSwing, { toValue: 0, duration: 130, useNativeDriver: true }),
      ]).start();
    }
    prevUnreadRef.current = unreadNotifs;
  }, [unreadNotifs, bellSwing]);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  /** أول تحميل اكتمل؟ — قبلها مفيش أي رقم/حالة بتتعرض: هياكل بس. بعد أول تحميل البيانات القديمة بتفضل
   *  ظاهرة لحد ما الجديد ييجي (مفيش وميض هياكل مع كل رجوع للصفحة). */
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** تحميل الهيدر/الستوري فشل ولسه مفيش كاش/نجاح قبله — هياكل
   *  الستوري ما تفضلش للأبد؛ حالة الفيد أو زر صغير بيقولوا الحقيقة */
  const [headerLoadError, setHeaderLoadError] = useState(false);
  /** كاش أولي + خنق إعادة الجلب: آخر تحميل ناجح من الشبكة (أو من الكاش
   *  المحفوظ) — الجلب من الشبكة مبيتكررش قبل 60 ثانية إلا بتحديث
   *  مقصود (سحب/مطالبة/إعادة محاولة). loadingRef بيمنع تحميلين
   *  متزامنين لما تأثير التركيب والتركيز يضربوا مع بعض عند الفتح. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  /** مرايا المعروض — نتيجة فاضية/متدهورة متمسحش اللي ظاهر */
  const avatarRef = useRef<string | null>(null);
  useEffect(() => {
    avatarRef.current = avatar;
  }, [avatar]);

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
      // كاش قديم ما يغطيش عدد أحدث اتعرف في الجلسة دي (تعليم مقروء)
      if (!isUnreadNotificationsKnown()) {
        setUnreadNotificationsCount(c.data.unreadNotifs);
      }
      // ستوري منتهية ما تظهرش من الكاش أوفلاين: مجموعة انتهاؤها
      // عدى بتتشال، وكاش قديم بلا انتهاء وعمره أكتر من 24 ساعة
      // (عمر الستوري) مجموعاته منتهية حتمًا.
      const nowMs = Date.now();
      const cacheTooOldForStories = nowMs - c.savedAt > 24 * 60 * 60 * 1000;
      setStoryGroups(
        sortStoryGroups(
          (c.data.storyGroups ?? []).filter((g) => {
            if (g.expiresAt) return new Date(g.expiresAt).getTime() > nowMs;
            return !cacheTooOldForStories;
          }),
        ),
      );
      // كاش فاضي ميختمش طزاجة — التحميل الجاي لازم يحصل فعلًا
      if (!isEmptyTabCacheData(c.data)) lastLoadRef.current = c.savedAt;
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
    const profileId = profile?.id;
    if (!profileId) return;
    // مؤجل مهلة قصيرة بعد الفتح: نافذة إذن النظام ما تقعش فوق
    // أول فتح/سحبة وتعمل تهنيجة محسوسة
    const timer = setTimeout(() => {
      void askNotificationPermissionOnce(profileId);
    }, 2500);
    return () => clearTimeout(timer);
  }, [profile?.id]);

  const load = useCallback(async (force = false) => {
    if (!profile) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    // الجلبات المستقلة متوازية بدل متسلسلة: أول فتح ما يستناش
    // أربع رحلات شبكة ورا بعض قبل ما أي حاجة تظهر
    const [avatarUrl, unread, stories, viewed] = await Promise.all([
      avatarSignedUrl(profile.avatar_url),
      fetchUnreadNotifications(profile.id),
      fetchStories(),
      fetchMyViewedStoryIds(profile.id),
    ]);
    // رابط صورة فشل (null رغم وجود صورة) ميغطيش المعروضة
    const shownAvatar =
      avatarUrl ?? (profile.avatar_url ? avatarRef.current : null);
    setAvatar(shownAvatar);
    setUnreadNotificationsCount(unread);
    // الستوري: تجميع حسب المستخدم + حالة المشاهدة (لافندر / رصاصي)
    const byUser = new Map<string, Story[]>();
    for (const s of stories) {
      const arr = byUser.get(s.user_id) ?? [];
      arr.push(s);
      byUser.set(s.user_id, arr);
    }
    // حلّ كل مجموعة (ملف/صورة) متوازي برضه — الترتيب محفوظ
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
          expiresAt:
            arr.reduce<string | null>(
              (max, s) => (s.expires_at && (!max || s.expires_at > max) ? s.expires_at : max),
              null,
            ) ?? null,
        };
      }),
    );
    const sortedGroups = sortStoryGroups(groups);
    // الوصول هنا = نجاح مؤكد لكل الجلبات (أي فشل بيرمي وبيقع في
    // catch) — حتى ستوري فاضية فعلًا بتتطبق وبتتختم وبتتكتب
    setStoryGroups(sortedGroups);
    setFirstLoaded(true);
    setHeaderLoadError(false);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) {
      await writeTabCache(
        cacheKey,
        {
          avatar: shownAvatar,
          unreadNotifs: unread,
          storyGroups: sortedGroups,
        } satisfies HomeCache,
        { allowEmpty: true },
      );
    }
    } catch {
      // فشل التحميل — المعروض والمحفوظ زي ما هما، بلا أي ختم.
      // بلا نجاح/كاش قبله، العلامة بتوقف هياكل الستوري الأبدية.
      setHeaderLoadError(true);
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
    let viewed: Set<string>;
    try {
      viewed = await fetchMyViewedStoryIds(profile.id);
    } catch {
      return; // فشل — حالة المشاهدة المعروضة تفضل زي ما هي
    }
    // مجموعة فاضية = لا معلومة (فشل بيرجع فاضي زي «مشفتش حاجة») —
    // متقلبش براويز اتشافت خلاص لرصاصي/لافندر بالغلط
    if (viewed.size === 0) return;
    // اللي اتشاف بيتراجع ورا اللي لسه فيه جديد فورًا عند الرجوع
    setStoryGroups((prev) =>
      sortStoryGroups(
        prev.map((g) =>
          g.mine
            ? g
            : {
                ...g,
                hasUnseen: (g.storyIds ?? []).some((id) => !viewed.has(id)),
              },
        ),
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
  //
  // نظام 8/8/4: جلسة ثابتة من الخادم (start_feed_session) أول 20
  // فيها 8 جديدة/8 أقوى/4 استكشاف متداخلة، وصفحات تالية 20 من نفس
  // اللقطة بـ Cursor، وعند نفاد اللقطة جلسة جديدة بتكمّل تحت
  // (المرئي في كولداون 24 ساعة، وعند نفاد الجديد الخادم بيرجع
  // لأقدم مرئي) — بلا نهاية. الجلسة بتتبدأ عند الفتح/السحب
  // للتحديث بس: الرجوع من التعليقات أو تبديل التبويب مبيعملهاش
  // إعادة تحميل، فموضع التمرير والترتيب ثابتين. عند فشل الـ RPC
  // رجوع آمن للتايم لاين القديم (fetchTimeline) بنفس الصفحات.
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  /** آخر تحميل فيد فشل ومفيش بوستات معروضة — حالة خطأ صادقة
   *  مع إعادة محاولة بدل هياكل/فراغ كاذب (بوستات كاش بتفضل) */
  const [feedError, setFeedError] = useState(false);
  const feedLoadingRef = useRef(false);
  const feedPostsRef = useRef<Post[]>([]);
  useEffect(() => {
    feedPostsRef.current = feedPosts;
  }, [feedPosts]);
  /** جلسة اللقطة الحالية وموضع الصفحة الجاية فيها */
  const feedSessionRef = useRef<{
    sessionId: string;
    cursor: number | null;
  } | null>(null);
  /** وضع التراجع للتايم لاين القديم (فشل RPC عند البدء) */
  const feedTimelineModeRef = useRef(false);
  /** وقت بدء جلسة الفتح/التحديث — مرجع كشف «المنشور تواً» */
  const feedSnapshotAtRef = useRef(0);
  /** بوستي المنشور تواً: الوحيد من بوستاتي اللي بيظهر في الفيد */
  const justPublishedIdRef = useRef<string | null>(null);
  /** موضع تمرير الرئيسية الحالي — قرار استبدال/دمج عند وصول تحديث */
  const scrollYRef = useRef(0);
  /** الفيد المعروض دلوقتي جاي من كاش الفتح ولسه الشبكة ما وصلتش */
  const feedCacheShownRef = useRef(false);
  const feedNetworkLoadedRef = useRef(false);
  /** قائمة الفيد — دوسة أيقونة الرئيسية بتطلع بيها فوق بنعومة */
  const homeFeedListRef = useRef<HomeFeedListHandle>(null);
  /**
   * تحديث مقصود (دوسة رئيسية/سحب): أول صفحة جديدة تستبدل
   * القائمة كاملة حتى لو الرد وصل وانت لسه طالع فوق على
   * محتوى الكاش — من غيره الجديد بس كان هيتحط فوق والقديم
   * يفضل تحت بترتيب الجلسة اللي فاتت.
   */
  const forceFreshReplaceRef = useRef(false);
  /** تحديث اتطلب أثناء تحميل جارٍ: بيتنفّذ بعده بدل ما يضيع */
  const queuedFeedResetRef = useRef(false);
  const queuedFeedResetResolversRef = useRef<(() => void)[]>([]);
  const feedCacheKey = profile ? `tabcache:homefeed:${profile.id}` : null;

  // فتح من كاش متاح: أول صفحة فيد محفوظة بتظهر فورًا (بلا هياكل)
  // والجلسة الجديدة بتتجلّب في الخلفية. المسارات في البوستات
  // المحفوظة مسارات وسائط مش روابط موقّعة، فمفيش انتهاء صلاحية
  // للصور. سقف عمر 7 أيام عشان محتوى قديم أوي ما يظهرش.
  useEffect(() => {
    if (!profile || !feedCacheKey) return;
    let live = true;
    readTabCache<{ posts: Post[] }>(feedCacheKey).then((c) => {
      if (!live || !c || feedNetworkLoadedRef.current) return;
      if (Date.now() - c.savedAt > 7 * 24 * 60 * 60 * 1000) return;
      const cached = (c.data.posts ?? []).filter(
        (p) => p && typeof p.id === 'string',
      );
      if (cached.length === 0) return;
      if (feedPostsRef.current.length > 0) return;
      feedCacheShownRef.current = true;
      feedPostsRef.current = cached;
      setFeedPosts(cached);
      setFeedLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, feedCacheKey]);

  /** حفظ أول صفحة لفتح فوري المرة الجاية (تحسين سرعة بس) */
  const writeFeedCache = useCallback(
    (posts: Post[]) => {
      if (!feedCacheKey) return;
      // بتتنده من تطبيق صفحة مؤكدة بس — فراغها المؤكد يتسجل عشان
      // بوستات محذوفة مترجعش من الكاش في الفتحة الجاية
      void writeTabCache(
        feedCacheKey,
        { posts: posts.slice(0, 20) },
        { allowEmpty: true },
      );
    },
    [feedCacheKey],
  );

  /**
   * تطبيق أول صفحة جديدة (فتح/تحديث): عند القمة الاستبدال
   * الكامل هو الصح (ترتيب الجلسة الجديد). لو المستخدم متمرّر
   * لتحت على محتوى الكاش، الجديد فقط بيتحط فوق واللي بيقراه
   * ما يتحرّكش من تحته (maintainVisibleContentPosition بيحفظ
   * الموضع) — تحديث جديد فقط، بلا إعادة تحميل للمرئي.
   */
  const applyFreshFirstPage = useCallback(
    (fresh: Post[]): number => {
      // بتتنده بصفحة مؤكدة النجاح بس (فشل الجلسة/الصفحة بيرجع -1
      // أو بيرمي قبلها) — فراغها المؤكد بيتطبق وبيتختم
      feedNetworkLoadedRef.current = true;
      const wasCache = feedCacheShownRef.current;
      feedCacheShownRef.current = false;
      const forceReplace = forceFreshReplaceRef.current;
      forceFreshReplaceRef.current = false;
      if (!forceReplace && wasCache && scrollYRef.current > 600) {
        const seen = new Set(feedPostsRef.current.map((x) => x.id));
        const newOnly = fresh.filter((x) => !seen.has(x.id));
        if (newOnly.length) {
          feedPostsRef.current = [...newOnly, ...feedPostsRef.current];
          setFeedPosts(feedPostsRef.current);
        }
        writeFeedCache(feedPostsRef.current);
        return newOnly.length;
      }
      feedPostsRef.current = fresh;
      setFeedPosts(fresh);
      writeFeedCache(fresh);
      return fresh.length;
    },
    [writeFeedCache],
  );

  const appendFeedPosts = useCallback((rows: Post[]): number => {
    const seen = new Set(feedPostsRef.current.map((x) => x.id));
    // سقف ذاكرة الجلسة: ٣٠٠ منشور محمّل كحد أقصى
    const room = Math.max(0, 300 - feedPostsRef.current.length);
    const fresh = rows.filter((x) => !seen.has(x.id)).slice(0, room);
    if (fresh.length) {
      feedPostsRef.current = [...feedPostsRef.current, ...fresh];
      setFeedPosts(feedPostsRef.current);
    }
    return fresh.length;
  }, []);

  /** جلسة جديدة + أول صفحة منها. append=false تستبدل القائمة
   *  (فتح/تحديث)، وtrue تكمّل تحتها (نفاد اللقطة — بلا نهاية).
   *  بترجع عدد البوستات الجديدة فعليًا، أو -1 عند فشل الـ RPC. */
  const startSessionPage = useCallback(
    async (append: boolean): Promise<number> => {
      const session = await startFeedSession(justPublishedIdRef.current);
      if (!session) return -1;
      const page = await fetchFeedPage(session.sessionId, 0);
      if (!page) return -1;
      if (!append && page.posts.length === 0) return -1;
      feedSessionRef.current = {
        sessionId: session.sessionId,
        cursor: page.nextCursor,
      };
      feedTimelineModeRef.current = false;
      if (!append) {
        feedSnapshotAtRef.current = Date.now();
        applyFreshFirstPage(page.posts);
        return page.posts.length;
      }
      return appendFeedPosts(page.posts);
    },
    [appendFeedPosts, applyFreshFirstPage],
  );

  const loadFeed = useCallback(
    async function loadFeedImpl(reset = false): Promise<void> {
      if (feedLoadingRef.current) {
        // تحديث مقصود أثناء تحميل جارٍ (دوسة رئيسية وانت
        // بتحمّل صفحة تالية مثلًا) ما يضيعش: بيتحط في طابور
        // وبيتنفّذ بعد الجاري، والوعد ده بيخلص لما يخلص هو
        // عشان مؤشر التحديث يفضل صادق.
        if (!reset) return;
        queuedFeedResetRef.current = true;
        return new Promise<void>((resolve) => {
          queuedFeedResetResolversRef.current.push(resolve);
        });
      }
      feedLoadingRef.current = true;
      setFeedBusy(true);
      try {
        if (reset) {
          const added = await startSessionPage(false);
          if (added >= 0) {
            // بلا نهاية: حتى لو اللقطة قصيرة، النفاد بيفتح جلسة
            // جديدة من loadMoreFeed وهناك بس بيتقرر الانتهاء.
            setFeedDone(false);
            setFeedLoaded(true);
            setFeedError(false);
            return;
          }
          // فشل RPC: رجوع آمن للتايم لاين القديم من الأول — ولو
          // البديل فشل هو كمان بيرمي وبيقع في catch والمعروض يفضل
          const rows = await fetchTimeline(undefined, 'all', null);
          feedSessionRef.current = null;
          feedTimelineModeRef.current = true;
          feedSnapshotAtRef.current = Date.now();
          applyFreshFirstPage(rows);
          setFeedDone(rows.length < 20);
          setFeedLoaded(true);
          setFeedError(false);
          return;
        }
        // صفحة تالية
        if (feedTimelineModeRef.current || !feedSessionRef.current) {
          const last =
            feedPostsRef.current[feedPostsRef.current.length - 1];
          if (!last) {
            setFeedDone(true);
            return;
          }
          const rows = await fetchTimeline(last.created_at, 'all', null);
          appendFeedPosts(rows);
          if (rows.length < 20) setFeedDone(true);
          return;
        }
        const current = feedSessionRef.current;
        if (current.cursor !== null) {
          const page = await fetchFeedPage(current.sessionId, current.cursor);
          if (!page) {
            // الجلسة انتهت/فشلت في النص: منكمّلش بترتيب مخلوط —
            // اللي ظاهر يفضل، والسحب للتحديث يبدأ جلسة جديدة.
            feedSessionRef.current = null;
            setFeedDone(true);
            return;
          }
          feedSessionRef.current = {
            sessionId: current.sessionId,
            cursor: page.nextCursor,
          };
          appendFeedPosts(page.posts);
          return;
        }
        // اللقطة خلصت: جلسة جديدة تكمّل تحت (المرئي في الكولداون،
        // والخادم بيرجع لأقدم مرئي عند نفاد الجديد). لو الجلسة
        // الجديدة كلها مكرر/فاضية بنقف بدل حلقة جلسات فاضية.
        let added = await startSessionPage(true);
        let guard = 0;
        while (
          added === 0 &&
          feedSessionRef.current?.cursor != null &&
          guard < 3
        ) {
          guard += 1;
          const cur: { sessionId: string; cursor: number | null } =
            feedSessionRef.current;
          if (cur.cursor === null) break;
          const page = await fetchFeedPage(cur.sessionId, cur.cursor);
          if (!page) break;
          feedSessionRef.current = {
            sessionId: cur.sessionId,
            cursor: page.nextCursor,
          };
          added = appendFeedPosts(page.posts);
        }
        if (added <= 0) setFeedDone(true);
      } catch {
        // فشل تحميل الفيد — المعروض والمحفوظ زي ما هما، بلا أي ختم.
        // بلا بوستات معروضة، الخطأ بيظهر صريح مع إعادة محاولة؛
        // فشل صفحة تالية فوق بوستات ظاهرة ما بيغطيهاش.
        if (feedPostsRef.current.length === 0) setFeedError(true);
      } finally {
        setFeedBusy(false);
        feedLoadingRef.current = false;
        if (queuedFeedResetRef.current) {
          queuedFeedResetRef.current = false;
          const resolvers = queuedFeedResetResolversRef.current;
          queuedFeedResetResolversRef.current = [];
          void loadFeedImpl(true).finally(() => {
            for (const resolve of resolvers) resolve();
          });
        } else if (reset) {
          // تحديث خلص من غير ما أول صفحة تتطبق (فشل شبكة):
          // علم الاستبدال الكامل ما يفضلش معلّق لتحديث جاي
          forceFreshReplaceRef.current = false;
        }
      }
    },
    [appendFeedPosts, startSessionPage, applyFreshFirstPage],
  );

  const loadMoreFeed = useCallback(() => {
    if (
      feedDone ||
      feedBusy ||
      !feedLoaded ||
      feedPosts.length === 0 ||
      feedPosts.length >= 300
    )
      return;
    void loadFeed(false);
  }, [feedDone, feedBusy, feedLoaded, feedPosts.length, loadFeed]);

  // معالجات ثابتة لبطاقات البوستات — عشان React.memo في PostCard
  // يشتغل فعلًا ومفيش بطاقة تترسم من غير سبب
  const onPostChanged = useCallback((updated: Post) => {
    setFeedPosts((prev) =>
      prev.map((x) => (x.id === updated.id ? updated : x)),
    );
  }, []);
  const onPostDeleted = useCallback((deletedId: string) => {
    setFeedPosts((prev) => prev.filter((x) => x.id !== deletedId));
  }, []);
  const onOpenComments = useCallback((post: Post) => {
    router.push({ pathname: '/post/[id]', params: { id: post.id } });
  }, []);

  // كشف «المنشور تواً»: بوستاتي مخفية من الفيد خادميًا إلا اللي
  // اتنشر بعد بدء الجلسة (نشر من أي شاشة: compose/ريلز/إعادة نشر).
  // عند الرجوع للرئيسية بنبص على أحدث بوست ليّا — لو أجدد من
  // الجلسة (بهامش 5 دقائق لفرق الساعات/إعادة فتح سريعة) بيظهر في
  // الأول فورًا وبيتبعت للخادم في الجلسة الجاية عشان يفضل ظاهر
  // بعد السحب للتحديث. مخنوق كل 5 ثواني كحد أقصى.
  const lastJustPublishedCheckRef = useRef(0);
  const checkJustPublished = useCallback(async () => {
    if (!feedSnapshotAtRef.current) return;
    const now = Date.now();
    if (now - lastJustPublishedCheckRef.current < 5000) return;
    lastJustPublishedCheckRef.current = now;
    let rows: Post[];
    try {
      rows = await fetchTimeline(undefined, 'mine', null);
    } catch {
      return; // فشل — المعروض يفضل زي ما هو
    }
    const top = rows[0];
    if (!top) return;
    const created = Date.parse(top.created_at);
    if (
      Number.isNaN(created) ||
      created < feedSnapshotAtRef.current - 5 * 60_000
    )
      return;
    justPublishedIdRef.current = top.id;
    if (feedPostsRef.current.some((x) => x.id === top.id)) return;
    feedPostsRef.current = [top, ...feedPostsRef.current];
    setFeedPosts(feedPostsRef.current);
  }, []);

  // أول تحميل عند توفّر البروفايل، وإعادة عند تبديل الحساب بس —
  // مش عند كل تركيز/رجوع (موضع التمرير والترتيب ثابتين).
  const feedOwnerRef = useRef<string | null>(null);
  useEffect(() => {
    if (!profile?.id || feedOwnerRef.current === profile.id) return;
    const switched = feedOwnerRef.current !== null;
    feedOwnerRef.current = profile.id;
    if (switched) {
      clearSeenState();
      justPublishedIdRef.current = null;
      feedCacheShownRef.current = false;
      feedNetworkLoadedRef.current = false;
      feedPostsRef.current = [];
      setFeedPosts([]);
      setFeedLoaded(false);
      setFeedError(false);
    }
    void loadFeed(true).then(() => checkJustPublished());
  }, [profile?.id, loadFeed, checkJustPublished]);

  useFocusEffect(
    useCallback(
      () =>
        deferFocusWork(() => {
          void checkJustPublished();
        }),
      [checkJustPublished],
    ),
  );

  useWebWindowScrollEndReached(loadMoreFeed, Platform.OS === 'web');

  // سحب للتحديث: بيجدد الستوري/الإشعارات والفيد مع بعض، بمهلة
  // قصوى عشان مؤشر التحديث ميفضلش معلق لو طلب شبكة وقف.
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const refreshGenerationRef = useRef(0);
  /**
   * حفظ موضع المرئي في القائمة بيتلغي طول التحديث المقصود:
   * الاستبدال الكامل وانت طالع فوق (دوسة رئيسية) كان
   * هيتثبّت على البوست المرئي القديم ويقاتل الطلوع، وعند
   * القمة كان هيزحزح الجديد فوق الشاشة.
   */
  const [maintainFeedPosition, setMaintainFeedPosition] =
    useState(true);
  const onRefresh = useCallback(async () => {
    // دوسات رئيسية متكررة أثناء التحديث ما تكدّسش طلبات
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    refreshGenerationRef.current += 1;
    const generation = refreshGenerationRef.current;
    setRefreshing(true);
    setMaintainFeedPosition(false);
    forceFreshReplaceRef.current = true;
    setFeedDone(false);
    const refreshPromise = Promise.all([load(true), loadFeed(true)]);
    try {
      await withTimeout(refreshPromise, REFRESH_TIMEOUT_MS, 'refresh');
    } catch {
      // المهلة خلصت أو التحميل فشل — المؤشر يتطفى في finally
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
      // حفظ الموضع يرجع لما التحميل نفسه يخلص فعلًا (المهلة
      // ما بتلغيش الطلب)، وبس لو مفيش تحديث أحدث بدأ بعده
      void refreshPromise
        .catch(() => {})
        .finally(() => {
          if (refreshGenerationRef.current === generation) {
            setMaintainFeedPosition(true);
          }
        });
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
  const novaHiddenRef = useRef(false);
  const handleScrollY = useCallback((y: number) => {
    scrollYRef.current = y;
    // شريط التبويبات بيختفي/يرجع مع نفس اتجاه Nova
    reportTabBarScroll(y);
    const last = lastScrollYRef.current;
    // الحارس بالـ ref: بلا setState متكرر كل 6px أثناء التمرير
    // (إعادة رسم الشاشة كلها فوق القائمة وهي بتتحرك)
    if (y > last + 6 && y > 60) {
      if (!novaHiddenRef.current) {
        novaHiddenRef.current = true;
        setNovaHidden(true);
      }
      lastScrollYRef.current = y;
    } else if (y < last - 6 || y <= 60) {
      if (novaHiddenRef.current) {
        novaHiddenRef.current = false;
        setNovaHidden(false);
      }
      lastScrollYRef.current = y;
    }
  }, []);
  // دوسة أيقونة الرئيسية وانت فيها (الـ layout بيقرر وبيبعت
  // الطلب بس وانت مستقر فيها): اطلع فوق بنعومة وحدّث في نفس
  // الوقت زي فيسبوك. جاي من تبويب تاني مفيش طلب أصلًا، فترجع
  // لنفس مكانك بلا تحميل — القائمة حية في الـ pager.
  useEffect(
    () =>
      subscribeHomeTabScrollRefresh(() => {
        if (!profile) return;
        homeFeedListRef.current?.scrollToTop();
        reportTabBarScroll(0);
        novaHiddenRef.current = false;
        setNovaHidden(false);
        void onRefresh();
      }),
    [profile, onRefresh],
  );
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

  return (
    <TabSwipe current="home">
      {/* edgeToEdge: ميديا المنشورات من الحافة للحافة؛ الهيدر والستوري بهوامشهما */}
      <Screen edgeToEdge>
      <HomeFeedList
        ref={homeFeedListRef}
        maintainVisiblePosition={maintainFeedPosition}
        posts={feedPosts}
        feedLoaded={feedLoaded}
        feedBusy={feedBusy}
        feedError={feedError}
        onRetry={() => void onRefresh()}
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
        header={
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
              hitSlop={2}
              accessibilityRole="button"
              accessibilityLabel={
                firstLoaded && unreadNotifs > 0
                  ? t('misc.a11yNotificationsUnread', { count: unreadNotifs })
                  : t('misc.a11yNotifications')
              }>
              <Animated.View
                style={{
                  transform: [
                    {
                      rotate: bellSwing.interpolate({
                        inputRange: [-1, 1],
                        outputRange: ['-12deg', '12deg'],
                      }),
                    },
                  ],
                }}>
                <Ionicons name="notifications-outline" size={24} color={colors.text} />
              </Animated.View>
              {/* الشارة بتظهر بس بعد ما عدد غير المقروء يتحمل فعلًا:
                  قبلها 0 مش معناها "مفيش إشعارات" — معناها "لسه متحملش".
                  والعدد بيتصفّر بجد لما تفتح صفحة الإشعارات (هي اللي بتعلّم
                  الكل كمقروء)، فمقارنة لقطتين قبل/بعد فتحها مش اختلاف ثيم. */}
              {firstLoaded && unreadNotifs > 0 ? (
                <View style={styles.bellBadge}>
                  <Text style={{ color: colors.white, fontSize: 9, fontWeight: '700' }}>
                    {unreadNotifs > 99 ? '99+' : unreadNotifs}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
          </View>
        </View>

        {/* شريط الستوري */}
        {!firstLoaded ? (
          headerLoadError ? (
            // فشل بلا كاش: لا هياكل أبدية ولا «مفيش ستوري» كاذبة.
            // الفيد الفاضي/الخاطئ تحته فيه إعادة المحاولة؛ لو الفيد
            // ظاهر، زر صغير هنا بيعيد تحميل الرئيسية كلها.
            feedPosts.length > 0 ? (
              <TouchableOpacity
                onPress={() => void onRefresh()}
                accessibilityRole="button"
                accessibilityLabel={t('common.retry')}
                style={{
                  minHeight: 44,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: spacing.xs,
                  marginBottom: spacing.md,
                  paddingHorizontal: spacing.md,
                }}>
                <Ionicons name="cloud-offline-outline" size={18} color={colors.faint} />
                <Text style={{ color: colors.primaryBright, fontWeight: '700' }}>
                  {t('common.retry')}
                </Text>
              </TouchableOpacity>
            ) : null
          ) : (
            <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md, paddingHorizontal: spacing.md }}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} width={68} height={68} borderRadius={34} />
              ))}
            </View>
          )
        ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: spacing.md }}
          contentContainerStyle={{ gap: spacing.md, paddingVertical: 2, paddingHorizontal: spacing.md }}>
          {/* "قصتي": لو عندي ستوريهات الدوس عليها يفتح الستوري بتاعي (وضع المالك)،
              ولو مفيش يفتح إنشاء قصة جديدة — وعلامة + بتضيف قصة جديدة على طول */}
          <View style={styles.storyItem}>
            {/* الحلقة والـ+ أخوات مش متداخلين: Touchable جوه Touchable
                على أندرويد كان بيخلي دوسة الـ+ تفتح العارض بدل إنشاء
                ستوري جديدة. */}
            <View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={myGroup ? t('home.yourStory') : t('home.addStory')}
                onPress={() =>
                  myGroup
                    ? router.push({
                        pathname: '/story-viewer',
                        params: { userId: profile.id },
                      })
                    : router.push('/story-new')
                }>
                {myGroup ? (
                  <StoryRing uri={avatar} name={name} size={72} seen={false} />
                ) : (
                  <Avatar uri={avatar} name={name} size={72} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.storyPlus}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={t('home.addStory')}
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
          </View>
          {storyGroups
            .filter((g) => !g.mine)
            .map((g) => (
              <View key={g.userId} style={styles.storyItem}>
                {/* الحلقة تفتح الستوري، والاسم يدخل البروفايل */}
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={t('misc.a11yViewStory', { name: g.shownName ?? g.user?.shown_name ?? '' })}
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
            accessibilityRole="button"
            accessibilityLabel="Nova AI"
            style={styles.novaFab}>
            <Ionicons name="sparkles-outline" size={28} color="#FFFFFF" />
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
    minHeight: 17,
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
    // bottom بيتحسب في الـ JSX فوق الشريط مباشرة.
    // direction ltr عشان right تبقى يمين فيزيائيًا في العربي
    // والإنجليزي (محرك RTL بيقلب right لشمال من غيرها).
    direction: 'ltr',
    right: spacing.md,
    zIndex: 6,
  },
  novaFab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    // الشكل القديم: دايرة بنفسجية صلبة ونجوم بيضاء،
    // من غير صورة ولا حدود ولا ظل.
    backgroundColor: colors.primary,
    shadowColor: 'transparent',
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
});
