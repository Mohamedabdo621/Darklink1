import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { TabSwipe } from '../../components/TabSwipe';
import { useTranslation } from 'react-i18next';
import { Chip, GlowCard, Logo, NeonButton, Screen } from '../../components/ui';
import { Skeleton, SkeletonPost } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import PostCard from '../../components/PostCard';
import {
  WebPageScroll,
  useWebWindowScrollEndReached,
} from '../../components/WebPageScroll';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fetchTimeline } from '../../services/timeline';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { supabase } from '../../lib/supabase';
import { shownNameOf, type Post, type PublicProfile, type Story, type Wallet } from '../../lib/types';
import { checkAchievements } from '../../services/achievements';
import {
  claimDailyReward,
  fetchDailyStatus,
  type DailyStatus,
} from '../../services/features';
import { fetchStories } from '../../services/stories';
import { avatarSignedUrl } from '../../services/profile';
import { fetchPublicProfile } from '../../services/social';
import { fetchUnreadNotifications } from '../../services/notifications';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { fonts, radius, spacing, textGlow } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
interface StoryGroup {
  userId: string;
  user: PublicProfile | null;
  avatar: string | null;
  count: number;
  mine: boolean;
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
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [daily, setDaily] = useState<DailyStatus | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  /** أول تحميل اكتمل؟ — قبلها مفيش أي رقم/حالة بتتعرض (لا "0 جواهر" ولا
   *  "استلمت ✓" كاذبة): هياكل بس. بعد أول تحميل البيانات القديمة بتفضل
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
    wallet: Wallet | null;
    avatar: string | null;
    unreadNotifs: number;
    daily: DailyStatus | null;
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
      setWallet(c.data.wallet);
      setAvatar(c.data.avatar);
      setUnreadNotifs(c.data.unreadNotifs);
      setDaily(c.data.daily);
      setStoryGroups(c.data.storyGroups);
      lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  const load = useCallback(async (force = false) => {
    if (!profile) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    const { data } = await supabase
      .from('wallets')
      .select('*')
      .eq('user_id', profile.id)
      .single();
    const walletData = (data as Wallet | null) ?? null;
    if (walletData) setWallet(walletData);
    const avatarUrl = await avatarSignedUrl(profile.avatar_url);
    setAvatar(avatarUrl);
    const unread = await fetchUnreadNotifications(profile.id);
    setUnreadNotifs(unread);
    const dailyStatus = await fetchDailyStatus();
    setDaily(dailyStatus);
    // الستوري: تجميع حسب المستخدم
    const stories = await fetchStories();
    const byUser = new Map<string, Story[]>();
    for (const s of stories) {
      const arr = byUser.get(s.user_id) ?? [];
      arr.push(s);
      byUser.set(s.user_id, arr);
    }
    const groups: StoryGroup[] = [];
    for (const [uid, arr] of byUser) {
      // لقطة الكاتب المجمّدة من صف الستوري نفسه (لو هجرة الهوية
      // المجهولة أضافت shown_name/author_avatar_url) بتتفضّل على الحلّ
      // الحي من الملف — وإلا السلوك القديم (fetchPublicProfile) زي ما هو.
      const snap = arr[0];
      const snapName = snap?.shown_name ?? null;
      const snapAvatar = snap?.author_avatar_url ?? null;
      const own = isMyIdentityId(uid);
      const pub = own || snapName ? null : await fetchPublicProfile(uid);
      groups.push({
        userId: uid,
        user: pub,
        // ستوري شبح: مفيش صورة حقيقية — الأفاتار المولّد من الاسم
        // المجمّد (Avatar بيرسم أول حرفين من shownName).
        avatar:
          snap?.identity_scope === 'ghost'
            ? null
            : await avatarSignedUrl(
                own ? profile.avatar_url : (snapAvatar ?? pub?.avatar_url ?? null),
              ),
        count: arr.length,
        mine: own,
        shownName: snapName ?? pub?.shown_name ?? null,
      });
    }
    groups.sort((a, b) => Number(b.mine) - Number(a.mine));
    setStoryGroups(groups);
    // إنجازات جديدة؟
    const fresh = await checkAchievements();
    if (fresh.length) {
      appAlert(
        t('achievements.unlocked'),
        fresh.map((k) => '• ' + t(`achievements.${k}`)).join('\n'),
      );
    }
    setFirstLoaded(true);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) {
      await writeTabCache(cacheKey, {
        wallet: walletData,
        avatar: avatarUrl,
        unreadNotifs: unread,
        daily: dailyStatus,
        storyGroups: groups,
      } satisfies HomeCache);
    }
    } finally {
      loadingRef.current = false;
    }
  }, [profile, t, cacheKey, isMyIdentityId]);

  const onClaim = async () => {
    setClaiming(true);
    const res = await claimDailyReward();
    setClaiming(false);
    if (res?.claimed) {
      appAlert(
        t('home.dailyTitle'),
        `${t('home.dailyGot')} ${res.amount} 💎 — ${res.streak} ${t('home.streakDays')}`,
      );
      load(true);
    }
  };

  // جلب مسبق: الشاشة دي بتتركّب على البارد والفيديو الافتتاحي لسه
  // شغال (~2.2 ثانية) — فالجلب بيبدأ ورا الفيديو والبيانات بتكون
  // جاهزة (أو شبه جاهزة) لما يخلص. حارس التحميل المتزامن بيمنع
  // ازدواج مع useFocusEffect اللي بيضرب هو كمان عند التركيب.
  useEffect(() => {
    void load();
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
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
  useEffect(() => {
    if (Platform.OS !== 'web') return;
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
          <View style={{ width: 40 }} />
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
              <Avatar uri={avatar} name={name} size={72} />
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
                <Avatar uri={g.avatar} name={g.shownName ?? g.user?.shown_name} size={72} />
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
            <View style={{ gap: 6, alignItems: 'flex-end' }}>
              <Chip
                label={
                  profile.identity_mode === 'ghost'
                    ? `🕶 ${t('common.anonymous')}`
                    : `🌐 ${t('common.public')}`
                }
              />
              {profile.is_vip ? <Chip label="👑 VIP" gold /> : null}
            </View>
          </View>
        </GlowCard>

        <GlowCard style={styles.walletCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="diamond" size={15} color={colors.accent} />
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
              {t('home.balance')}
            </Text>
          </View>
          {!firstLoaded ? (
            <Skeleton width="45%" height={34} borderRadius={8} style={{ marginTop: 8 }} />
          ) : (
            <Text style={styles.balance}>
              {wallet?.balance ?? 0}{' '}
              <Text style={{ fontSize: fonts.sizes.md, color: colors.accent }}>
                {t('common.gems')}
              </Text>
            </Text>
          )}
        </GlowCard>

        {/* المكافأة اليومية — تحذير: daily بيبدأ null، والنص القديم كان
            بيعتبر أي قيمة غير claimable = "استلمت ✓"، فأثناء التحميل
            أو لو الـ RPC فشل كانت البطاقة بتقول "استلمت" من غير ما
            يتستلم حاجة (ده سبب اختلاف الفاتح/الغامق: لقطة قبل وبعد
            اكتمال الجلب، مش بيانات مختلفة حسب الثيم — الـ RPC خادمي
            وملوش أي علاقة بالثيم). دلوقتي: هيكل أثناء التحميل، ولو
            الجلب فشل بعد التحميل بتظهر "تعذّر التحميل" مع إعادة محاولة،
            ومفيش حكم "استلمت" إلا لما daily_status يرجع claimable=false. */}
        <GlowCard style={styles.walletCard}>
          {!firstLoaded ? (
            <View style={{ gap: 10 }}>
              <Skeleton width="60%" height={16} borderRadius={8} />
              <Skeleton width="40%" height={14} borderRadius={7} />
            </View>
          ) : daily === null ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Ionicons name="gift-outline" size={30} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold }}>
                  {t('home.dailyTitle')}
                </Text>
                <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 }}>
                  تعذّر تحميل الحالة — دوس لإعادة المحاولة
                </Text>
              </View>
              <TouchableOpacity onPress={() => void load(true)} hitSlop={8}>
                <Ionicons name="refresh-outline" size={24} color={colors.primaryBright} />
              </TouchableOpacity>
            </View>
          ) : (
            <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Ionicons name="gift-outline" size={30} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold }}>
                {t('home.dailyTitle')}
              </Text>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 }}>
                {daily && daily.streak > 0
                  ? `🔥 ${daily.streak} ${t('home.streakDays')} — `
                  : ''}
                {daily?.claimable
                  ? `+${daily.next_amount} 💎`
                  : t('home.dailyClaimed')}
              </Text>
            </View>
          </View>
          {daily?.claimable ? (
            <View style={{ marginTop: spacing.md }}>
              <NeonButton
                title={t('home.dailyClaim')}
                onPress={onClaim}
                loading={claiming}
              />
            </View>
          ) : null}
            </>
          )}
        </GlowCard>

        <Text style={styles.sectionTitle}>{t('home.shortcuts')}</Text>
        <View style={styles.grid}>
          <Shortcut
            icon="compass"
            label={t('tabs.discover')}
            onPress={() => router.push('/(tabs)/discover')}
          />
          <Shortcut
            icon="chatbubbles"
            label={t('tabs.chats')}
            onPress={() => router.push('/(tabs)/chats')}
          />
          <Shortcut
            icon="pencil"
            label={t('home.editProfile')}
            onPress={() => router.push('/edit-profile')}
          />
          <Shortcut
            icon="settings"
            label={t('home.settings')}
            onPress={() => router.push('/settings')}
          />
          <Shortcut
            icon="person"
            label={t('tabs.profile')}
            onPress={() => router.push('/(tabs)/profile')}
          />
          <Shortcut
            icon="trophy"
            label={t('home.leaderboard')}
            onPress={() => router.push('/leaderboard')}
          />
          <Shortcut
            icon="sparkles"
            label={t('ai.title')}
            onPress={() => router.push('/ai-chat')}
          />
        </View>
        {Platform.OS === 'web' ? (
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
        ) : null}
        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
        <View style={{ height: Platform.OS === 'web' ? 86 : 0 }} />
      </WebPageScroll>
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
  avatar: { width: 56, height: 56, borderRadius: 28 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  name: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  walletCard: { marginBottom: spacing.lg },
  balance: {
    color: colors.text,
    fontSize: fonts.sizes.hero,
    fontWeight: fonts.weights.black,
    marginTop: 4,
    ...textGlow,
  },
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
    borderWidth: 1,
    borderColor: colors.glassBorder,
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
});
