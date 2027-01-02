import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, Platform, RefreshControl, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { deferFocusWork } from '../../lib/tabs/deferFocusWork';
import { TabSwipe } from '../../components/TabSwipe';
import { TabBarScrollView } from '../../lib/tabs/tabBarScroll';
import { useTranslation } from 'react-i18next';
import { Chip, RetryState, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { CircularAvatarViewer } from '../../components/CircularAvatarViewer';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { useFollowRequestsCount } from '../../lib/badges/useFollowRequestsCount';
import { inviteLink as buildInviteLink } from '../../lib/links';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  isEmptyTabCacheData,
  readTabCache,
  writeTabCache,
} from '../../lib/tabs/tabCache';
import { fonts, spacing, withAlpha } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function ProfileTab() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId, loading: authLoading, profileError, refreshProfile } = useAuth();
  const followRequestsCount = useFollowRequestsCount();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [avatarViewerOpen, setAvatarViewerOpen] = useState(false);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  /** عدّادات المتابعة — بتيجي من get_public_profile (null لحد ما الهجرة تتطبق) */
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  /** المستوى والنقاط — اتنقل عرضه من الرئيسية للبروفايل (نفس الدالة) */
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
  /** عدد منشوراتي من نفس جلب «mine» الحالي (سقفه 20 من الخدمة) */
  const [myPostsCount, setMyPostsCount] = useState<number | null>(null);
  /** حالة «منشوراتي» بصدق: الفراغ ما يتقالش غير بعد نجاح جلب مؤكد
   *  في الجلسة دي؛ الكاش المعروض يفضل ظاهر لو الشبكة فشلت، ومعاه
   *  خطأ وإعادة محاولة بدل ما يختفي أو يتغطى بفراغ كاذب */
  const [postsState, setPostsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const postsConfirmedRef = useRef(false);
  /** تبويب المحفوظة — بروفايلي بس */
  const [profileTab, setProfileTab] = useState<'mine' | 'saved'>('mine');
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [savedState, setSavedState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [savedHasMore, setSavedHasMore] = useState(false);
  /** «المزيد» لمنشوراتي + سحب للتحديث — زي المحفوظة بالظبط */
  const [myHasMore, setMyHasMore] = useState(false);
  const [myLoadingMore, setMyLoadingMore] = useState(false);
  const myLoadingMoreRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const savedLoadingRef = useRef(false);
  const savedLoadedRef = useRef(false);

  const loadSaved = useCallback(async (more = false) => {
    if (savedLoadingRef.current) return;
    savedLoadingRef.current = true;
    if (!more) setSavedState((s) => (s === 'ready' ? s : 'loading'));
    try {
      const before = more ? savedPosts[savedPosts.length - 1]?.created_at : undefined;
      const rows = await fetchTimeline(before, 'saved');
      setSavedPosts((prev) => {
        if (!more) return rows;
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...rows.filter((x) => !seen.has(x.id))];
      });
      setSavedHasMore(rows.length >= 20);
      setSavedState('ready');
      savedLoadedRef.current = true;
    } catch {
      setSavedState((s) => (s === 'ready' ? s : 'error'));
    } finally {
      savedLoadingRef.current = false;
    }
  }, [savedPosts]);

  // كود الدعوة هو الكود العام للحساب (A-1…) — من غير مكافآت:
  // رابط الدعوة بيفتح التسجيل بس، ومفيش ربط أكواد ولا جواهر.
  const inviteCode = profile?.public_code ?? '';
  const inviteLink = buildInviteLink(inviteCode);

  const shareInvite = async () => {
    if (!inviteCode) return;
    await Share.share({
      message: t('referral.shareText', { code: inviteCode, link: inviteLink }),
    });
  };

  /** قائمة ⋮ العلوية — الشكل زي ما هو (appAlert)، المحتوى بس اتغيّر
   *  بطلب Alex: طلبات المتابعة بعدّادها + مين زار + لوحة الإدارة
   *  (للأدمن بس) + الإعدادات. بلا تعديل/ادعُ/بوستر (موجودين بره)
   *  وبلا صف إلغاء — بتقفل بلمس بره أو سحب لتحت. */
  const onTopMenu = () => {
    const items: AppDialogButton[] = [
      {
        text:
          followRequestsCount > 0
            ? `${t('privacy.followRequests')} (${followRequestsCount})`
            : t('privacy.followRequests'),
        onPress: () => router.push('/follow-requests'),
      },
      { text: t('visitors.title'), onPress: () => router.push('/profile-visitors') },
    ];
    if (profile?.is_admin) {
      items.push({ text: t('admin.title'), onPress: () => router.push('/admin') });
    }
    items.push({ text: t('profile.settings'), onPress: () => router.push('/settings') });
    appAlert(t('profile.options'), undefined, items);
  };

  // كاش أولي + خنق إعادة الجلب زي باقي التبويبات: التنقل رايح
  // جاي ما يعيدش تحميل البروفايل من الشبكة كل تركيز، وأول فتح
  // بعد التشغيل يعرض المحفوظ فورًا والتحديث ييجي في الخلفية.
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  /** مرايا المعروض — نتيجة فاضية/متدهورة متمسحش اللي ظاهر */
  const avatarRef = useRef<string | null>(null);
  const myLevelRef = useRef<MyLevel | null>(null);
  const myPostsRef = useRef<Post[]>([]);
  const followersCountRef = useRef<number | null>(null);
  const followingCountRef = useRef<number | null>(null);
  useEffect(() => { avatarRef.current = avatar; }, [avatar]);
  useEffect(() => { myPostsRef.current = myPosts; }, [myPosts]);
  useEffect(() => { myLevelRef.current = myLevel; }, [myLevel]);
  useEffect(() => { followersCountRef.current = followersCount; }, [followersCount]);
  useEffect(() => { followingCountRef.current = followingCount; }, [followingCount]);
  type ProfileCache = {
    avatar: string | null;
    myPosts: Post[];
    myPostsCount: number;
    followersCount: number | null;
    followingCount: number | null;
    myLevel: MyLevel | null;
  };
  const cacheKey = profile ? `tabcache:profile:${profile.id}` : null;

  useEffect(() => {
    if (!profile || !cacheKey) return;
    let live = true;
    readTabCache<ProfileCache>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setAvatar(c.data.avatar);
      setMyPosts(c.data.myPosts ?? []);
      setMyHasMore((c.data.myPosts ?? []).length >= 20);
      setMyPostsCount(c.data.myPostsCount ?? null);
      setFollowersCount(c.data.followersCount ?? null);
      setFollowingCount(c.data.followingCount ?? null);
      setMyLevel(c.data.myLevel ?? null);
      // كاش فاضي ميختمش طزاجة — التحميل الجاي لازم يحصل فعلًا
      if (!isEmptyTabCacheData(c.data)) lastLoadRef.current = c.savedAt;
    });
    return () => {
      live = false;
    };
  }, [profile, cacheKey]);

  // الصورة دايمًا من أحدث مسار في البروفايل (تعديل الصورة
  // يظهر فورًا حتى لو باقي البيانات لسه في مهلة الكاش)
  useEffect(() => {
    let live = true;
    avatarSignedUrl(profile?.avatar_url ?? null).then((url) => {
      if (live && url) setAvatar(url);
    });
    return () => {
      live = false;
    };
  }, [profile?.avatar_url]);

  const load = useCallback(async (force = false) => {
    if (!profile || loadingRef.current) return;
    // إعادة المحاولة الصريحة تتجاوز خنق الكاش؛ ومنشورات لسه غير
    // مؤكدة (كاش فاضي/قديم) ما تتسابش معلّقة على «بيتحمّل» للأبد
    if (!force && postsConfirmedRef.current && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    // بدء محاولة جديدة يمسح خطأ قديم: مؤكد قبل كده يفضل ready
    // (المعروض ثابت)، وغير المؤكد يرجع loading
    setPostsState(
      postsConfirmedRef.current && myPostsRef.current.length > 0 ? 'ready' : 'loading',
    );
    try {
      const [avatarUrl, mine, level, pub] = await Promise.all([
        avatarSignedUrl(profile.avatar_url),
        fetchTimeline(undefined, 'mine'),
        fetchMyLevel(),
        fetchPublicProfile(profile.id),
      ]);
      // أجزاء متدهورة متغطيش المعروض ولا المحفوظ: ملف/مستوى null
      // وله نسخة معروضة، أو رابط صورة فشل (null رغم وجود صورة) —
      // دي غير مؤكدة. أما بوستاتي الفاضية بعد نجاح الجلب ففراغ
      // مؤكد بيتطبق عادي (الفشل بيرمي وبيقع في catch)
      const shownAvatar =
        avatarUrl ?? (profile.avatar_url ? avatarRef.current : null);
      const shownLevel = level ?? myLevelRef.current;
      const followers = pub?.followers_count ?? followersCountRef.current;
      const following = pub?.following_count ?? followingCountRef.current;
      const degraded =
        (!pub && followersCountRef.current !== null) ||
        (!level && myLevelRef.current !== null);
      setAvatar(shownAvatar);
      // كل اللي رجع من الخدمة (سقفها 20) — مش أول 3 بس
      setMyPosts(mine);
      setMyHasMore(mine.length >= 20);
      postsConfirmedRef.current = true;
      setPostsState('ready');
      setMyPostsCount(mine.length);
      setMyLevel(shownLevel);
      if (pub) {
        setFollowersCount(followers);
        setFollowingCount(following);
      }
      if (!degraded) {
        // نجاح مؤكد بس هو اللي يختم طزاجة/networkLoaded ويكتب كاش
        lastLoadRef.current = Date.now();
        networkLoadedRef.current = true;
        if (cacheKey) {
          await writeTabCache(
            cacheKey,
            {
              avatar: shownAvatar,
              myPosts: mine,
              myPostsCount: mine.length,
              followersCount: followers,
              followingCount: following,
              myLevel: shownLevel,
            } satisfies ProfileCache,
            { allowEmpty: true },
          );
        }
      }
    } catch {
      // فشل التحميل — المعروض والمحفوظ زي ما هما، بلا أي ختم؛
      // وحالة المنشورات خطأ صريح (مش فراغ) لحد نجاح مؤكد
      setPostsState('error');
    } finally {
      loadingRef.current = false;
    }
  }, [profile, cacheKey]);

  useFocusEffect(
    useCallback(() => deferFocusWork(() => void load()), [load]),
  );

  /** صفحة تالية من منشوراتي بنفس مؤشر المحفوظة (آخر منشور معروض).
   *  الفشل يسيب المعروض وزر «المزيد» زي ما هم لإعادة المحاولة. */
  const loadMoreMine = useCallback(async () => {
    if (myLoadingMoreRef.current || loadingRef.current) return;
    const last = myPostsRef.current[myPostsRef.current.length - 1];
    if (!last) return;
    myLoadingMoreRef.current = true;
    setMyLoadingMore(true);
    try {
      const rows = await fetchTimeline(last.created_at, 'mine');
      setMyPosts((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...rows.filter((x) => !seen.has(x.id))];
      });
      setMyHasMore(rows.length >= 20);
    } catch {
      // المعروض يفضل، والزر يفضل لإعادة المحاولة
    } finally {
      myLoadingMoreRef.current = false;
      setMyLoadingMore(false);
    }
  }, []);

  /** سحب للتحديث: إعادة جلب صريحة تتجاوز خنق الكاش. لو تحميل
   *  شغال أصلًا نستناه يخلص بدل ما المؤشر يقفل فورًا. */
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (loadingRef.current) {
        while (loadingRef.current) {
          await new Promise((r) => setTimeout(r, 200));
        }
      } else {
        await load(true);
      }
      if (profileTab === 'saved') await loadSaved();
    } finally {
      setRefreshing(false);
    }
  }, [load, loadSaved, profileTab]);
  // جلب البروفايل فشل فعلًا — خطأ وإعادة محاولة، مش هيكل معلّق للأبد
  if (!profile && profileError && !authLoading) {
    return (
      <Screen>
        <RetryState
          icon="cloud-offline-outline"
          text={t('common.loadFailed')}
          onRetry={() => void refreshProfile()}
        />
      </Screen>
    );
  }
  // البروفايل لسه بيتحمل — هياكل بدل صفحة فاضية (زي باقي التبويبات)
  if (!profile) {
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: spacing.lg, gap: spacing.sm }}>
          <Skeleton width={110} height={110} borderRadius={55} />
          <Skeleton width="50%" height={22} borderRadius={8} />
          <Skeleton width="35%" height={14} borderRadius={7} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: spacing.sm }}>
            <Skeleton width={90} height={32} borderRadius={16} />
            <Skeleton width={90} height={32} borderRadius={16} />
          </View>
          <Skeleton width="100%" height={120} borderRadius={16} style={{ marginTop: spacing.md }} />
          <Skeleton width="100%" height={80} borderRadius={16} />
        </View>
      </Screen>
    );
  }

  return (
    <TabSwipe current="profile">
      {/* edgeToEdge: ميديا المنشورات من الحافة للحافة؛ الهوية وباقي المحتوى بهوامشه */}
      <Screen edgeToEdge>
      <TabBarScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />
        }
        contentContainerStyle={{ paddingBottom: 96 }}>
        {/* الشريط العلوي: اسم المستخدم + قائمة ⋮ (الدعوة والبوستر والزوار جواها) */}
        <View style={styles.topBar}>
          <Text style={styles.topUsername} numberOfLines={1}>
            @{profile.username ?? profile.anonymous_alias}
          </Text>
          <TouchableOpacity onPress={onTopMenu} hitSlop={2} style={styles.menuButton} accessibilityRole="button" accessibilityLabel={t('profile.options')}>
            <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
            {followRequestsCount > 0 ? (
              <View style={styles.menuBadge}>
                <Text style={styles.menuBadgeText}>
                  {followRequestsCount > 99 ? '99+' : followRequestsCount}
                </Text>
              </View>
            ) : null}
          </TouchableOpacity>
        </View>
        {/* الهوية: صورة، وجنبها الاسم وتحته الأرقام موزعة بلا خطوط */}
        <View style={styles.identityRow}>
          <TouchableOpacity
            activeOpacity={avatar ? 0.7 : 1}
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yViewAvatar')}
            onPress={() => {
              // صورة الغلاف المدورة تفتح دائرة كاملة في النص
              if (avatar) setAvatarViewerOpen(true);
            }}>
            <LinearGradient
              colors={[colors.primary, colors.accent]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarRing}>
              <View style={styles.avatarRingInner}>
                <Avatar uri={avatar} name={shownNameOf(profile)} size={101} />
              </View>
            </LinearGradient>
          </TouchableOpacity>
          <View style={styles.identityText}>
            <Text style={styles.name} numberOfLines={1}>{shownNameOf(profile)}</Text>
            <View style={styles.statsRow}>
            <View style={styles.followStat}>
              <Text style={styles.followNum}>
                {myPostsCount === null ? '—' : myPostsCount >= 20 ? '20+' : myPostsCount}
              </Text>
              <Text style={styles.followLabel}>{t('misc.posts')}</Text>
            </View>
            <TouchableOpacity
              style={styles.followStat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: profile.id, type: 'followers' },
                })
              }>
              <Text style={styles.followNum}>
                {followersCount !== null ? followersCount : '—'}
              </Text>
              <Text style={styles.followLabel}>{t('misc.followers')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.followStat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: profile.id, type: 'following' },
                })
              }>
              <Text style={styles.followNum}>
                {followingCount !== null ? followingCount : '—'}
              </Text>
              <Text style={styles.followLabel}>{t('misc.following')}</Text>
            </TouchableOpacity>
            </View>
          </View>
        </View>
        {profile.bio || profile.interests?.length ? (
          <View style={{ marginTop: spacing.md, paddingHorizontal: spacing.md }}>
            {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
            {/* اهتماماتي على بروفايلي زي ما بتظهر للغير بالظبط */}
            {profile.interests?.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm }}>
                {profile.interests.map((k) => (
                  <Chip key={k} label={t(`interests.${k}`)} />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        <View style={styles.identityBtns}>
          <TouchableOpacity
            style={[styles.identityBtn, styles.identityBtnMain]}
            onPress={() => router.push('/edit-profile')}>
            <Text style={[styles.identityBtnText, { color: colors.onPrimary }]}>
              {t('home.editProfile')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.identityBtn} onPress={shareInvite}>
            <Text style={[styles.identityBtnText, { color: colors.text }]}>
              {t('misc.shareProfile')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* طلبات المتابعة بره ومتشافة بعدّادها — بتظهر بس لما في طلبات */}
        {followRequestsCount > 0 ? (
          <TouchableOpacity
            style={styles.requestsRow}
            onPress={() => router.push('/follow-requests')}>
            <Ionicons name="person-add-outline" size={22} color={colors.primaryBright} />
            <View style={{ flex: 1 }}>
              <Text style={styles.requestsTitle}>{t('privacy.followRequests')}</Text>
              <Text style={styles.requestsDesc}>
                {t('privacy.peopleWantToFollowYou', { count: followRequestsCount })}
              </Text>
            </View>
            <View style={styles.requestsBadge}>
              <Text style={styles.menuBadgeText}>
                {followRequestsCount > 99 ? '99+' : followRequestsCount}
              </Text>
            </View>
            <Ionicons
              name={isAppRTL() ? 'chevron-back' : 'chevron-forward'}
              size={18}
              color={colors.faint}
            />
          </TouchableOpacity>
        ) : null}

        {/* شريط المستوى والنقاط — هنا بدل الرئيسية (نفس البيانات) */}
        {myLevel ? (
          <View style={styles.levelBox}>
            <View style={styles.levelRow}>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm + 1 }}>
                <Text style={{ color: colors.primaryBright, fontWeight: '800' }}>
                  {t('level.level')} {myLevel.level}
                </Text>
                {` · ${myLevel.xp} ${t('level.xp')}`}
              </Text>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm + 1 }}>
                {myLevel.next_at
                  ? t('level.nextAt', { at: myLevel.next_at })
                  : t('level.max')}
              </Text>
            </View>
            {myLevel.next_at ? (
              <View style={styles.levelBarBg}>
                <LinearGradient
                  colors={[colors.primary, colors.accent]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={[
                    styles.levelBarFill,
                    {
                      width: `${Math.min(100, Math.round((myLevel.xp / myLevel.next_at) * 100))}%`,
                    },
                  ]}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* بيانات الحساب: صفوف هادية بلا كارت (مكانها الإعدادات في
            المعاينة، بس الإعدادات الحالية مفيهاش مكان لها وملفها بره
            النطاق — فبتفضل هنا هادية ونسخ المعرف شغال زي ما هو) */}
        <View style={styles.accountBox}>
          <InfoRow
            label={t('profile.accountId')}
            value={profile.public_code ?? '—'}
            mono
            onCopy={
              profile.public_code
                ? async () => {
                    await Clipboard.setStringAsync(profile.public_code as string);
                  }
                : undefined
            }
          />
          <InfoRow
            label={t('profile.username')}
            value={profile.username ? `@${profile.username}` : '—'}
          />
          <InfoRow
            label={t('profile.memberSince')}
            value={formatTimeAr(profile.created_at, 'date')}
          />
        </View>

        {/* منشوراتي / المحفوظة — تبويبان في بروفايلي بس */}
        <View style={{ marginTop: spacing.lg }}>
          <View style={styles.profileTabs}>
            <TouchableOpacity
              accessibilityRole="tab"
              accessibilityState={{ selected: profileTab === 'mine' }}
              style={[styles.profileTab, profileTab === 'mine' && styles.profileTabActive]}
              onPress={() => setProfileTab('mine')}>
              <Text style={[styles.profileTabText, profileTab === 'mine' && { color: colors.primaryBright }]}>
                {t('profile.myPosts')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="tab"
              accessibilityState={{ selected: profileTab === 'saved' }}
              style={[styles.profileTab, profileTab === 'saved' && styles.profileTabActive]}
              onPress={() => {
                setProfileTab('saved');
                if (!savedLoadedRef.current) void loadSaved();
              }}>
              <Ionicons
                name="bookmark-outline"
                size={17}
                color={profileTab === 'saved' ? colors.primaryBright : colors.muted}
              />
              <Text style={[styles.profileTabText, profileTab === 'saved' && { color: colors.primaryBright }]}>
                {t('profile.saved')}
              </Text>
            </TouchableOpacity>
          </View>

          {profileTab === 'mine' ? (
            <>
              {postsState === 'error' ? (
                <RetryState
                  icon="cloud-offline-outline"
                  text={t('common.loadFailed')}
                  onRetry={() => void load(true)}
                />
              ) : null}
              {myPosts.length === 0 && postsState === 'loading' ? (
                <View style={styles.postsStateRow}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.postsStateText}>{t('common.loading')}</Text>
                </View>
              ) : myPosts.length === 0 && postsState === 'ready' ? (
                <Text style={[styles.postsStateText, { paddingHorizontal: spacing.md }]}>
                  {t('userProfile.noPosts')}
                </Text>
              ) : null}
              {myPosts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  currentUserId={activeIdentityId}
                  isAdmin={profile.is_admin}
                  onChanged={(np) =>
                    setMyPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)))
                  }
                  onDeleted={(id) => {
                    setMyPosts((prev) => prev.filter((x) => x.id !== id));
                    // العدد الدقيق معروف بس تحت سقف الصفحة (20+)
                    setMyPostsCount((c) =>
                      c !== null && c < 20 ? Math.max(0, c - 1) : c,
                    );
                  }}
                  onOpenComments={(pp) =>
                    router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                  }
                />
              ))}
              {myHasMore && myPosts.length > 0 ? (
                <TouchableOpacity
                  style={styles.savedMore}
                  disabled={myLoadingMore}
                  accessibilityState={{ disabled: myLoadingMore, busy: myLoadingMore }}
                  onPress={() => void loadMoreMine()}>
                  {myLoadingMore ? (
                    <ActivityIndicator color={colors.primary} />
                  ) : (
                    <Text style={{ color: colors.primaryBright, fontWeight: fonts.weights.bold }}>
                      {t('common.more')}
                    </Text>
                  )}
                </TouchableOpacity>
              ) : null}
            </>
          ) : (
            <>
              {savedState === 'error' ? (
                <RetryState
                  icon="cloud-offline-outline"
                  text={t('common.loadFailed')}
                  onRetry={() => void loadSaved()}
                />
              ) : savedState === 'loading' || savedState === 'idle' ? (
                <View style={styles.postsStateRow}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.postsStateText}>{t('common.loading')}</Text>
                </View>
              ) : savedPosts.length === 0 ? (
                <View style={styles.savedEmpty}>
                  <Ionicons name="bookmark-outline" size={30} color={colors.faint} />
                  <Text style={styles.postsStateText}>{t('profile.noSaved')}</Text>
                </View>
              ) : null}
              {savedPosts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  currentUserId={activeIdentityId}
                  isAdmin={profile.is_admin}
                  onChanged={(np) =>
                    setSavedPosts((prev) =>
                      np.saved_by_me
                        ? prev.map((x) => (x.id === np.id ? np : x))
                        : prev.filter((x) => x.id !== np.id),
                    )
                  }
                  onDeleted={(id) => setSavedPosts((prev) => prev.filter((x) => x.id !== id))}
                  onOpenComments={(pp) =>
                    router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                  }
                />
              ))}
              {savedHasMore && savedPosts.length > 0 ? (
                <TouchableOpacity
                  style={styles.savedMore}
                  onPress={() => void loadSaved(true)}>
                  <Text style={{ color: colors.primaryBright, fontWeight: fonts.weights.bold }}>
                    {t('common.more')}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </>
          )}
        </View>

        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته (الشريط 62px +
            مسافة 8px أسفله). */}
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </TabBarScrollView>
      <CircularAvatarViewer
        uri={avatar}
        name={shownNameOf(profile)}
        visible={avatarViewerOpen}
        downloadable
        onClose={() => setAvatarViewerOpen(false)}
      />
    </Screen>
    </TabSwipe>
  );
}

