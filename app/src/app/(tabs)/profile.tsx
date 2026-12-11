import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { WebPageScroll } from '../../components/WebPageScroll';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { StoryRing } from '../../components/StoryRing';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline, postMediaUrl } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchStories, fetchMyViewedStoryIds } from '../../services/stories';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fonts, gradients, radius, spacing } from '../../theme';
import {
  useTabBarHeight,
  useTabBarScrollHandler,
} from '../../lib/tabBarVisibility';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

type ContentTab = 'posts' | 'media' | 'saved';

const CONTENT_TABS: { key: ContentTab; label: string }[] = [
  { key: 'posts', label: 'profile.tabPosts' },
  { key: 'media', label: 'profile.tabMedia' },
  { key: 'saved', label: 'profile.tabSaved' },
];

export default function ProfileTab() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId } = useAuth();
  // البند 107: سكرول البروفايل بيخفي/يظهر شريط التبويبات (زي فيسبوك)
  const tabBarScroll = useTabBarScrollHandler();
  const tabBarHeight = useTabBarHeight();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [postsLoaded, setPostsLoaded] = useState(false);
  /** البند 84 (القسم الرابع): المحفوظات ليها حارس تحميل خاص بيها */
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
  /** البند 81: تفاصيل المستوى (شريط التقدّم) — ظاهرة افتراضيًا */
  const [levelExpanded, setLevelExpanded] = useState(true);
  /** البند 21: هل عندي ستوري نشطة؟ (لحلقة الستوري حوالين صورتي) */
  const [myStory, setMyStory] = useState<{ has: boolean; seen: boolean }>({
    has: false,
    seen: true,
  });
  /** عدّادات المتابعة — بتيجي من get_public_profile (null لحد ما الهجرة تتطبق) */
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  const [contentTab, setContentTab] = useState<ContentTab>('posts');

  // كود الدعوة هو الكود العام للحساب (A-1…) — من غير مكافآت:
  // رابط الدعوة بيفتح التسجيل بس، ومفيش ربط أكواد ولا جواهر.
  const inviteCode = profile?.public_code ?? '';
  const inviteLink = `https://darklinkeg.vercel.app/r/${inviteCode}`;

  /** مشاركة الملف الشخصي — بيشارك الكود والرابط (نفس محتوى
   *  بطاقة الدعوة القديمة، من غير البوستر). */
  const shareProfile = async () => {
    if (!inviteCode) return;
    await Share.share({
      message: t('referral.shareText', { code: inviteCode, link: inviteLink }),
    });
  };

  /** قائمة ⋮ العلوية — تعديل الملف + الإعدادات (البند 15) +
   *  لوحة الإدارة (للأدمن بس). */
  const onTopMenu = useCallback(() => {
    const items: AppDialogButton[] = [
      { text: t('profile.editProfile'), onPress: () => router.push('/edit-profile') },
      { text: t('settings.title'), onPress: () => router.push('/settings') },
    ];
    if (profile?.is_admin) {
      items.push({ text: t('admin.title'), onPress: () => router.push('/admin') });
    }
    items.push({ text: t('common.cancel'), style: 'cancel' });
    appAlert(t('profile.options'), undefined, items);
  }, [profile?.is_admin, t]);

  /** كل بوستاتي (للشبكة والعدّاد) — صفحات لحد ما تخلص، بحد 100 */
  const loadAllMine = useCallback(async () => {
    const all: Post[] = [];
    let before: string | undefined;
    for (let i = 0; i < 5; i++) {
      const rows = await fetchTimeline(before, 'mine');
      all.push(...rows);
      if (rows.length < 20) break;
      before = rows[rows.length - 1]?.created_at;
    }
    return all;
  }, []);

  /** البند 84 (القسم الرابع): الجلب بالتوازي بدل التسلسل —
   *  الصورة والمستوى والبوستات والملف العام في نفس الوقت */
  const load = useCallback(async () => {
    if (!profile) return;
    const [avatarUrl, level, mine, pub, stories, viewed] = await Promise.all([
      avatarSignedUrl(profile.avatar_url),
      fetchMyLevel(),
      loadAllMine(),
      fetchPublicProfile(profile.id),
      fetchStories(),
      fetchMyViewedStoryIds(profile.id),
    ]);
    setAvatar(avatarUrl);
    setMyLevel(level);
    setMyPosts(mine);
    setPostsLoaded(true);
    if (pub) {
      setFollowersCount(pub.followers_count ?? null);
      setFollowingCount(pub.following_count ?? null);
    }
    // البند 21: ستوريّي النشطة — لافندر طول ما عندي ستوري
    const mineStories = stories.filter((s) => s.user_id === profile.id);
    setMyStory({
      has: mineStories.length > 0,
      seen: mineStories.length === 0 || mineStories.every((s) => viewed.has(s.id)),
    });
  }, [profile, loadAllMine]);

  const loadSaved = useCallback(async () => {
    setSavedLoaded(false);
    const all: Post[] = [];
    let before: string | undefined;
    for (let i = 0; i < 5; i++) {
      const rows = await fetchTimeline(before, 'saved');
      all.push(...rows);
      if (rows.length < 20) break;
      before = rows[rows.length - 1]?.created_at;
    }
    setSavedPosts(all);
    setSavedLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      void loadSaved();
    }, [load, loadSaved]),
  );

  const mediaPosts = useMemo(
    () =>
      myPosts.filter(
        (p) => p.media_path && (p.media_type === 'image' || p.media_type === 'video'),
      ),
    [myPosts],
  );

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

  const handle = `@${profile.username ?? profile.anonymous_alias ?? ''}`;

  return (
    <Screen>
      <WebPageScroll
        showsVerticalScrollIndicator={false}
        onScroll={tabBarScroll}
        scrollEventThrottle={16}
        // البند 107: على الموبايل بس — الشريط بقى عايم فوق المحتوى
        // فالصفحة محتاجة مساحة سفلية بارتفاعه.
        contentContainerStyle={
          Platform.OS === 'web' ? undefined : { paddingBottom: tabBarHeight }
        }>
        {/* البند 20: غلاف فوق يملا الفراغ — تدرّج بنفسجي، والصورة
            الشخصية متداخلة على حافته */}
        <LinearGradient
          colors={[...gradients.primary, colors.bg]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={styles.cover}
        />
        {/* الشريط العلوي: قائمة ⋮ بس (الزوار بقت زر أيقونة جنب التعديل) */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onTopMenu} hitSlop={8} style={styles.menuButton}>
            <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* الهوية: صورة (بحلقة ستوري — البند 21) + اسم + @handle +
            مستوى + نبذة */}
        <View style={styles.identity}>
          <TouchableOpacity
            activeOpacity={myStory.has ? 0.7 : avatar ? 0.7 : 1}
            onPress={() => {
              if (myStory.has) {
                // البند 21: الدوسة على صورتي بتفتح الستوري بتاعي
                router.push({
                  pathname: '/story-viewer',
                  params: { userId: profile.id },
                });
              } else if (avatar) {
                router.push({
                  pathname: '/media-viewer',
                  params: { url: avatar, type: 'image', source: 'profile' },
                });
              }
            }}>
            {myStory.has ? (
              <StoryRing uri={avatar} name={shownNameOf(profile)} size={110} seen={myStory.seen} />
            ) : (
              <Avatar uri={avatar} name={shownNameOf(profile)} size={110} />
            )}
          </TouchableOpacity>
          <Text style={styles.name}>{shownNameOf(profile)}</Text>
          <Text style={{ color: colors.faint }}>{handle}</Text>
          {myLevel ? (
            <TouchableOpacity
              style={styles.levelChip}
              onPress={() => setLevelExpanded((v) => !v)}
              hitSlop={6}>
              <Text style={styles.levelChipText}>
                ⭐ {t('level.level')} {myLevel.level}
              </Text>
            </TouchableOpacity>
          ) : null}
          {/* البند 81: شريط تقدّم المستوى + كام نقطة للمستوى الجاي */}
          {myLevel && levelExpanded && myLevel.next_at !== null ? (
            <View style={styles.levelProgress}>
              <View style={styles.levelBar}>
                <View
                  style={[
                    styles.levelBarFill,
                    {
                      width: `${Math.min(
                        100,
                        Math.round((myLevel.xp / myLevel.next_at) * 100),
                      )}%`,
                    },
                  ]}
                />
              </View>
              <Text style={styles.levelProgressText}>
                {t('level.xpToNext', {
                  count: Math.max(0, myLevel.next_at - myLevel.xp),
                  level: myLevel.level + 1,
                })}
              </Text>
            </View>
          ) : null}
          {profile.bio ? (
            <Text style={styles.bio}>{profile.bio}</Text>
          ) : null}
          {/* عدّادات — دوسة بتفتح قائمة الأسماء؛ البند 76: المنشورات
              قابلة للدوس (بتنقل لتبويب المنشورات)، والأرقام هياكل
              أثناء التحميل بدل «—» */}
          <View style={styles.statsRow}>
            <TouchableOpacity
              style={styles.stat}
              onPress={() => setContentTab('posts')}>
              {postsLoaded ? (
                <Text style={styles.statNum}>{myPosts.length}</Text>
              ) : (
                <Skeleton width={28} height={18} borderRadius={9} />
              )}
              <Text style={styles.statLabel}>{t('profile.tabPosts')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.stat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: profile.id, type: 'followers' },
                })
              }>
              {followersCount !== null ? (
                <Text style={styles.statNum}>{followersCount}</Text>
              ) : (
                <Skeleton width={28} height={18} borderRadius={9} />
              )}
              <Text style={styles.statLabel}>{t('profile.followers')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.stat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: profile.id, type: 'following' },
                })
              }>
              {followingCount !== null ? (
                <Text style={styles.statNum}>{followingCount}</Text>
              ) : (
                <Skeleton width={28} height={18} borderRadius={9} />
              )}
              <Text style={styles.statLabel}>{t('profile.following')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* البند 20: زر بنفسجي واحد للتعديل + زرّا أيقونة صغيرين
            (مشاركة + زوار) بدل الزرارين الكبار */}
        <View style={styles.actionsRow}>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('profile.editProfile')}
              icon="pencil-outline"
              onPress={() => router.push('/edit-profile')}
            />
          </View>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => void shareProfile()}
            hitSlop={6}
            accessibilityLabel={t('profile.shareProfile')}>
            <Ionicons name="share-social-outline" size={20} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push('/profile-visitors')}
            hitSlop={6}
            accessibilityLabel={t('visitors.title')}>
            <Ionicons name="eye-outline" size={20} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* تبويبات المحتوى */}
        <View style={styles.tabsRow}>
          {CONTENT_TABS.map((tab) => (
            <TouchableOpacity
              key={tab.key}
              onPress={() => setContentTab(tab.key)}
              style={[
                styles.contentTab,
                contentTab === tab.key && styles.contentTabActive,
              ]}>
              <Text
                style={[
                  styles.contentTabText,
                  contentTab === tab.key && { color: colors.primaryBright },
                ]}>
                {t(tab.label)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* المحتوى: المنشورات / الصور والفيديوهات / المحفوظات
            (المحفوظات ظاهرة لصاحب الملف بس — ودي صفحته هو) */}
        {contentTab === 'posts' ? (
          <View>
            {!postsLoaded ? (
              <Skeleton width="100%" height={180} borderRadius={12} />
            ) : myPosts.length === 0 ? (
              <Text style={styles.empty}>{t('timeline.noPosts')}</Text>
            ) : (
              // البند 20: تبويب المنشورات شبكة صور 3 أعمدة زي انستجرام
              // بدل كارت واحد سايب مساحة فاضية تحته
              <View style={styles.photoGrid}>
                {myPosts.map((p) => (
                  <ProfilePostCell key={p.id} post={p} />
                ))}
              </View>
            )}
          </View>
        ) : contentTab === 'media' ? (
          <View>
            {!postsLoaded ? (
              <Skeleton width="100%" height={180} borderRadius={12} />
            ) : mediaPosts.length === 0 ? (
              <Text style={styles.empty}>{t('timeline.noPosts')}</Text>
            ) : (
              <View style={styles.photoGrid}>
                {mediaPosts.map((p) => (
                  <ProfileMediaCell key={p.id} post={p} />
                ))}
              </View>
            )}
          </View>
        ) : (
          <View>
            {!savedLoaded ? (
              <Skeleton width="100%" height={180} borderRadius={12} />
            ) : savedPosts.length === 0 ? (
              <Text style={styles.empty}>{t('timeline.noSavedPosts')}</Text>
            ) : (
              savedPosts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  currentUserId={activeIdentityId}
                  isAdmin={profile.is_admin}
                  onChanged={(np) =>
                    setSavedPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)))
                  }
                  onDeleted={(id) => setSavedPosts((prev) => prev.filter((x) => x.id !== id))}
                  onOpenComments={(pp) =>
                    router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                  }
                />
              ))
            )}
          </View>
        )}

        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته. */}
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </WebPageScroll>
    </Screen>
  );
}

