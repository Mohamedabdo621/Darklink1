// DARKLINK — اكتشف (إعادة تصميم 2026-12-11)
// بحث + تبويبات محتوى + «أشخاص قد تعرفهم» + شبكة محتوى.
// نموذج واتساب: ضغطة مطوّلة على صف شخص = وضع تحديد + شريط إجراءات،
// وضغطة مطوّلة على الأفاتار = بطاقة معاينة، وضغطة مطوّلة على صورة
// في الشبكة = شيت خيارات. البحث بيتوسّع في مكانه، والشريط العلوي
// بينكمش مع السحب لتحت وبيرجع مع السحب لفوق (زي الرئيسية).
// الطبقة البصرية والتفاعلية بس — الجلب والخدمات زي ما هي.
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { Skeleton } from '../../components/Skeleton';
import { Chip } from '../../components/Chip';
import { BottomSheet } from '../../components/BottomSheet';
import { ActionBar, type ActionBarAction } from '../../components/ActionBar';
import { AvatarPreview } from '../../components/AvatarPreview';
import { FollowButton } from '../../components/FollowButton';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import type { Post, PublicProfile } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import {
  fetchDiscover,
  fetchPublicProfile,
  isPublicCode,
  searchPostsMedia,
  blockUser,
  reportUser,
  type DiscoverProfile,
} from '../../services/social';
import { fetchFollowers, fetchFollowing, postMediaUrl, toggleFollow, toggleSavePost } from '../../services/timeline';
import PostCard from '../../components/PostCard';
import { useAuth } from '../../contexts/AuthContext';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { onTabReselect } from '../../lib/tabEvents';
import { appAlert, appPrompt } from '../../lib/dialog';
import { fonts, radius, spacing } from '../../theme';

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
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me, activeIdentityId } = useAuth();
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
  // --- التفاعلات (إعادة التصميم): بحث موسّع، وضع تحديد، معاينة
  // أفاتار، شيت خيارات للصور، وشريط علوي بينكمش مع السحب ---
  const [searchActive, setSearchActive] = useState(false);
  const searchInputRef = useRef<TextInputInstance | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewUser, setPreviewUser] = useState<{
    userId: string;
    name: string | null;
    avatar: string | null;
  } | null>(null);
  const [mediaSheetPost, setMediaSheetPost] = useState<Post | null>(null);
  const [scrollY] = useState(() => new Animated.Value(0));
  const headerTranslate = useMemo(
    () => Animated.multiply(Animated.diffClamp(scrollY, 0, 56), -1),
    [scrollY],
  );
  const listRef = useRef<FlatList<any> | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef('');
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

  const onSearch = useCallback((v: string) => {
    setSearch(v);
    searchRef.current = v;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const term = v.trim();
      if (UUID_RE.test(term) || isPublicCode(term)) {
        // بحث بالمعرف الدقيق (UUID أو الكود العام A-1…): يعمل حتى لمن
        // أوقف الظهور في الاكتشاف
        const one = await fetchPublicProfile(term);
        setItems(one ? [one as DiscoverProfile] : []);
        setEnded(true);
        return;
      }
      load(0, term, true);
      if (contentTab === 'posts' || contentTab === 'media') {
        void loadContent(term);
      }
    }, 400);
  }, [load, loadContent, contentTab]);

  const switchContentTab = (tab: ContentTab) => {
    setContentTab(tab);
    // التبويب الجديد بيبدأ من فوق والشريط العلوي ظاهر
    scrollY.setValue(0);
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

  // الضغط على تبويب اكتشف وهو نشط — رجوع لأول القايمة
  useEffect(
    () =>
      onTabReselect('discover', () => {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }),
    [],
  );

  // إلغاء البحث: الكيبورد بيتقفل والكلمة بتتمسح (لو فيه كلمة) والقايمة
  // الافتراضية بترجع
  const cancelSearch = useCallback(() => {
    searchInputRef.current?.blur();
    setSearchActive(false);
    if (searchRef.current.trim() !== '') onSearch('');
  }, [onSearch]);

  // زر رجوع أندرويد: الأول بيخرج من وضع التحديد، وبعدين بيقفل البحث
  // الموسّع، وبعدين السلوك الافتراضي
  const selectionMode = selectedIds.length > 0;
  useEffect(() => {
    if (!selectionMode && !searchActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectionMode) {
        setSelectedIds([]);
        return true;
      }
      if (searchActive) {
        cancelSearch();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [selectionMode, searchActive, cancelSearch]);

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
      const wasFollowing = followingIds.has(item.id);
      setFollowingIds((prev) => {
        const next = new Set(prev);
        if (wasFollowing) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      const res = await toggleFollow(item.id);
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
    [followingIds],
  );

  // --- وضع التحديد (ضغطة مطوّلة على صف شخص — نموذج واتساب) ---
  const selectedPeople = useMemo(
    () => items.filter((it) => selectedIds.includes(it.id)),
    [items, selectedIds],
  );
  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const handleLongPressPerson = useCallback((item: DiscoverProfile) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setSelectedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
  }, []);

  const handleToggleSelectPerson = useCallback((item: DiscoverProfile) => {
    setSelectedIds((prev) =>
      prev.includes(item.id)
        ? prev.filter((id) => id !== item.id)
        : [...prev, item.id],
    );
  }, []);

  const anyNotFollowing = selectedPeople.some((p) => !followingIds.has(p.id));
  const doSelectionFollowToggle = useCallback(async () => {
    const targets = anyNotFollowing
      ? selectedPeople.filter((p) => !followingIds.has(p.id))
      : selectedPeople;
    for (const p of targets) {
      await onToggleFollow(p);
    }
    clearSelection();
  }, [selectedPeople, anyNotFollowing, followingIds, onToggleFollow, clearSelection]);

  const doSelectionShare = useCallback(async () => {
    const first = selectedPeople[0];
    if (!first) return;
    await Share.share({
      message: `${first.shown_name} (@${first.username ?? first.anonymous_alias ?? '—'}) — DARKLINK`,
    });
    clearSelection();
  }, [selectedPeople, clearSelection]);

  const doSelectionReport = useCallback(() => {
    const first = selectedPeople[0];
    if (!me || !first) return;
    appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason'),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        const ok = await reportUser(me.id, first.id, reason.trim());
        if (ok) appAlert('✓', t('userProfile.reportSent'));
        clearSelection();
      },
    );
  }, [me, selectedPeople, clearSelection, t]);

  const doSelectionBlock = useCallback(() => {
    if (!me || selectedPeople.length === 0) return;
    appAlert(t('discover.blockConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('discover.selectionBlock'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const blockedIds: string[] = [];
            for (const p of selectedPeople) {
              const ok = await blockUser(me.id, p.id);
              if (ok) blockedIds.push(p.id);
            }
            if (blockedIds.length > 0) {
              setItems((prev) => prev.filter((it) => !blockedIds.includes(it.id)));
              appAlert('✓', t('userProfile.blocked'));
            }
            clearSelection();
          })();
        },
      },
    ]);
  }, [me, selectedPeople, clearSelection, t]);

  const selectionActions: ActionBarAction[] = [
    {
      key: 'follow',
      icon: anyNotFollowing ? 'person-add-outline' : 'person-remove-outline',
      label: anyNotFollowing
        ? t('discover.selectionFollow')
        : t('discover.selectionUnfollow'),
      onPress: () => void doSelectionFollowToggle(),
    },
    {
      key: 'share',
      icon: 'share-social-outline',
      label: t('discover.selectionShare'),
      onPress: () => void doSelectionShare(),
    },
    ...(selectedPeople.length === 1
      ? [
          {
            key: 'report',
            icon: 'flag-outline',
            label: t('discover.selectionReport'),
            onPress: doSelectionReport,
          } as ActionBarAction,
        ]
      : []),
    {
      key: 'block',
      icon: 'ban-outline',
      label: t('discover.selectionBlock'),
      danger: true,
      onPress: doSelectionBlock,
    },
  ];

  // --- شيت خيارات صورة في الشبكة (ضغطة مطوّلة) ---
  const doMediaSave = useCallback(async () => {
    const p = mediaSheetPost;
    if (!p) return;
    const res = await toggleSavePost(p.id);
    if (res.ok && res.saved !== undefined) {
      const saved = res.saved;
      setContentPosts((prev) =>
        prev.map((x) => (x.id === p.id ? { ...x, saved_by_me: saved } : x)),
      );
      setExplorePosts((prev) =>
        prev.map((x) => (x.id === p.id ? { ...x, saved_by_me: saved } : x)),
      );
    }
    setMediaSheetPost(null);
  }, [mediaSheetPost]);

  const doMediaShare = useCallback(async () => {
    const p = mediaSheetPost;
    if (!p) return;
    await Share.share({
      message: `${p.shown_name}: ${p.body}\nhttps://darklinkeg.vercel.app/post/${p.id}`,
    });
    setMediaSheetPost(null);
  }, [mediaSheetPost]);

  const doMediaOpen = useCallback(() => {
    const p = mediaSheetPost;
    setMediaSheetPost(null);
    if (p) router.push({ pathname: '/post/[id]', params: { id: p.id } });
  }, [mediaSheetPost]);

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
    router.push({ pathname: '/user/[id]', params: { id: item.public_code ?? item.id } });
  };

  // حقل البحث — حبة مملية مدوّرة (من غير حدود، زي الكومبوزر في الرئيسية)
  const searchField = (
    <DiscoverSearchField
      value={search}
      onChangeText={onSearch}
      onFocus={() => setSearchActive(true)}
      inputRef={searchInputRef}
      active={searchActive}
      onCancel={cancelSearch}
    />
  );

  // الشريط العلوي العائم على الموبايل (بحث) — بينكمش مع السحب لتحت
  // وبيرجع مع السحب لفوق، وبيتبدّل بشريط التحديد في وضع التحديد
  const topBar = selectionMode ? (
    <View style={styles.topBarWrap}>
      <ActionBar
        count={selectedIds.length}
        countLabel={t('discover.selectedCount')}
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
      <View style={styles.topBarInner}>{searchField}</View>
    </Animated.View>
  );

  const listHeader = (
    <>
      {/* اقتراحات حيّة تحت البحث — صف (اسم + @username)، الدوسة
          بتفتح الملف */}
      {suggestions.length > 0 ? (
        <View style={styles.suggestBox}>
          {suggestions.map((s) => (
            <Pressable
              key={s.id}
              style={({ pressed }) => [
                styles.suggestRow,
                pressed && { opacity: 0.65 },
              ]}
              onPress={() => openProfile(s)}>
              <Avatar uri={null} name={s.shown_name} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.suggestName} numberOfLines={1}>
                  {s.shown_name}
                </Text>
                <Text style={styles.suggestHandle} numberOfLines={1}>
                  @{s.username ?? s.anonymous_alias ?? '—'}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
      {/* تبويبات نوع المحتوى */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.md, flexGrow: 0 }}
        contentContainerStyle={{ gap: spacing.sm, paddingStart: 2, paddingEnd: spacing.xl }}>
        {CONTENT_TABS.map((tab) => (
          <Chip
            key={tab.key}
            label={t(tab.label)}
            active={contentTab === tab.key}
            onPress={() => switchContentTab(tab.key)}
          />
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
      selected={selectedIds.includes(item.id)}
      selectionMode={selectionMode}
      onToggleFollow={() => void onToggleFollow(item)}
      onOpen={() => openProfile(item)}
      onLongPress={() => handleLongPressPerson(item)}
      onToggleSelect={() => handleToggleSelectPerson(item)}
      onAvatarLongPress={(avatarUrl) =>
        setPreviewUser({
          userId: item.id,
          name: item.shown_name,
          avatar: avatarUrl,
        })
      }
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

  // شبكة الوسائط: آخر صف بيتكمّل بخلايا فاضية عشان الخلايا تفضل
  // بنفس العرض (numColumns بتمدّد الخلية الأخيرة لوحدها)
  const mediaGridData = useMemo(() => {
    const rows: (Post | null)[] = [...mediaPosts];
    const rem = rows.length % 3;
    if (rem !== 0) {
      for (let i = 0; i < 3 - rem; i++) rows.push(null);
    }
    return rows;
  }, [mediaPosts]);

  const exploreSection =
    contentTab === 'all' && !query && explorePosts.length > 0 ? (
      <View style={{ marginTop: spacing.lg }}>
        <Text style={styles.sectionTitle}>{t('discover.exploreContent')}</Text>
        {explorePosts.filter((p) => p.media_path).length > 0 ? (
          <MediaGridRows
            posts={explorePosts.filter((p) => p.media_path).slice(0, 9)}
            onLongPress={(p) => setMediaSheetPost(p)}
          />
        ) : (
          explorePosts.slice(0, 5).map((p) => (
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
        )}
      </View>
    ) : null;

  const avatarPreview = (
    <AvatarPreview
      visible={previewUser !== null}
      onClose={() => setPreviewUser(null)}
      name={previewUser?.name}
      avatarUrl={previewUser?.avatar}
      userId={previewUser?.userId ?? ''}
    />
  );

  const mediaSheet = (
    <BottomSheet visible={mediaSheetPost !== null} onClose={() => setMediaSheetPost(null)}>
      <View style={styles.sheetList}>
        <SheetRow
          icon="eye-outline"
          label={t('discover.viewPost')}
          onPress={doMediaOpen}
        />
        <SheetRow
          icon={mediaSheetPost?.saved_by_me ? 'bookmark' : 'bookmark-outline'}
          label={
            mediaSheetPost?.saved_by_me
              ? t('discover.unsavePost')
              : t('discover.savePost')
          }
          onPress={() => void doMediaSave()}
        />
        <SheetRow
          icon="share-social-outline"
          label={t('discover.sharePost')}
          onPress={() => void doMediaShare()}
        />
      </View>
    </BottomSheet>
  );

  const refreshControl = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      colors={[colors.accent]}
      tintColor={colors.accent}
    />
  );
  const scrollProps = {
    onScroll: Animated.event(
      [{ nativeEvent: { contentOffset: { y: scrollY } } }],
      { useNativeDriver: true },
    ),
    scrollEventThrottle: 16,
  };

  // --- الويب: الصفحة نفسها بتسكرول (View عادية) ---
  if (Platform.OS === 'web') {
    return (
      <Screen>
        <Text style={styles.title}>{t('discover.title')}</Text>
        {searchField}
        {listHeader}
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
          <View>
            {contentLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : mediaPosts.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : (
              <MediaGridRows
                posts={mediaPosts}
                onLongPress={(p) => setMediaSheetPost(p)}
              />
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
            {ended && items.length > 0 ? (
              <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
            ) : null}
            {items.length === 0 && !loading ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : null}
            {exploreSection}
          </View>
        )}
        <View style={{ height: 96 }} />
        {avatarPreview}
        {mediaSheet}
      </Screen>
    );
  }

  // --- الموبايل: قايمة واحدة حسب التبويب + شريط علوي عائم ---
  return (
    <Screen>
      {topBar}
      {contentTab === 'posts' ? (
        <Animated.FlatList
          ref={listRef}
          data={contentPosts}
          keyExtractor={(p) => p.id}
          ListHeaderComponent={listHeader}
          renderItem={renderPostCard}
          refreshControl={refreshControl}
          {...scrollProps}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: spacing.xl, paddingTop: 64 }}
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
      ) : contentTab === 'media' ? (
        <Animated.FlatList
          ref={listRef}
          data={mediaGridData}
          keyExtractor={(p, i) => p?.id ?? `pad-${i}`}
          numColumns={3}
          columnWrapperStyle={{ gap: 2 }}
          ListHeaderComponent={listHeader}
          renderItem={({ item }) =>
            item === null ? (
              <View style={styles.mediaCell} />
            ) : (
              <MediaCell post={item} onLongPress={(p) => setMediaSheetPost(p)} />
            )
          }
          refreshControl={refreshControl}
          {...scrollProps}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: spacing.xl, paddingTop: 64 }}
          ListEmptyComponent={() =>
            contentLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: spacing.md }} />
            ) : (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            )
          }
        />
      ) : (
        <Animated.FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={listHeader}
          contentContainerStyle={{ paddingBottom: spacing.xl, paddingTop: 64 }}
          refreshControl={refreshControl}
          {...scrollProps}
          showsVerticalScrollIndicator={false}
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
              ) : ended && items.length > 0 ? (
                <Text style={styles.empty}>{t('discover.endOfResults')}</Text>
              ) : null}
              {exploreSection}
            </>
          )}
          renderItem={renderPerson}
        />
      )}
      {avatarPreview}
      {mediaSheet}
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