function InfoRow({
  label,
  value,
  mono,
  onCopy,
}: {
  label: string;
  value: string;
  mono?: boolean;
  onCopy?: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.infoRow}>
      <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
        <Text
          selectable
          style={{
            color: colors.text,
            fontSize: fonts.sizes.sm,
            fontFamily: mono ? 'monospace' : undefined,
            flexShrink: 1,
            // قيمة الصف في آخره: يمين في الإنجليزي، شمال في العربي
            textAlign: isAppRTL() ? 'left' : 'right',
          }}>
          {value}
        </Text>
        {onCopy ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${t('common.copy')} ${label}`}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            onPress={() => {
              onCopy();
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
            hitSlop={8}>
            <Ionicons
              name={copied ? 'checkmark' : 'copy-outline'}
              size={17}
              color={copied ? colors.primary : colors.muted}
            />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** الشريط العلوي: الزوار شمال + ⋮ يمين في العربي والإنجليزي */
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  topUsername: {
    color: colors.text,
    fontSize: fonts.sizes.xl - 1,
    fontWeight: fonts.weights.black,
    flexShrink: 1,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  identityText: { flex: 1, minWidth: 0, paddingTop: 14 },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 24,
  },
  bio: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 22,
    marginTop: 2,
  },
  identityBtns: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  identityBtn: {
    flex: 1,
    borderRadius: 99,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfaceLight,
  },
  identityBtnMain: { backgroundColor: colors.primary },
  identityBtnText: { fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  avatarRing: { borderRadius: 999, padding: 3 },
  avatarRingInner: {
    borderRadius: 999,
    padding: 3,
    backgroundColor: colors.bg,
  },
  levelBox: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 15,
    paddingHorizontal: 17,
  },
  levelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  levelBarBg: {
    height: 7,
    borderRadius: 99,
    backgroundColor: colors.surfaceLight,
    overflow: 'hidden',
    marginTop: 11,
  },
  levelBarFill: { height: '100%', borderRadius: 99 },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 14,
    marginHorizontal: spacing.md,
    backgroundColor: withAlpha(colors.primary, 0.1),
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 17,
  },
  inviteTitle: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  inviteDesc: { color: colors.muted, fontSize: fonts.sizes.xs + 1, marginTop: 2, lineHeight: 17 },
  inviteCode: {
    color: colors.primaryBright,
    fontWeight: fonts.weights.black,
    fontSize: fonts.sizes.md,
    letterSpacing: 0.5,
  },
  inviteBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  posterShare: { alignSelf: 'flex-start', marginTop: spacing.sm, marginHorizontal: spacing.md, paddingHorizontal: spacing.xs },
  posterShareText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700' },
  accountBox: {
    marginTop: 18,
    marginHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  menuButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  menuBadge: {
    position: 'absolute',
    top: 2,
    end: 2,
    minWidth: 17,
    minHeight: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.primary,
    borderWidth: 1.5,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuBadgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: fonts.weights.bold },
  requestsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 14,
    marginHorizontal: spacing.md,
    backgroundColor: withAlpha(colors.primary, 0.1),
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 17,
    minHeight: 56,
  },
  requestsTitle: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  requestsDesc: { color: colors.muted, fontSize: fonts.sizes.xs + 1, marginTop: 2 },
  requestsBadge: {
    minWidth: 22,
    minHeight: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visitorsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
  },
  visitorsChipText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  avatar: { width: 104, height: 104, borderRadius: 52 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    color: colors.text,
    fontSize: 23,
    fontWeight: fonts.weights.black,
    textAlign: 'center',
  },
  followStat: { alignItems: 'center', flex: 1, minWidth: 0, paddingHorizontal: 4 },
  followNum: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.black,
  },
  followLabel: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 34,
    gap: spacing.md,
  },
  postsStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  postsStateText: { color: colors.muted, fontSize: fonts.sizes.sm },
  profileTabs: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  profileTab: {
    flex: 1,
    minHeight: 48,
    borderRadius: 99,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.surface,
  },
  profileTabActive: { backgroundColor: withAlpha(colors.primary, 0.14) },
  profileTabText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  savedEmpty: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  savedMore: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
  },
  /** صف عنوان قسم: شريحة أيقونة زجاجية + العنوان */
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
});
