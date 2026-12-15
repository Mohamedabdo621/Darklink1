import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { GlowCard, Logo, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { StoryRing } from '../../components/StoryRing';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline } from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import { shownNameOf, type Post, type PublicProfile, type Story } from '../../lib/types';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import { GlassIconChip } from '../../components/GlassIconButton';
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
import { fonts, radius, spacing } from '../../theme';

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
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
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
    const avatarUrl = await avatarSignedUrl(profile.avatar_url);
    setAvatar(avatarUrl);
    const unread = await fetchUnreadNotifications(profile.id);
    setUnreadNotifs(unread);
    setMyLevel(await fetchMyLevel());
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

  useFocusEffect(
    useCallback(() => {
      load();
      void refreshStorySeen();
    }, [load, refreshStorySeen]),
  );

  // فيد المجتمع على الرئيسية — ويب بس: الرئيسية بقت صفحة طويلة واحدة
  // (تحية → مكافأة يومية → اختصارات → الذكاء الاصطناعي → منشورات
  // المجتمع) بتحميل لا نهائي على سكرول الصفحة. على الموبايل مفيش أي
  // تغيير: المنشورات بتفضل في شاشة «المجتمع» بس.
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const feedLoadingRef = useRef(false);
  const loadFeed = useCallback(async (before?: string) => {
    if (feedLoadingRef.current) return;
    feedLoadingRef.current = true;
    setFeedBusy(true);
    try {
      const rows = await fetchTimeline(before, 'all', null);
      if (rows.length < 20) setFeedDone(true);
      setFeedPosts((prev) => (before ? [...prev, ...rows] : rows));
      setFeedLoaded(true);
    } finally {
      setFeedBusy(false);
      feedLoadingRef.current = false;
    }
  }, []);
  // الرئيسية هي التايم لاين (معتمد 2026-12-15): الفيد بيتحمّل ويتعرض
  // على الموبايل والويب زي بعض — نفس الجلب الحالي، عرض بس.
  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (feedDone || feedBusy || feedPosts.length === 0) return;
      void loadFeed(feedPosts[feedPosts.length - 1]?.created_at);
    }, [feedDone, feedBusy, feedPosts, loadFeed]),
    Platform.OS === 'web',
  );

  if (!profile) return <Screen>{null}</Screen>;

  const name = shownNameOf(profile);
  // مجموعتي أنا (لو عندي ستوريهات) — بتظهر أول واحد في الصف
  const myGroup = storyGroups.find((g) => g.mine);

  return (
    <TabSwipe current="home">
      <Screen>
      <WebPageScroll showsVerticalScrollIndicator={false}>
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
          <TouchableOpacity
            onPress={() => router.push('/compose-post')}
            style={styles.bell}
            accessibilityLabel="compose">
            <Ionicons name="add-outline" size={28} color={colors.text} />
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

        <GlowCard style={styles.identityCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Avatar uri={avatar} name={name} size={68} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
                {t('home.welcome')}
              </Text>
              <Text style={styles.name}>{name}</Text>
              <Text style={{ color: colors.faint, fontSize: fonts.sizes.xs }}>
                @{profile.anonymous_alias}
              </Text>
            </View>
          </View>
        </GlowCard>

        {/* شريط المستوى — الضغط عليه يودي للبروفايل */}
        {myLevel ? (
          <TouchableOpacity
            onPress={() => router.push('/(tabs)/profile')}
            style={styles.levelBar}
            activeOpacity={0.8}>
            <View style={styles.levelBarRow}>
              <GlassIconChip name="star-outline" size={14} color={colors.gold} />
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md }}>
                {t('level.level')} {myLevel.level}
              </Text>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
                {myLevel.xp} {t('level.xp')}
                {myLevel.next_at
                  ? ` • ${t('level.nextAt', { at: myLevel.next_at })}`
                  : ` • ${t('level.max')}`}
              </Text>
            </View>
            {myLevel.next_at ? (
              <View style={styles.levelBarBg}>
                <View
                  style={[
                    styles.levelBarFill,
                    {
                      width: `${Math.min(100, Math.round((myLevel.xp / myLevel.next_at) * 100))}%`,
                    },
                  ]}
                />
              </View>
            ) : null}
          </TouchableOpacity>
        ) : null}

        <Text style={styles.sectionTitle}>{t('home.shortcuts')}</Text>
        <View style={styles.grid}>
          <Shortcut
            icon="people-outline"
            label={t('tabs.timeline')}
            onPress={() => router.push('/(tabs)/timeline')}
          />
          <Shortcut
            icon="paper-plane-outline"
            label={t('tabs.chats')}
            onPress={() => router.push('/(tabs)/chats')}
          />
          <Shortcut
            icon="pencil-outline"
            label={t('home.editProfile')}
            onPress={() => router.push('/edit-profile')}
          />
          <Shortcut
            icon="settings-outline"
            label={t('home.settings')}
            onPress={() => router.push('/settings')}
          />
          <Shortcut
            icon="person-outline"
            label={t('tabs.profile')}
            onPress={() => router.push('/(tabs)/profile')}
          />
          <Shortcut
            icon="search-outline"
            label={t('tabs.discover')}
            onPress={() => router.push('/(tabs)/discover')}
          />
        </View>
        <View style={{ marginTop: spacing.xl }}>
            <Text style={styles.sectionTitle}>{t('timeline.title')}</Text>
            {!feedLoaded ? (
              <>
                <SkeletonPost />
                <SkeletonPost />
              </>
            ) : (
              feedPosts.map((post) => (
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
              ))
            )}
            {feedBusy && feedLoaded ? <SkeletonPost /> : null}
          </View>
        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
        <View style={{ height: 96 }} />
      </WebPageScroll>
      {/* Nova عايمة في الرئيسية فقط (معتمد 2026-12-15) */}
      <TouchableOpacity
        onPress={() => router.push('/ai-chat')}
        style={styles.novaFab}
        accessibilityLabel="Nova">
        <Ionicons name="sparkles-outline" size={26} color={colors.onPrimary} />
      </TouchableOpacity>
    </Screen>
    </TabSwipe>
  );
}

