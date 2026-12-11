import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { I18nManager, Modal, Platform, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect, useGlobalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { StoryRing, STORY_RING_UNSEEN } from '../../components/StoryRing';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import {
  fetchFollowing,
  fetchTimeline,
  type TimelineFilter,
} from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import { shownNameOf, type Post, type PublicProfile, type Story } from '../../lib/types';
import { fetchMyViewedStoryIds, fetchStories } from '../../services/stories';
import {
  NOTE_MAX_CHARS,
  deleteMyNote,
  fetchNotesForUsers,
  upsertMyNote,
  type ProfileNote,
} from '../../services/notes';
import { getOrCreateConversation } from '../../services/chat';
import { appAlert } from '../../lib/dialog';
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
import { fetchOnline } from '../../lib/offline/connectivity';
import {
  useTabBarHeight,
  useTabBarScrollHandler,
} from '../../lib/tabBarVisibility';
import { fonts, radius, shadowGlow, spacing } from '../../theme';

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

/** البند 106: فقاعة الملاحظة فوق الصورة في صف الستوري (زي انستجرام) —
 *  بيضا بنص غامق في الثيمين، وذيل صغير تحتها بيشاور على الصورة. */
function NoteBubble({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <View style={noteBubbleStyles.wrap} pointerEvents="box-none">
      <TouchableOpacity
        onPress={onPress}
        hitSlop={4}
        style={noteBubbleStyles.bubble}>
        <Text style={noteBubbleStyles.text} numberOfLines={2}>
          {text}
        </Text>
        <View style={noteBubbleStyles.tail} />
      </TouchableOpacity>
    </View>
  );
}

const noteBubbleStyles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 2,
  },
  bubble: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 6,
    maxWidth: 100,
    alignItems: 'center',
  },
  text: { color: '#111111', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  tail: {
    position: 'absolute',
    bottom: -4,
    width: 10,
    height: 10,
    backgroundColor: '#ffffff',
    transform: [{ rotate: '45deg' }],
  },
});

