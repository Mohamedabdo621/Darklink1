import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { I18nManager, Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { WebPageScroll } from '../../components/WebPageScroll';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline, postMediaUrl } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fonts, radius, spacing } from '../../theme';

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
  const [avatar, setAvatar] = useState<string | null>(null);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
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

  /** قائمة ⋮ العلوية — تعديل الملف + لوحة الإدارة (للأدمن بس).
   *  بند «إعدادات الخصوصية» اتشال (item 3). */
  const onTopMenu = useCallback(() => {
    const items: AppDialogButton[] = [
      { text: t('profile.editProfile'), onPress: () => router.push('/edit-profile') },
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

  const load = useCallback(async () => {
    if (!profile) return;
    setAvatar(await avatarSignedUrl(profile.avatar_url));
    setMyLevel(await fetchMyLevel());
    const mine = await loadAllMine();
    setMyPosts(mine);
    setPostsLoaded(true);
    const pub = await fetchPublicProfile(profile.id);
    if (pub) {
      setFollowersCount(pub.followers_count ?? null);
      setFollowingCount(pub.following_count ?? null);
    }
  }, [profile, loadAllMine]);

  const loadSaved = useCallback(async () => {
    const all: Post[] = [];
    let before: string | undefined;
    for (let i = 0; i < 5; i++) {
      const rows = await fetchTimeline(before, 'saved');
      all.push(...rows);
      if (rows.length < 20) break;
      before = rows[rows.length - 1]?.created_at;
    }
    setSavedPosts(all);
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
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* الشريط العلوي: «مين زار بروفايلي» رابط صغير شمال + قائمة ⋮ يمين.
            في RTL أول عنصر بيروح يمين، فترتيب العناصر [⋮، الزوار]
            بيحط ⋮ يمين والزوار شمال في العربي والإنجليزي. */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onTopMenu} hitSlop={8} style={styles.menuButton}>
            <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.visitorsLink}
            onPress={() => router.push('/profile-visitors')}>
            <Ionicons name="eye-outline" size={16} color={colors.muted} />
            <Text style={styles.visitorsLinkText}>{t('visitors.title')}</Text>
          </TouchableOpacity>
        </View>

        {/* الهوية: صورة + اسم + @handle + مستوى + نبذة */}
        <View style={{ alignItems: 'center', marginTop: spacing.md }}>
          <TouchableOpacity
            activeOpacity={avatar ? 0.7 : 1}
            onPress={() => {
              if (avatar) {
                router.push({
                  pathname: '/media-viewer',
                  params: { url: avatar, type: 'image', source: 'profile' },
                });
              }
            }}>
            <Avatar uri={avatar} name={shownNameOf(profile)} size={110} />
          </TouchableOpacity>
          <Text style={styles.name}>{shownNameOf(profile)}</Text>
          <Text style={{ color: colors.faint }}>{handle}</Text>
          {myLevel ? (
            <View style={styles.levelChip}>
              <Text style={styles.levelChipText}>
                ⭐ {t('level.level')} {myLevel.level}
              </Text>
            </View>
          ) : null}
          {profile.bio ? (
            <Text style={styles.bio}>{profile.bio}</Text>
          ) : null}
          {/* عدّادات — دوسة بتفتح قائمة الأسماء */}
          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>
                {postsLoaded ? myPosts.length : '—'}
              </Text>
              <Text style={styles.statLabel}>{t('profile.tabPosts')}</Text>
            </View>
            <TouchableOpacity
              style={styles.stat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: profile.id, type: 'followers' },
                })
              }>
              <Text style={styles.statNum}>
                {followersCount !== null ? followersCount : '—'}
              </Text>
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
              <Text style={styles.statNum}>
                {followingCount !== null ? followingCount : '—'}
              </Text>
              <Text style={styles.statLabel}>{t('profile.following')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* زراران: تعديل / مشاركة */}
        <View style={styles.actionsRow}>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('profile.editProfile')}
              icon="pencil-outline"
              onPress={() => router.push('/edit-profile')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('profile.shareProfile')}
              icon="share-social-outline"
              variant="ghost"
              onPress={() => void shareProfile()}
            />
          </View>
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
              myPosts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  currentUserId={activeIdentityId}
                  isAdmin={profile.is_admin}
                  onChanged={(np) =>
                    setMyPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)))
                  }
                  onDeleted={(id) => setMyPosts((prev) => prev.filter((x) => x.id !== id))}
                  onOpenComments={(pp) =>
                    router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                  }
                />
              ))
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
            {savedPosts.length === 0 ? (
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
        <View style={[styles.photoImg, { backgroundColor: colors.surfaceLight }]} />
      )}
      {post.media_type === 'video' ? (
        <Text style={styles.photoVideoMark}>▶</Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** الشريط العلوي: الزوار شمال + ⋮ يمين في العربي والإنجليزي */
  topBar: {
    flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  menuButton: { padding: 8, borderRadius: 20 },
  /** «مين زار بروفايلي» — رابط صغير من غير شريحة/حدود */
  visitorsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  visitorsLinkText: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.medium,
  },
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
  photoVideoMark: {
    position: 'absolute',
    top: 6,
    end: 6,
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
  },
});