/** صف اكتشاف — ضغطة بتفتح الملف، وضغطة مطوّلة بتدخّل وضع التحديد،
 *  وضغطة مطوّلة على الأفاتار بتفتح بطاقة المعاينة */
function DiscoverRow({
  item,
  friend,
  following,
  selected,
  selectionMode,
  onToggleFollow,
  onOpen,
  onLongPress,
  onToggleSelect,
  onAvatarLongPress,
}: {
  item: DiscoverProfile;
  friend: boolean;
  following: boolean;
  selected: boolean;
  selectionMode: boolean;
  onToggleFollow: () => void;
  onOpen: () => void;
  onLongPress: () => void;
  onToggleSelect: () => void;
  onAvatarLongPress: (avatarUrl: string | null) => void;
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
    <Pressable
      onPress={() => (selectionMode ? onToggleSelect() : onOpen())}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.row,
        selected && { backgroundColor: colors.tint },
        pressed && { opacity: 0.75 },
      ]}>
      <TouchableOpacity
        onPress={onOpen}
        onLongPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          onAvatarLongPress(avatar);
        }}
        delayLongPress={350}
        activeOpacity={0.8}
        hitSlop={4}>
        <View>
          <Avatar uri={avatar} name={item.shown_name} size={56} />
          {selected ? (
            <View style={styles.selectedBadge}>
              <Text style={styles.selectedBadgeText}>✓</Text>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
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
        <FollowButton following={following} onPress={onToggleFollow} />
      )}
    </Pressable>
  );
}

