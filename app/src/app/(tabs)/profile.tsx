// DARKLINK — الملف الشخصي (إعادة تصميم 2026-12-11)
// تخطيط مسطّح زي الصور المرجعية: أفاتار كبير + الاسم والبيانات جنبه،
 // عدّادات، زرارا تعديل/مشاركة (حبوب)، تبويبات بخط تحتي، شبكة 3 أعمدة.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  Platform,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { WebPageScroll } from '../../components/WebPageScroll';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { Chip } from '../../components/Chip';
import { BottomSheet } from '../../components/BottomSheet';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline, postMediaUrl, toggleSavePost } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { onTabReselect } from '../../lib/tabEvents';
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
  const [refreshing, setRefreshing] = useState(false);
  /** شيت خيارات صورة في الشبكة (ضغطة مطوّلة) */
  const [mediaSheetPost, setMediaSheetPost] = useState<Post | null>(null);
  /** شيت الأفاتار (ضغطة مطوّلة) — عرض الصورة / تعديل الملف */
  const [avatarSheetOpen, setAvatarSheetOpen] = useState(false);
  const scrollRef = useRef<ScrollViewInstance | null>(null);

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

  // الضغط على تبويب الملف النشط مرة تانية بيرجع لأول الصفحة
  // (موبايل: سكرول الـ ScrollView — ويب: سكرول الـ window).
  useEffect(
    () =>
      onTabReselect('profile', () => {
        if (Platform.OS === 'web') {
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          return;
        }
        scrollRef.current?.scrollTo({ y: 0, animated: true });
      }),
    [],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
      await loadSaved();
    } finally {
      setRefreshing(false);
    }
  }, [load, loadSaved]);

  const refreshControl = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={() => void onRefresh()}
      colors={[colors.accent]}
      tintColor={colors.accent}
    />
  );

  const mediaPosts = useMemo(
    () =>
      myPosts.filter(
        (p) => p.media_path && (p.media_type === 'image' || p.media_type === 'video'),
      ),
    [myPosts],
  );

  /** شبكة الصور 3 أعمدة بفجوات 2px — صفوف متقطّعة (آخر صف بيتكمّل
   *  بخلايا فاضية عشان العرض يفضل مظبوط، زي Discover). */
  const mediaRows = useMemo(() => {
    const rows: Post[][] = [];
    for (let i = 0; i < mediaPosts.length; i += 3) {
      rows.push(mediaPosts.slice(i, i + 3));
    }
    return rows;
  }, [mediaPosts]);

  /** فتح الصورة الكبيرة للأفاتار */
  const openAvatarViewer = useCallback(() => {
    if (!avatar) return;
    router.push({
      pathname: '/media-viewer',
      params: { url: avatar, type: 'image', source: 'profile' },
    });
  }, [avatar]);

  // --- شيت خيارات صورة في الشبكة (ضغطة مطوّلة) — نفس Discover ---
  const doMediaOpen = useCallback(() => {
    const p = mediaSheetPost;
    setMediaSheetPost(null);
    if (!p) return;
    router.push({ pathname: '/post/[id]', params: { id: p.id } });
  }, [mediaSheetPost]);

  const doMediaSave = useCallback(async () => {
    const p = mediaSheetPost;
    if (!p) return;
    const res = await toggleSavePost(p.id);
    if (res.ok && res.saved !== undefined) {
      const saved = res.saved;
      setMyPosts((prev) =>
        prev.map((x) => (x.id === p.id ? { ...x, saved_by_me: saved } : x)),
      );
      setSavedPosts((prev) =>
        saved
          ? prev.some((x) => x.id === p.id)
            ? prev
            : [{ ...p, saved_by_me: true }, ...prev]
          : prev.filter((x) => x.id !== p.id),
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

  // البروفايل لسه بيتحمل — هياكل بدل صفحة فاضية (زي باقي التبويبات)
  if (!profile) {
    return (
      <Screen>
        <View style={{ marginTop: spacing.lg }}>
          <View style={{ flexDirection: 'row', gap: spacing.lg, alignItems: 'center' }}>
            <Skeleton width={110} height={110} borderRadius={55} />
            <View style={{ flex: 1, gap: spacing.sm }}>
              <Skeleton width="70%" height={26} borderRadius={8} />
              <Skeleton width="40%" height={14} borderRadius={7} />
              <Skeleton width="90%" height={14} borderRadius={7} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.xl, marginTop: spacing.lg }}>
            <Skeleton width={64} height={20} borderRadius={8} />
            <Skeleton width={64} height={20} borderRadius={8} />
            <Skeleton width={64} height={20} borderRadius={8} />
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg }}>
            <View style={{ flex: 1 }}>
              <Skeleton width="100%" height={48} borderRadius={24} />
            </View>
            <View style={{ flex: 1 }}>
              <Skeleton width="100%" height={48} borderRadius={24} />
            </View>
          </View>
          <Skeleton width="100%" height={44} borderRadius={8} style={{ marginTop: spacing.lg }} />
          <Skeleton width="100%" height={120} borderRadius={16} style={{ marginTop: spacing.md }} />
        </View>
      </Screen>
    );
  }

  const handle = `@${profile.username ?? profile.anonymous_alias ?? ''}`;

  return (
    <Screen>
      <WebPageScroll
        showsVerticalScrollIndicator={false}
        refreshControl={refreshControl}
        scrollViewRef={scrollRef}>
        {/* الشريط العلوي: «مين زار بروفايلي» رابط صغير + قائمة ⋮.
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

        {/* الهوية: أفاتار كبير في البداية (يمين في العربي) + الاسم
            والـ @handle والنبذة جنبه — زي الصور المرجعية. */}
        <View style={styles.identityRow}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={openAvatarViewer}
            onLongPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              setAvatarSheetOpen(true);
            }}
            delayLongPress={350}
            accessibilityRole="button">
            <Avatar uri={avatar} name={shownNameOf(profile)} size={110} />
          </TouchableOpacity>
          <View style={styles.identityText}>
            <Text style={styles.name} numberOfLines={2}>
              {shownNameOf(profile)}
            </Text>
            <Text style={styles.handle}>{handle}</Text>
            {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
          </View>
        </View>

        {/* شريحة المستوى */}
        {myLevel ? (
          <View style={styles.levelChip}>
            <Ionicons name="star" size={14} color={colors.gold} />
            <Text style={styles.levelChipText}>
              {t('level.level')} {myLevel.level}
            </Text>
          </View>
        ) : null}

        {/* عدّادات — دوسة بتفتح قائمة الأسماء */}
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statNum}>{postsLoaded ? myPosts.length : '—'}</Text>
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

        {/* زراران حبوب: تعديل (مملية لافندر) / مشاركة (محدّدة) */}
        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              router.push('/edit-profile');
            }}
            style={({ pressed }) => [
              styles.actionPill,
              styles.actionPillFilled,
              pressed && { opacity: 0.7 },
            ]}
            accessibilityRole="button">
            <Ionicons name="pencil-outline" size={19} color={colors.onPrimary} />
            <Text style={styles.actionPillFilledText}>{t('profile.editProfile')}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              void shareProfile();
            }}
            style={({ pressed }) => [
              styles.actionPill,
              styles.actionPillOutlined,
              pressed && { opacity: 0.7 },
            ]}
            accessibilityRole="button">
            <Ionicons name="share-social-outline" size={19} color={colors.text} />
            <Text style={styles.actionPillOutlinedText}>{t('profile.shareProfile')}</Text>
          </Pressable>
        </View>

        {/* تبويبات المحتوى — Chip نص + خط تحتي للنشط (زي الرئيسية) */}
        <View style={styles.tabsRow}>
          {CONTENT_TABS.map((tab) => (
            <View key={tab.key} style={styles.contentTabWrap}>
              <Chip
                label={t(tab.label)}
                variant="text"
                active={contentTab === tab.key}
                onPress={() => setContentTab(tab.key)}
              />
              {contentTab === tab.key ? <View style={styles.contentTabIndicator} /> : null}
            </View>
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
                {mediaRows.map((row, i) => (
                  <View key={row[0]?.id ?? `row-${i}`} style={styles.photoRow}>
                    {row.map((p) => (
                      <ProfileMediaCell
                        key={p.id}
                        post={p}
                        onLongPress={(pp) => setMediaSheetPost(pp)}
                      />
                    ))}
                    {row.length < 3
                      ? Array.from({ length: 3 - row.length }).map((_, j) => (
                          <View key={`pad-${j}`} style={styles.photoCellPad} />
                        ))
                      : null}
                  </View>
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

      {/* شيت خيارات صورة في الشبكة */}
      <BottomSheet visible={mediaSheetPost !== null} onClose={() => setMediaSheetPost(null)}>
        <View style={styles.sheetList}>
          <SheetRow
            icon="eye-outline"
            label={t('profile.viewPost')}
            onPress={doMediaOpen}
          />
          <SheetRow
            icon={mediaSheetPost?.saved_by_me ? 'bookmark' : 'bookmark-outline'}
            label={
              mediaSheetPost?.saved_by_me
                ? t('profile.unsavePost')
                : t('profile.savePost')
            }
            onPress={() => void doMediaSave()}
          />
          <SheetRow
            icon="share-social-outline"
            label={t('profile.sharePost')}
            onPress={() => void doMediaShare()}
          />
        </View>
      </BottomSheet>

      {/* شيت الأفاتار: عرض الصورة / تعديل الملف.
          (مش AvatarPreview: زرار «مراسلة» فيه كان هيفتح محادثة مع
          نفسي — getOrCreateConversation مفيهوش حماية ضد ده.) */}
      <BottomSheet visible={avatarSheetOpen} onClose={() => setAvatarSheetOpen(false)}>
        <View style={styles.avatarSheetBody}>
          <Avatar uri={avatar} name={shownNameOf(profile)} size={96} />
          <Text style={styles.avatarSheetName}>{shownNameOf(profile)}</Text>
          <View style={styles.avatarSheetRow}>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('profile.viewPhoto')}
                icon="image-outline"
                onPress={() => {
                  setAvatarSheetOpen(false);
                  openAvatarViewer();
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('profile.editProfile')}
                icon="pencil-outline"
                variant="ghost"
                onPress={() => {
                  setAvatarSheetOpen(false);
                  router.push('/edit-profile');
                }}
              />
            </View>
          </View>
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** صف في شيت الخيارات — نفس نمط Discover */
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

/** خلية في شبكة الصور والفيديوهات */
function ProfileMediaCell({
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
      style={styles.photoCell}
      activeOpacity={0.85}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
      onLongPress={() => {
        if (!onLongPress) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onLongPress(post);
      }}
      delayLongPress={350}>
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
  /** الشريط العلوي: الزوار في البداية + ⋮ في النهاية في العربي والإنجليزي */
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
    fontFamily: fonts.family.arabic,
  },
  /** الهوية: أفاتار في البداية + نص جنبه */
  identityRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    marginTop: spacing.lg,
  },
  identityText: {
    flex: 1,
    justifyContent: 'center',
    gap: 2,
  },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    fontFamily: fonts.family.arabic,
  },
  handle: {
    color: colors.faint,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
  },
  /** شريحة مستوى مدمجة — مش شريط (item 27) */
  levelChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  levelChipText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    fontFamily: fonts.family.arabic,
  },
  bio: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
    marginTop: spacing.sm,
    lineHeight: fonts.lineHeights.body,
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing.xl,
    marginTop: spacing.lg,
  },
  stat: { alignItems: 'flex-start', minWidth: 64 },
  statNum: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
  statLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.family.arabic,
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  /** زرارا حبوب — مملية لافندر / محدّدة بخط رفيع */
  actionPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderRadius: radius.full,
    paddingVertical: spacing.md,
  },
  actionPillFilled: { backgroundColor: colors.primaryCalm },
  actionPillFilledText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
  actionPillOutlined: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  actionPillOutlinedText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
  tabsRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  contentTabWrap: { flex: 1, alignItems: 'center' },
  contentTabIndicator: {
    width: 24,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 2,
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
  },
  photoGrid: {
    marginTop: spacing.sm,
  },
  photoRow: {
    flexDirection: 'row',
    gap: 2,
    marginTop: 2,
  },
  photoCell: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  photoCellPad: {
    flex: 1,
    aspectRatio: 1,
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
  sheetList: {
    paddingBottom: spacing.sm,
  },
  avatarSheetBody: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  avatarSheetName: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    marginTop: spacing.sm,
  },
  avatarSheetRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.md,
    alignSelf: 'stretch',
  },
});
