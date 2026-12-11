import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Animated, BackHandler, Platform, FlatList, RefreshControl, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect, useGlobalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { Logo, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { StoryRing } from '../../components/StoryRing';
import { Chip } from '../../components/Chip';
import { ActionBar, type ActionBarAction } from '../../components/ActionBar';
import { AvatarPreview } from '../../components/AvatarPreview';
import PostCard from '../../components/PostCard';
import { onTabReselect } from '../../lib/tabEvents';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline, fetchTrending, deletePost, reportPost, toggleSavePost, type TimelineFilter } from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import { shownNameOf, type Post, type PublicProfile, type Story, type TrendingPost } from '../../lib/types';
import { fetchMyViewedStoryIds, fetchStories } from '../../services/stories';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/notifications';
import { askNotificationPermissionOnce } from '../../services/push';
import { appAlert, appPrompt } from '../../lib/dialog';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fetchOnline } from '../../lib/offline/connectivity';
import { fonts, radius, shadowGlowSoft, spacing } from '../../theme';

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

// فلتر الفيد — منقول من شاشة المجتمع اللي اتدمجت هنا (item 25):
// الرئيسية كانت مثبّتة على 'all' والمجتمع كان فيه المبدّل.
const FILTER_TABS: { key: TimelineFilter; label: string }[] = [
  { key: 'all', label: 'timeline.filterAll' },
  { key: 'foryou', label: 'timeline.filterForYou' },
  { key: 'friends', label: 'timeline.filterFriends' },
  { key: 'trending', label: 'timeline.filterTrending' },
  { key: 'saved', label: 'timeline.filterSaved' },
];