/** خلية وسائط في شبكة الصور/الفيديوهات وقسم «اكتشف المحتوى» —
 *  ضغطة بتفتح المنشور، وضغطة مطوّلة بتفتح شيت الخيارات */
function MediaCell({
  post,
  onLongPress,
}: {
  post: Post;
  onLongPress?: (post: Post) => void;
}) {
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
      activeOpacity={0.85}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
      onLongPress={() => {
        if (!onLongPress) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onLongPress(post);
      }}
      delayLongPress={350}>
      {url ? (
        <Image source={{ uri: url }} style={styles.mediaImg} contentFit="cover" />
      ) : (
        <View style={[styles.mediaImg, { backgroundColor: colors.surfaceLight }]} />
      )}
      {post.media_type === 'video' ? (
        <Text style={styles.mediaVideoMark}>▶</Text>
      ) : null}
    </TouchableOpacity>
  );
}

/** شبكة صور 3 أعمدة بفجوات 2px — صفوف متقطّعة (آخر صف بيتكمّل
 *  بخلايا فاضية عشان العرض يفضل مظبوط) */
function MediaGridRows({
  posts,
  onLongPress,
}: {
  posts: Post[];
  onLongPress?: (post: Post) => void;
}) {
  const rows = chunk(posts, 3);
  return (
    <View style={{ gap: 2 }}>
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 2 }}>
          {row.map((p) => (
            <MediaCell key={p.id} post={p} onLongPress={onLongPress} />
          ))}
          {row.length < 3
            ? Array.from({ length: 3 - row.length }).map((_, j) => (
                <View key={`pad-${j}`} style={{ flex: 1, aspectRatio: 1 }} />
              ))
            : null}
        </View>
      ))}
    </View>
  );
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** صف في شيت الخيارات — أيقونة + نص، 48px على الأقل */
function SheetRow({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [sheetRowStyles.row, pressed && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={22} color={colors.text} />
      <Text style={[sheetRowStyles.label, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const sheetRowStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingVertical: spacing.sm,
  },
  label: {
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
  },
});

/** حقل بحث — حبة مملية مدوّرة (من غير حدود) + أيقونة بحث + زر مسح
 *  + زر إلغاء لما البحث يكون موسّع */
function DiscoverSearchField({
  value,
  onChangeText,
  onFocus,
  inputRef,
  active,
  onCancel,
}: {
  value: string;
  onChangeText: (v: string) => void;
  onFocus: () => void;
  inputRef: React.RefObject<TextInputInstance | null>;
  active: boolean;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[searchFieldStyles.bar, { backgroundColor: colors.surface }]}>
      <Ionicons name="search-outline" size={20} color={colors.muted} />
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        onFocus={onFocus}
        placeholder={t('discover.searchPlaceholder')}
        placeholderTextColor={colors.faint}
        selectionColor={colors.primaryBright}
        cursorColor={colors.primaryBright}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[searchFieldStyles.input, { color: colors.text }]}
      />
      {value.length > 0 ? (
        <TouchableOpacity
          onPress={() => onChangeText('')}
          hitSlop={8}
          style={searchFieldStyles.clearBtn}
          accessibilityLabel="clear search">
          <Ionicons name="close-circle" size={20} color={colors.muted} />
        </TouchableOpacity>
      ) : null}
      {active ? (
        <TouchableOpacity onPress={onCancel} hitSlop={8} style={searchFieldStyles.cancelBtn}>
          <Text style={[searchFieldStyles.cancelText, { color: colors.primaryBright }]}>
            {t('common.cancel')}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const searchFieldStyles = StyleSheet.create({
  bar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 40,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
  },
  input: {
    flex: 1,
    height: 40,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
    paddingVertical: 0,
  },
  clearBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  cancelText: {
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
    fontFamily: fonts.family.arabic,
  },
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** الشريط العلوي العائم على الموبايل (بحث) — أو شريط التحديد
   *  لما وضع التحديد شغال. فوق القايمة، والخلفية بلور عشان موجات
   *  الخلفية تبان من وراه. */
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
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    marginVertical: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    marginBottom: spacing.sm,
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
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
    minHeight: 44,
    paddingVertical: spacing.sm,
  },
  suggestName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
  suggestHandle: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
  },
  /** صف شخص — فاصل شعري بس، من غير كرت/حدود؛ المحدد بياخد
   *  خلفية tint مدوّرة */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.sm,
    marginHorizontal: -spacing.sm,
    borderRadius: radius.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  rowName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    lineHeight: fonts.lineHeights.name,
  },
  rowHandle: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
  },
  rowBio: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
    lineHeight: fonts.lineHeights.meta,
  },
  mutualText: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
    fontFamily: fonts.family.arabic,
  },
  followersText: {
    color: colors.faint,
    fontSize: fonts.sizes.xs,
    fontFamily: fonts.family.arabic,
  },
  /** علامة ✓ على الأفاتار لما الصف يتحدد (نموذج واتساب) */
  selectedBadge: {
    position: 'absolute',
    bottom: 0,
    end: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedBadgeText: {
    color: colors.onPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  /** شارة «أصدقاء ✓» خضرا (حالة دلالية، مش لون تمييز) — بدل زر المتابعة */
  friendBadge: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  friendBadgeText: {
    color: '#22c55e',
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    fontFamily: fonts.family.arabic,
  },
  /** خلية وسائط — 3 أعمدة بفجوات 2px وزوايا 12 */
  mediaCell: {
    flex: 1,
    aspectRatio: 1,
    overflow: 'hidden',
    borderRadius: 12,
    marginBottom: 2,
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
  sheetList: { paddingBottom: spacing.sm },
});