/** خلية في شبكة المنشورات (البند 20): صورة للبوستات اللي فيها
 *  وسائط، وبلاطة نصية مختصرة للبوستات النصية — الدوسة بتفتح البوست */
function ProfilePostCell({ post }: { post: Post }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!post.media_path) return;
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
      style={styles.photoCell}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {post.media_path ? (
        url ? (
          <Image source={{ uri: url }} style={styles.photoImg} contentFit="cover" />
        ) : (
          <Skeleton width="100%" height="100%" />
        )
      ) : (
        <View style={[styles.photoImg, styles.textCell]}>
          <Text style={styles.textCellText} numberOfLines={6}>
            {post.body ?? ''}
          </Text>
        </View>
      )}
      {post.media_type === 'video' ? (
        <Text style={styles.photoVideoMark}>▶</Text>
      ) : null}
    </TouchableOpacity>
  );
}

/** خلية في شبكة الصور والفيديوهات */
function ProfileMediaCell({ post }: { post: Post }) {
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
      style={styles.photoCell}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {url ? (
        <Image source={{ uri: url }} style={styles.photoImg} contentFit="cover" />
      ) : (
        // البند 78 (القسم الرابع): هيكل وميض بدل مربع رمادي سادة
        <Skeleton width="100%" height="100%" />
      )}
      {post.media_type === 'video' ? (
        <Text style={styles.photoVideoMark}>▶</Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** البند 20: غلاف البروفايل — تدرّج بنفسجي يملا الفراغ فوق */
  cover: {
    height: 150,
    marginHorizontal: -16,
    marginTop: -16,
  },
  /** الهوية متداخلة على حافة الغلاف */
  identity: {
    alignItems: 'center',
    marginTop: -55,
  },
  /** البند 20: زر أيقونة صغير (مشاركة / زوار) جنب زر التعديل */
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  /** البند 81: تقدّم المستوى تحت الشريحة */
  levelProgress: {
    alignItems: 'center',
    marginTop: spacing.sm,
    gap: 4,
  },
  levelBar: {
    width: 160,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceLight,
    overflow: 'hidden',
  },
  levelBarFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: 2,
  },
  levelProgressText: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
  },
  /** الشريط العلوي: قائمة ⋮ بس، في الطرف (البند 20: الزوار بقت
   *  زر أيقونة جنب زر التعديل) */
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  menuButton: { padding: 8, borderRadius: 20 },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    marginTop: spacing.md,
  },
  /** شريحة مستوى مدمجة — مش شريط (item 27) */
  levelChip: {
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  levelChipText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: '700' },
  bio: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xl,
    lineHeight: 21,
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing.xl,
    marginTop: spacing.md,
  },
  stat: { alignItems: 'center', minWidth: 64 },
  statNum: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.black,
  },
  statLabel: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  tabsRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  contentTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  contentTabActive: { borderBottomColor: colors.primary },
  contentTabText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    marginTop: spacing.sm,
  },
  photoCell: {
    width: '32%',
    aspectRatio: 1,
    overflow: 'hidden',
  },
  photoImg: { width: '100%', height: '100%' },
  /** بلاطة نصية في شبكة المنشورات (البند 20) */
  textCell: {
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
  },
  textCellText: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    lineHeight: 18,
    textAlign: 'center',
  },
  photoVideoMark: {
    position: 'absolute',
    top: 6,
    end: 6,
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
  },
});