export default function Home() {
  const { colors, resolved } = useTheme();
  const isDesktopWeb = useIsDesktopWeb();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const params = useGlobalSearchParams<{ tag?: string | string[] }>();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  // وضع التحديد (ضغطة مطوّلة على بوست — نموذج واتساب): الشريط العلوي
  // بيتحوّل لشريط إجراءات، والضغط على البوستات بيضيف/يشيل من التحديد.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // معاينة أفاتار (ضغطة مطوّلة على صورة ستوري)
  const [previewUser, setPreviewUser] = useState<{
    userId: string;
    name: string | null;
    avatar: string | null;
  } | null>(null);
  // الشريط العلوي بينكمش مع السحب لتحت وبيرجع مع السحب لفوق
  const [scrollY] = useState(() => new Animated.Value(0));
  const headerTranslate = useMemo(
    () => Animated.multiply(Animated.diffClamp(scrollY, 0, 56), -1),
    [scrollY],
  );
  const listRef = useRef<FlatList<Post>>(null);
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
  const feedCacheKey = profile ? `tabcache:homefeed:${profile.id}` : null;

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
    const avatarUrl = await avatarSignedUrl(profile.avatar_url);
    setAvatar(avatarUrl);
    const unread = await fetchUnreadNotifications(profile.id);
    setUnreadNotifs(unread);
    // الستوري: تجميع حسب المستخدم + حالة المشاهدة (لافندر / رصاصي)
    const stories = await fetchStories();
    const viewed = await fetchMyViewedStoryIds(profile.id);
    const byUser = new Map<string, Story[]>();
    for (const s of stories) {
      const arr = byUser.get(s.user_id) ?? [];
      arr.push(s);
      byUser.set(s.user_id, arr);
    }
    const groups: StoryGroup[] = [];
    for (const [uid, arr] of byUser) {
      // لقطة الكاتب المجمّدة من صف الستوري نفسه (shown_name /
      // author_avatar_url) بتتفضّل على الحلّ الحي من الملف — وإلا
      // السلوك القديم (fetchPublicProfile) زي ما هو.
      const snap = arr[0];
      const snapName = snap?.shown_name ?? null;
      const snapAvatar = snap?.author_avatar_url ?? null;
      const own = isMyIdentityId(uid);
      const pub = own || snapName ? null : await fetchPublicProfile(uid);
      groups.push({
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
      });
    }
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

  // --- الفيد (منقول من المجتمع — item 25) ---
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [trending, setTrending] = useState<TrendingPost[]>([]);
  const feedLoadingRef = useRef(false);
  const feedLastLoadRef = useRef(0);
  const feedNetworkLoadedRef = useRef(false);
  /** مرآة ref لـ feedLoaded — حارس الـ 60 ثانية في loadFeed لازم
   *  يقرا حالة العرض من غير closure قديم: الرجوع المبكر مسموح بس
   *  لو الفيد اتعرض فعلًا (كاش مسترجع أو جلب مكتمل)، وإلا إعادة
   *  التركيب بتسيب الفيد على هياكل للأبد. */
  const feedLoadedRef = useRef(false);
  const filterRef = useRef<TimelineFilter>('all');
  const tagRef = useRef<string | null>(null);

  type FeedCache = { posts: Post[]; trending: TrendingPost[] };
  const loadFeed = useCallback(
    async (before?: string, f: TimelineFilter = filterRef.current, tag: string | null = tagRef.current, force = false) => {
      const isDefault = !before && f === 'all' && !tag;
      if (isDefault) {
        if (feedLoadingRef.current) return;
        // الحارس مينفعش يسيب الفيد على هياكل: الرجوع المبكر بسبب
        // كاش الـ 60 ثانية مسموح بس لو الفيد اتعرض فعلًا (كاش مسترجع
        // أو جلب مكتمل — feedLoadedRef)؛ وإلا كمّل للجلب حتى لو الكاش
        // طازج، لأن مفيش حاجة ظاهرة للمستخدم أصلًا.
        if (!force && isCacheFresh(feedLastLoadRef.current, TAB_CACHE_TTL_MS) && feedLoadedRef.current) return;
        feedLoadingRef.current = true;
      }
      try {
        setFeedBusy(true);
        const rows = await fetchTimeline(before, f, tag);
        setFeedBusy(false);
        if (!before) {
          setFeedLoaded(true);
          feedLoadedRef.current = true;
        }
        // أوفلاين والكاش فاضي (item 54): نتيجة فاضية هنا مش معناها
        // "مفيش بوستات" — خلّي البوستات المعروضة (من كاش التبويب)
        // زي ما هي بدل ما تتمسح بقايمة فاضية.
        if (!before && rows.length === 0 && !(await fetchOnline())) return;
        if (rows.length < 20) setFeedDone(true);
        if (before) {
          // إزالة التكرار: مع الترتيب الشخصي ممكن بوست من الصفحة الأولى
          // يظهر تاني في التانية — منمنعش ظهوره مرتين في القايمة.
          setFeedPosts((prev) => [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))]);
        } else {
          setFeedPosts(rows);
          setFeedDone(rows.length < 20);
        }
        if (isDefault) {
          feedLastLoadRef.current = Date.now();
          feedNetworkLoadedRef.current = true;
          if (feedCacheKey) {
            const prev = await readTabCache<FeedCache>(feedCacheKey);
            await writeTabCache(feedCacheKey, {
              posts: rows,
              trending: prev?.data.trending ?? [],
            });
          }
        }
      } finally {
        if (isDefault) feedLoadingRef.current = false;
      }
    },
    [feedCacheKey],
  );

  const loadTrending = useCallback(async (force = false) => {
    if (!force && isCacheFresh(feedLastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    // أوفلاين (item 54): متجبش — الشريط المتخزّن بيفضل زي ما هو
    // بدل ما يتمسح بقايمة فاضية.
    if (!(await fetchOnline())) return;
    const rows = await fetchTrending();
    setTrending(rows);
    if (feedCacheKey) {
      const prev = await readTabCache<FeedCache>(feedCacheKey);
      await writeTabCache(feedCacheKey, {
        posts: prev?.data.posts ?? [],
        trending: rows,
      });
    }
  }, [feedCacheKey]);

  // استرجاع كاش الفيد: البوستات المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!profile || !feedCacheKey) return;
    let live = true;
    readTabCache<FeedCache>(feedCacheKey).then((c) => {
      if (!live || !c || feedNetworkLoadedRef.current) return;
      setFeedPosts(c.data.posts);
      setTrending(c.data.trending);
      feedLastLoadRef.current = c.savedAt;
      setFeedLoaded(true);
      feedLoadedRef.current = true;
    });
    return () => {
      live = false;
    };
  }, [profile, feedCacheKey]);

  useEffect(() => {
    void loadFeed();
    if (filterRef.current === 'all' && !tagRef.current) void loadTrending();
  }, [loadFeed, loadTrending]);

  // فتح من هاشتاج # في بوست — فلترة بالتاج (PostCard بيدفع
  // /(tabs)/home?tag=... بعد حذف شاشة المجتمع).
  const tagParam = Array.isArray(params.tag) ? params.tag[0] : params.tag;
  // مزامنة حالة الفلتر مع بارامتر التاج أثناء العرض (مش في effect):
  // تغيير التاج بيصفّر الفيد وبيبدّل الفلتر قبل الرسم؛ والجلب نفسه
  // لسه في الـ effect اللي تحت. إعادة prevTagParam لـ undefined لما
  // التاج يختفي بتخلّي نفس التاج يشتغل تاني لو رجع بعدين.
  const [prevTagParam, setPrevTagParam] = useState<string | undefined>(undefined);
  if (tagParam && tagParam !== prevTagParam) {
    setPrevTagParam(tagParam);
    setActiveTag(tagParam);
    setFilter('tag');
    setFeedPosts([]);
    setFeedDone(false);
  } else if (!tagParam && prevTagParam !== undefined) {
    setPrevTagParam(undefined);
  }
  useEffect(() => {
    if (!tagParam) return;
    tagRef.current = tagParam;
    filterRef.current = 'tag';
    // الجلب في استمرار غير متزامن (مش setState متزامن جوه الـ effect):
    // loadFeed بتحدّث الحالة بس بعد await الجلب.
    void (async () => {
      await loadFeed(undefined, 'tag', tagParam, true);
    })();
  }, [tagParam, loadFeed]);

  useFocusEffect(
    useCallback(() => {
      load();
      void refreshStorySeen();
      void loadFeed();
      if (filterRef.current === 'all' && !tagRef.current) void loadTrending();
    }, [load, refreshStorySeen, loadFeed, loadTrending]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await withTimeout(
        (async () => {
          await loadFeed(undefined, filterRef.current, tagRef.current, true);
          if (filterRef.current === 'all' && !tagRef.current) await loadTrending(true);
          await load(true);
        })(),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  }, [loadFeed, loadTrending, load]);

  const switchFilter = useCallback(
    (f: TimelineFilter) => {
      tagRef.current = null;
      filterRef.current = f;
      setActiveTag(null);
      setFilter(f);
      setFeedPosts([]);
      setFeedDone(false);
      void loadFeed(undefined, f, null, true);
    },
    [loadFeed],
  );

  // تحميل لا نهائي على سكرول الصفحة — ويب بس. على الموبايل الـ FlatList
  // بتستخدم onEndReached.
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (feedDone || feedBusy || feedPosts.length === 0) return;
      void loadFeed(feedPosts[feedPosts.length - 1]?.created_at);
    }, [feedDone, feedBusy, feedPosts, loadFeed]),
    Platform.OS === 'web',
  );

  // الضغط على تبويب الرئيسية وهو نشط — رجوع لأول الفيد
  useEffect(
    () =>
      onTabReselect('home', () => {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }),
    [],
  );

  // زر رجوع أندرويد في وضع التحديد بيخرج منه بدل ما يخرج من الشاشة
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedIds([]);
      return true;
    });
    return () => sub.remove();
  }, [selectedIds.length]);

  const selectionMode = selectedIds.length > 0;
  const selectedPosts = useMemo(
    () => feedPosts.filter((p) => selectedIds.includes(p.id)),
    [feedPosts, selectedIds],
  );
  const allSelectedMine =
    selectedPosts.length > 0 &&
    selectedPosts.every((p) => p.is_mine ?? p.author_id === activeIdentityId);

  const handleLongPressPost = useCallback((post: Post) => {
    setSelectedIds((prev) =>
      prev.includes(post.id) ? prev : [...prev, post.id],
    );
  }, []);

  const handleToggleSelect = useCallback((post: Post) => {
    setSelectedIds((prev) =>
      prev.includes(post.id)
        ? prev.filter((id) => id !== post.id)
        : [...prev, post.id],
    );
  }, []);

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const doSelectionSave = useCallback(async () => {
    const targets = selectedPosts.filter((p) => !p.saved_by_me);
    for (const p of targets) {
      await toggleSavePost(p.id);
    }
    if (targets.length > 0) {
      setFeedPosts((prev) =>
        prev.map((p) =>
          targets.some((x) => x.id === p.id) ? { ...p, saved_by_me: true } : p,
        ),
      );
    }
    clearSelection();
  }, [selectedPosts, clearSelection]);

  const doSelectionShare = useCallback(async () => {
    const first = selectedPosts[0];
    if (!first) return;
    await Share.share({
      message: `${first.shown_name}: ${first.body}\nhttps://darklinkeg.vercel.app/post/${first.id}`,
    });
    clearSelection();
  }, [selectedPosts, clearSelection]);

  const doSelectionDelete = useCallback(() => {
    appAlert(t('timeline.delete'), t('timeline.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('timeline.delete'),
        onPress: () => {
          void (async () => {
            for (const p of selectedPosts) {
              await deletePost(p.id);
            }
            setFeedPosts((prev) =>
              prev.filter((p) => !selectedIds.includes(p.id)),
            );
            clearSelection();
          })();
        },
      },
    ]);
  }, [selectedPosts, selectedIds, clearSelection, t]);

  const doSelectionReport = useCallback(() => {
    const first = selectedPosts[0];
    if (!first) return;
    appPrompt(t('timeline.report'), undefined, t('common.send'), async (reason) => {
      const res = await reportPost(first.id, reason ?? '');
      if (res.ok) appAlert('✓', t('timeline.reported'));
      clearSelection();
    });
  }, [selectedPosts, clearSelection, t]);

  const selectionActions: ActionBarAction[] = [
    {
      key: 'save',
      icon: 'bookmark-outline',
      label: t('home.selectionSave'),
      onPress: () => void doSelectionSave(),
    },
    {
      key: 'share',
      icon: 'share-social-outline',
      label: t('home.selectionShare'),
      onPress: () => void doSelectionShare(),
    },
    ...(allSelectedMine
      ? [
          {
            key: 'delete',
            icon: 'trash-outline',
            label: t('home.selectionDelete'),
            danger: true,
            onPress: doSelectionDelete,
          } as ActionBarAction,
        ]
      : []),
    ...(selectedPosts.length === 1 && !allSelectedMine
      ? [
          {
            key: 'report',
            icon: 'flag-outline',
            label: t('home.selectionReport'),
            onPress: () => void doSelectionReport(),
          } as ActionBarAction,
        ]
      : []),
  ];

  // قائمة ⋮ في الهيدر — خصوصية الحالة (item 8؛ الشاشة نفسها عند الوكيل G)
  const onHeaderMenu = useCallback(() => {
    appAlert('', undefined, [
      { text: t('home.storyPrivacy'), onPress: () => router.push('/story-privacy') },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }, [t]);

  if (!profile) return <Screen>{null}</Screen>;

  const name = shownNameOf(profile);
  // مجموعتي أنا (لو عندي ستوريهات) — بتظهر أول واحد في الصف
  const myGroup = storyGroups.find((g) => g.mine);

  // الشريط العلوي (اللوجو + الجرس): على الويب في مكانه الطبيعي،
  // وعلى الموبايل طبقة عائمة فوق الفيد بتنكمش مع السحب لتحت
  // وبترجع مع السحب لفوق — وبتتبدّل بشريط التحديد في وضع التحديد.
  const topBarContent = (
    <>
      <TouchableOpacity onPress={onHeaderMenu} hitSlop={8} style={styles.menuButton}>
        <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
      </TouchableOpacity>
      <Logo size={24} />
      <TouchableOpacity
        onPress={() => router.push('/notifications')}
        hitSlop={8}
        style={styles.bell}>
        <Ionicons name="notifications-outline" size={24} color={colors.text} />
        {/* الشارة بتظهر بس بعد ما عدد غير المقروء يتحمل فعلًا:
            قبلها 0 مش معناها "مفيش إشعارات" — معناها "لسه متحملش".
            والعدد بيتصفّر بجد لما تفتح صفحة الإشعارات (هي اللي بتعلّم
            الكل كمقروء)، فمقارنة لقطتين قبل/بعد فتحها مش اختلاف ثيم. */}
        {firstLoaded && unreadNotifs > 0 ? (
          <View style={styles.bellBadge}>
            <Text style={{ color: colors.onPrimary, fontSize: 9, fontWeight: '700' }}>
              {unreadNotifs}
            </Text>
          </View>
        ) : null}
      </TouchableOpacity>
    </>
  );

  const header = (
    <>
      {Platform.OS === 'web' ? (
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
          {topBarContent}
        </View>
      ) : null}

      {/* شريط الستوري */}
      {!firstLoaded ? (
        <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width={68} height={68} borderRadius={34} />
          ))}
        </View>
      ) : (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.md }}
        contentContainerStyle={{ gap: spacing.md, paddingVertical: 2 }}>
        {/* "قصتي": لو عندي ستوريهات بتظهر بحلقة لافندر زي باقي
            الستوريهات، وإلا أفاتار عادي من غير حلقة — وعلامة +
            بتضيف قصة جديدة على طول. الدوس عليها يفتح الستوري
            بتاعي (وضع المالك) لو عندي ستوريهات، وإلا إنشاء قصة جديدة. */}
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
          <Text style={styles.storyLabel}>{t('home.yourStory')}</Text>
        </TouchableOpacity>
        {storyGroups
          .filter((g) => !g.mine)
          .map((g) => (
            <TouchableOpacity
              key={g.userId}
              style={styles.storyItem}
              onPress={() =>
                router.push({
                  pathname: '/story-viewer',
                  params: { userId: g.userId },
                })
              }
              onLongPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                setPreviewUser({
                  userId: g.userId,
                  name: g.shownName ?? g.user?.shown_name ?? null,
                  avatar: g.avatar,
                });
              }}
              delayLongPress={350}>
              <StoryRing
                uri={g.avatar}
                name={g.shownName ?? g.user?.shown_name}
                size={72}
                seen={g.hasUnseen === false}
              />
              <Text style={styles.storyLabel} numberOfLines={1}>
                {g.shownName ?? g.user?.shown_name ?? '—'}
              </Text>
            </TouchableOpacity>
          ))}
      </ScrollView>
      )}

      {/* صندوق إنشاء بوست — حبة مملية: دوسة بتفتح شاشة النشر */}
      <TouchableOpacity
        style={styles.createBox}
        activeOpacity={0.8}
        onPress={() => router.push('/compose-post')}>
        <Avatar uri={avatar} name={name} size={40} />
        <Text style={styles.createPlaceholder}>{t('home.createPost')}</Text>
        <Ionicons name="image-outline" size={22} color={colors.accent} />
      </TouchableOpacity>

      {/* فلتر الفيد — منقول من المجتمع */}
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
          style={{ marginBottom: spacing.md }}
          contentContainerStyle={{ gap: spacing.sm }}>
          {FILTER_TABS.map((tab) => (
            <View key={tab.key} style={styles.filterTabWrap}>
              <Chip
                label={t(tab.label)}
                variant="text"
                active={filter === tab.key}
                onPress={() => switchFilter(tab.key)}
              />
              {filter === tab.key ? <View style={styles.filterIndicator} /> : null}
            </View>
          ))}
        </ScrollView>
      )}

      {/* شريط الرائج — بس في عرض الكل ومن غير تاج */}
      {filter === 'all' && !activeTag && trending.length > 0 ? (
        <View style={styles.trendBox}>
          <Text style={styles.trendTitle}>{t('timeline.trendingToday')}</Text>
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
                <View style={styles.trendLikesRow}>
                  <Ionicons name="heart" size={14} color={colors.accent} />
                  <Text style={styles.trendLikes}>{p.likes_count}</Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </>
  );

  const renderPost = ({ item: post }: { item: Post }) => (
    <PostCard
      key={post.id}
      post={post}
      currentUserId={activeIdentityId}
      isAdmin={profile.is_admin}
      onChanged={(updated) =>
        setFeedPosts((prev) =>
          prev.map((p) => (p.id === updated.id ? updated : p)),
        )
      }
      onDeleted={(deletedId) =>
        setFeedPosts((prev) =>
          prev.filter((p) => p.id !== deletedId),
        )
      }
      onOpenComments={(p) =>
        router.push({
          pathname: '/post/[id]',
          params: { id: p.id },
        })
      }
      selectionMode={selectionMode}
      selected={selectedIds.includes(post.id)}
      onLongPressPost={handleLongPressPost}
      onToggleSelect={handleToggleSelect}
    />
  );

  const feedEmpty = !feedLoaded || (feedBusy && feedPosts.length === 0) ? (
    <View style={{ marginTop: spacing.md }}>
      <SkeletonPost />
      <SkeletonPost />
      <SkeletonPost />
    </View>
  ) : feedPosts.length === 0 ? (
    <Text style={{ color: colors.muted, marginBottom: spacing.lg }}>
      {filter === 'friends'
        ? t('timeline.noFriendsPosts')
        : filter === 'saved'
          ? t('timeline.noSavedPosts')
          : t('timeline.noPosts')}
    </Text>
  ) : null;

  // الويب: الصفحة نفسها بتسكرول (WebPageScroll) زي المجتمع قبل كده.
  if (Platform.OS === 'web') {
    return (
      <Screen>
        {selectionMode ? (
          <View style={styles.topBarWrap}>
            <ActionBar
              count={selectedIds.length}
              countLabel={t('home.selectedCount')}
              actions={selectionActions}
              onClose={clearSelection}
            />
          </View>
        ) : null}
        <WebPageScroll showsVerticalScrollIndicator={false}>
          {header}
          {feedEmpty}
          {feedPosts.map((post) => renderPost({ item: post }))}
          {feedBusy && feedLoaded ? <SkeletonPost /> : null}
          <View style={{ height: 86 }} />
        </WebPageScroll>
        <AvatarPreview
          visible={previewUser !== null}
          onClose={() => setPreviewUser(null)}
          name={previewUser?.name}
          avatarUrl={previewUser?.avatar}
          userId={previewUser?.userId ?? ''}
        />
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            router.push('/ai-chat');
          }}
          style={[
            styles.fab,
            ({
              position: 'fixed',
              bottom: isDesktopWeb ? 24 : 102,
              zIndex: 10,
            } as unknown as ViewStyle),
          ]}
          hitSlop={8}
          accessibilityLabel="Nova AI">
          <Ionicons name="sparkles" size={24} color={colors.onPrimary} />
        </TouchableOpacity>
      </Screen>
    );
  }

  return (
    <Screen>
      {selectionMode ? (
        <View style={styles.topBarWrap}>
          <ActionBar
            count={selectedIds.length}
            countLabel={t('home.selectedCount')}
            actions={selectionActions}
            onClose={clearSelection}
          />
        </View>
      ) : (
        <Animated.View
          style={[styles.topBarWrap, { transform: [{ translateY: headerTranslate }] }]}>
          <BlurView
            intensity={resolved === 'light' ? 70 : 80}
            tint={resolved === 'light' ? 'light' : 'dark'}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.topBarInner}>{topBarContent}</View>
        </Animated.View>
      )}
      <Animated.FlatList
        ref={listRef}
        data={feedPosts}
        keyExtractor={(p) => p.id}
        renderItem={renderPost}
        ListHeaderComponent={header}
        ListEmptyComponent={feedEmpty ?? undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.accent]}
            tintColor={colors.accent}
          />
        }
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        scrollEventThrottle={16}
        onEndReached={() => {
          if (!feedDone && !feedBusy && feedPosts.length > 0) {
            void loadFeed(feedPosts[feedPosts.length - 1]?.created_at);
          }
        }}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          feedBusy && feedLoaded ? <SkeletonPost /> : undefined
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: spacing.xl, paddingTop: 64 }}
      />
      <AvatarPreview
        visible={previewUser !== null}
        onClose={() => setPreviewUser(null)}
        name={previewUser?.name}
        avatarUrl={previewUser?.avatar}
        userId={previewUser?.userId ?? ''}
      />
      <TouchableOpacity
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          router.push('/ai-chat');
        }}
        style={styles.fab}
        hitSlop={8}
        accessibilityLabel="Nova AI">
        <Ionicons name="sparkles" size={24} color={colors.onPrimary} />
      </TouchableOpacity>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  /** الشريط العلوي العائم على الموبايل (بينكمش مع السحب) — أو شريط
   *  التحديد لما وضع التحديد شغال. فوق الفيد، والخلفية بلور عشان
   *  موجات الخلفية تبان من وراه. */
  topBarWrap: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 56,
    zIndex: 10,
  },
  topBarInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  menuButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  bell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  bellBadge: {
    position: 'absolute',
    top: 2,
    end: 2,
    backgroundColor: colors.accent,
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  storyItem: { alignItems: 'center', width: 68 },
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
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
    marginTop: 5,
    textAlign: 'center',
  },
  /** صندوق إنشاء بوست — حبة مملية بسطح التطبيق */
  createBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
    ...shadowGlowSoft,
  },
  createPlaceholder: {
    flex: 1,
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
  },
  /** تبويبات الفيد نصية — النشط نص لافندر + خط تحته */
  filterTabWrap: { alignItems: 'center' },
  filterIndicator: {
    width: 24,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 2,
  },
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
  tagChipText: { color: colors.onPrimary, fontWeight: '700', fontFamily: fonts.family.arabic },
  trendBox: { marginBottom: spacing.md },
  trendTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    marginBottom: spacing.sm,
  },
  /** كارت الرائج: سطح التطبيق بزوايا مدورة وظل خفيف */
  trendCard: {
    width: 220,
    marginEnd: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 18,
    ...shadowGlowSoft,
  },
  trendName: {
    color: colors.primaryBright,
    fontWeight: '700',
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
  },
  trendBody: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    lineHeight: 20,
    fontFamily: fonts.family.arabic,
    marginTop: 4,
  },
  trendLikesRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  trendLikes: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700', fontFamily: fonts.family.arabic },
  /** زر Nova AI عايم — فوق الشريط السفلي على الطرف (الرئيسية بس) */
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
    ...shadowGlowSoft,
  },
});