export default function Home() {
  const { colors } = useTheme();
  const isDesktopWeb = useIsDesktopWeb();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  // البند 107: سكرول الفيد بيخفي/يظهر شريط التبويبات (زي فيسبوك)
  const tabBarScroll = useTabBarScrollHandler();
  const tabBarHeight = useTabBarHeight();
  const params = useGlobalSearchParams<{ tag?: string | string[] }>();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  /** البند 106: الملاحظات النشطة حسب المستخدم + اللي بيتابعهم وعندهم
   *  ملاحظة من غير ستوري (خلية لوحدها في الصف) */
  const [notesByUser, setNotesByUser] = useState<Record<string, ProfileNote>>({});
  const [noteOnlyUsers, setNoteOnlyUsers] = useState<
    { userId: string; avatar: string | null; name: string }[]
  >([]);
  /** محرر الملاحظة بتاعتي (إنشاء/تعديل/حذف) */
  const [noteEditorOpen, setNoteEditorOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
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
    // البند 106: الملاحظات — للي بيتابعهم + أنا (RLS بيفلتر لوحده
    // للي مسموح أشوفهم)؛ اللي عنده ملاحظة من غير ستوري بيظهر خلية
    // لوحدها في الصف (زي انستجرام).
    const following = await fetchFollowing(profile.id);
    const noteUserIds = [
      ...new Set([
        ...groups.map((g) => g.userId),
        ...following.map((f) => f.user_id),
        profile.id,
      ]),
    ];
    const notes = await fetchNotesForUsers(noteUserIds);
    const noteMap: Record<string, ProfileNote> = {};
    for (const n of notes) noteMap[n.user_id] = n;
    setNotesByUser(noteMap);
    const groupIds = new Set(groups.map((g) => g.userId));
    const only = await Promise.all(
      following
        .filter((f) => noteMap[f.user_id] && !groupIds.has(f.user_id))
        .map(async (f) => ({
          userId: f.user_id,
          avatar: await avatarSignedUrl(f.avatar_url),
          name: f.shown_name,
        })),
    );
    setNoteOnlyUsers(only);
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

  type FeedCache = { posts: Post[] };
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
            await writeTabCache(feedCacheKey, {
              posts: rows,
            });
          }
        }
      } finally {
        if (isDefault) feedLoadingRef.current = false;
      }
    },
    [feedCacheKey],
  );

  // استرجاع كاش الفيد: البوستات المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!profile || !feedCacheKey) return;
    let live = true;
    readTabCache<FeedCache>(feedCacheKey).then((c) => {
      if (!live || !c || feedNetworkLoadedRef.current) return;
      setFeedPosts(c.data.posts);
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
  }, [loadFeed]);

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
    }, [load, refreshStorySeen, loadFeed]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await withTimeout(
        (async () => {
          await loadFeed(undefined, filterRef.current, tagRef.current, true);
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
  }, [loadFeed, load]);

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

  // قائمة ⋮ في الهيدر — البند 41 (القسم الثاني): الورقة كانت بتخفي
  // فعلاً واحداً خلف دوسة إضافية — الزر بيروح مباشرة لخصوصية الستوري.
  const onHeaderMenu = useCallback(() => {
    router.push('/story-privacy');
  }, []);

  // ---------- البند 106: الملاحظات ----------
  const myNote = profile ? (notesByUser[profile.id] ?? null) : null;

  const openNoteEditor = useCallback(() => {
    setNoteDraft(myNote?.text ?? '');
    setNoteEditorOpen(true);
  }, [myNote?.text]);

  const saveNote = async () => {
    if (!profile || !noteDraft.trim() || noteSaving) return;
    setNoteSaving(true);
    const saved = await upsertMyNote(profile.id, noteDraft);
    setNoteSaving(false);
    if (saved) {
      setNotesByUser((prev) => ({ ...prev, [profile.id]: saved }));
      setNoteEditorOpen(false);
    } else {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  const deleteNote = async () => {
    if (!profile) return;
    setNoteSaving(true);
    const ok = await deleteMyNote(profile.id);
    setNoteSaving(false);
    if (ok) {
      setNotesByUser((prev) => {
        const next = { ...prev };
        delete next[profile.id];
        return next;
      });
      setNoteEditorOpen(false);
    } else {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  /** الدوسة على فقاعة ملاحظة حد تاني بتفتح شات معاه */
  const openNoteChat = async (userId: string) => {
    const cid = await getOrCreateConversation(userId);
    if (cid) {
      router.push({ pathname: '/chat/[id]', params: { id: cid } });
    }
  };

  if (!profile) return <Screen>{null}</Screen>;

  const name = shownNameOf(profile);
  // مجموعتي أنا (لو عندي ستوريهات) — بتظهر أول واحد في الصف
  const myGroup = storyGroups.find((g) => g.mine);

  const header = (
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
        <TouchableOpacity onPress={onHeaderMenu} hitSlop={8} style={styles.menuButton}>
          <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
        </TouchableOpacity>
        <Logo size={24} />
        <TouchableOpacity
          onPress={() => router.push('/notifications')}
          style={styles.bell}>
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
        {/* "قصتي": البند 106 — حلقة تدرّج لما يكون عندي ستوري نشط
            (بيعكس قرار «بلا برواز» القديم)، وعلامة + زي ما هي.
            الدوسة بتفتح الستوري بتاعي (وضع المالك) لو عندي ستوريهات،
            وإلا إنشاء قصة جديدة؛ والضغطة المطوّلة بتفتح محرر الملاحظة.
            فقاعة ملاحظتي فوق الصورة — الدوسة عليها بتفتح المحرر. */}
        <TouchableOpacity
          style={styles.storyItem}
          onPress={() =>
            myGroup
              ? router.push({
                  pathname: '/story-viewer',
                  params: { userId: profile.id },
                })
              : router.push('/story-new')
          }
          onLongPress={openNoteEditor}>
          {myNote ? (
            <NoteBubble text={myNote.text} onPress={openNoteEditor} />
          ) : null}
          <View>
            {myGroup ? (
              <StoryRing uri={avatar} name={name} size={72} seen={false} gradient />
            ) : (
              <Avatar uri={avatar} name={name} size={72} />
            )}
            <TouchableOpacity
              style={styles.storyPlus}
              hitSlop={8}
              onPress={() => router.push('/story-new')}>
              <Text style={{ color: colors.onPrimary, fontSize: 16, fontWeight: '700' }}>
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
              }>
              {/* البند 106: فقاعة الملاحظة فوق الصورة — الدوسة عليها
                  بتفتح شات مع صاحبها؛ والحلقة بتدرّج انستجرام للغير-مشاهَد */}
              {notesByUser[g.userId] ? (
                <NoteBubble
                  text={notesByUser[g.userId].text}
                  onPress={() => void openNoteChat(g.userId)}
                />
              ) : null}
              <StoryRing
                uri={g.avatar}
                name={g.shownName ?? g.user?.shown_name}
                size={72}
                seen={g.hasUnseen === false}
                gradient
              />
              <Text style={styles.storyLabel} numberOfLines={1}>
                {g.shownName ?? g.user?.shown_name ?? g.user?.username ?? ''}
              </Text>
            </TouchableOpacity>
          ))}
        {/* البند 106: اللي بيتابعهم وعندهم ملاحظة من غير ستوري —
            خلية لوحدها في الصف (صورة من غير حلقة + فقاعة الملاحظة) */}
        {noteOnlyUsers.map((u) => (
          <TouchableOpacity
            key={u.userId}
            style={styles.storyItem}
            onPress={() => void openNoteChat(u.userId)}>
            {notesByUser[u.userId] ? (
              <NoteBubble
                text={notesByUser[u.userId].text}
                onPress={() => void openNoteChat(u.userId)}
              />
            ) : null}
            <Avatar uri={u.avatar} name={u.name} size={72} />
            <Text style={styles.storyLabel} numberOfLines={1}>
              {u.name}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      )}

      {/* صندوق إنشاء بوست — دوسة بتفتح شاشة النشر؛ أيقونة الصورة
          بتفتح المنشئ مع منتقي الصور مفتوح أصلاً (البند 43). */}
      <TouchableOpacity
        style={styles.createBox}
        activeOpacity={0.8}
        onPress={() => router.push('/compose-post')}>
        <Avatar uri={avatar} name={name} size={40} />
        <Text style={styles.createPlaceholder}>{t('home.createPost')}</Text>
        <TouchableOpacity
          hitSlop={8}
          onPress={() =>
            router.push({ pathname: '/compose-post', params: { pick: 'photo' } })
          }>
          <Ionicons name="image-outline" size={22} color={STORY_RING_UNSEEN} />
        </TouchableOpacity>
      </TouchableOpacity>

      {/* فلتر التاج النشط — بيظهر بس لما يتفتح من هاشتاج */}
      {activeTag ? (
        <TouchableOpacity
          style={styles.tagChip}
          onPress={() => switchFilter('all')}>
          <Text style={styles.tagChipText}>#{activeTag}</Text>
          <Ionicons name="close" size={16} color={colors.onPrimary} />
        </TouchableOpacity>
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
  // البند 106: محرر الملاحظة — ورقة واحدة بتتشارك بين فرعي الويب
  // والموبايل (Modal بيترسم فوق كل حاجة مهما كان مكانه في الشجرة)
  const noteEditor = (
    <Modal
      transparent
      visible={noteEditorOpen}
      animationType="fade"
      onRequestClose={() => setNoteEditorOpen(false)}>
      <Pressable
        style={styles.sheetBackdrop}
        onPress={() => setNoteEditorOpen(false)}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <Text style={styles.sheetTitle}>{t('notes.writeTitle')}</Text>
          <Text style={styles.noteHint}>{t('notes.hint')}</Text>
          <TextInput
            value={noteDraft}
            onChangeText={(v) => setNoteDraft(v.slice(0, NOTE_MAX_CHARS))}
            placeholder={t('notes.placeholder')}
            placeholderTextColor={colors.faint}
            style={styles.noteInput}
            multiline
            maxLength={NOTE_MAX_CHARS}
            autoFocus
          />
          <Text
            style={[
              styles.noteCounter,
              noteDraft.length >= NOTE_MAX_CHARS - 5 && { color: colors.danger },
            ]}>
            {noteDraft.length}/{NOTE_MAX_CHARS}
          </Text>
          <NeonButton
            title={t('common.save')}
            onPress={() => void saveNote()}
            loading={noteSaving}
            disabled={!noteDraft.trim()}
          />
          {myNote ? (
            <TouchableOpacity
              onPress={() => void deleteNote()}
              style={styles.backBtn}>
              <Text style={{ color: colors.danger, fontWeight: '700' }}>
                {t('common.delete')}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => setNoteEditorOpen(false)}
            style={styles.backBtn}>
            <Text style={{ color: colors.muted, fontWeight: '700' }}>
              {t('common.cancel')}
            </Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );

  if (Platform.OS === 'web') {
    return (
      <Screen>
        <WebPageScroll showsVerticalScrollIndicator={false}>
          {header}
          {feedEmpty}
          {feedPosts.map((post) => renderPost({ item: post }))}
          {feedBusy && feedLoaded ? <SkeletonPost /> : null}
          <View style={{ height: 86 }} />
        </WebPageScroll>
        {noteEditor}
        <TouchableOpacity
          onPress={() => router.push('/ai-chat')}
          style={[
            styles.fab,
            ({
              position: 'fixed',
              bottom: isDesktopWeb ? 24 : 102,
              zIndex: 10,
            } as unknown as ViewStyle),
          ]}
          hitSlop={8}>
          <Ionicons name="sparkles" size={28} color={colors.onPrimary} />
        </TouchableOpacity>
      </Screen>
    );
  }

  return (
    <Screen>
      <FlatList
        data={feedPosts}
        keyExtractor={(p) => p.id}
        renderItem={renderPost}
        ListHeaderComponent={header}
        ListEmptyComponent={feedEmpty ?? undefined}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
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
        onScroll={tabBarScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: spacing.xl + tabBarHeight }}
      />
      <TouchableOpacity
        onPress={() => router.push('/ai-chat')}
        style={[styles.fab, { bottom: spacing.lg + tabBarHeight }]}
        hitSlop={8}>
        <Ionicons name="sparkles" size={28} color={colors.onPrimary} />
      </TouchableOpacity>
      {noteEditor}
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
  menuButton: { width: 40, alignItems: 'center' },
  bell: { width: 40, alignItems: 'center' },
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
  storyItem: {
    alignItems: 'center',
    width: 68,
    /* البند 106: مسافة فوق الصورة لفقاعة الملاحظة (بتتداخل مع
       أعلى الصورة شوية زي انستجرام) */
    paddingTop: 34,
  },
  storyPlus: {
    position: 'absolute',
    bottom: -2,
    end: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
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
  /** صندوق إنشاء بوست (البند 9) — حبة مملوءة مدوّرة: خلفية سطح
   *  خفيفة + نص أوضح + أيقونة الصورة باللافندر — من غير أي حد أو بوردر. */
  createBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  createPlaceholder: {
    flex: 1,
    color: colors.muted,
    fontSize: fonts.sizes.md,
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
  tagChipText: { color: colors.onPrimary, fontWeight: '700' },
  /** زر Nova AI عايم (البند 3) — فوق الشريط السفلي على الطرف */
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
    ...shadowGlow,
  },
  /** البند 106: ورقة محرر الملاحظة */
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,0,8,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopStartRadius: 22,
    borderTopEndRadius: 22,
    padding: spacing.lg,
  },
  sheetTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.sm,
  },
  noteHint: { color: colors.muted, fontSize: fonts.sizes.sm, marginBottom: spacing.md },
  noteInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingVertical: spacing.sm,
    minHeight: 64,
    textAlignVertical: 'top',
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  noteCounter: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'left',
    marginBottom: spacing.md,
  },
  backBtn: { alignItems: 'center', paddingVertical: spacing.md },
});