function Shortcut({
  icon,
  label,
  onPress,
}: {
  icon: string;
  label: string;
  onPress: () => void;
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // بلاطة زجاجية واحدة (نفس نظام GlowCard): BlurView فوق خلفية شفافة،
  // من غير أي ظل/elevation — الـ elevation مع خلفية شفافة على أندرويد
  // كان بيرسم مستطيل صلب (مربعات بيضاء في الفاتح / غامقة في الداكن).
  return (
    <TouchableOpacity onPress={onPress} style={styles.shortcut}>
      <BlurView
        intensity={resolved === 'light' ? 20 : 32}
        tint={resolved === 'light' ? 'light' : 'dark'}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.shortcutContent}>
        <Ionicons name={icon as never} size={28} color={colors.primaryBright} />
        <Text style={styles.shortcutLabel}>{label}</Text>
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
  identityCard: { marginBottom: spacing.md },
  levelBar: { marginBottom: spacing.md },
  levelBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  levelBarBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceLight,
    overflow: 'hidden',
    marginTop: spacing.xs,
  },
  levelBarFill: { height: '100%', backgroundColor: colors.gold, borderRadius: 3 },
  avatar: { width: 56, height: 56, borderRadius: 28 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  shortcut: {
    width: '30%',
    backgroundColor: colors.glass,
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    overflow: 'hidden',
  },
  shortcutContent: {
    position: 'relative',
    alignItems: 'center',
    gap: spacing.sm,
  },
  shortcutLabel: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.medium },
  novaFab: {
    position: 'absolute',
    bottom: 92,
    start: spacing.lg,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 6,
  },
});
