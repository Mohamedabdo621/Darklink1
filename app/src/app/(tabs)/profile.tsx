import { pushOnce } from '../../lib/nav';
import React, { useCallback, useState, useMemo } from 'react';
import { Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { deferFocusWork } from '../../lib/deferFocusWork';
import { TabSwipe } from '../../components/TabSwipe';
import { TabBarScrollView } from '../../lib/tabBarScroll';
import { useTranslation } from 'react-i18next';
import { Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchMyLevel, type MyLevel } from '../../services/levels';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { stashMediaViewer } from '../../lib/mediaViewerHandoff';
import { useFollowRequestsCount } from '../../lib/useFollowRequestsCount';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function ProfileTab() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId } = useAuth();
  const followRequestsCount = useFollowRequestsCount();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  /** عدّادات المتابعة — بتيجي من get_public_profile (null لحد ما الهجرة تتطبق) */
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  /** المستوى والنقاط — اتنقل عرضه من الرئيسية للبروفايل (نفس الدالة) */
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
  /** عدد منشوراتي من نفس جلب «mine» الحالي (سقفه 20 من الخدمة) */
  const [myPostsCount, setMyPostsCount] = useState<number | null>(null);

  // كود الدعوة هو الكود العام للحساب (A-1…) — من غير مكافآت:
  // رابط الدعوة بيفتح التسجيل بس، ومفيش ربط أكواد ولا جواهر.
  const inviteCode = profile?.public_code ?? '';
  const inviteLink = `https://darklinkeg.vercel.app/r/${inviteCode}`;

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
        onPress: () => pushOnce('/follow-requests'),
      },
      { text: t('visitors.title'), onPress: () => pushOnce('/profile-visitors') },
    ];
    if (profile?.is_admin) {
      items.push({ text: t('admin.title'), onPress: () => pushOnce('/admin') });
    }
    items.push({ text: t('profile.settings'), onPress: () => pushOnce('/settings') });
    appAlert(t('profile.options'), undefined, items);
  };

  const load = useCallback(async () => {
    if (!profile) return;
    setAvatar(await avatarSignedUrl(profile.avatar_url));
    const mine = await fetchTimeline(undefined, 'mine');
    setMyPosts(mine.slice(0, 3));
    setMyPostsCount(mine.length);
    setMyLevel(await fetchMyLevel());
    const pub = await fetchPublicProfile(profile.id);
    if (pub) {
      setFollowersCount(pub.followers_count ?? null);
      setFollowingCount(pub.following_count ?? null);
    }
  }, [profile]);

  useFocusEffect(
    useCallback(() => deferFocusWork(() => void load()), [load]),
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

  return (
    <TabSwipe current="profile">
      {/* edgeToEdge: ميديا المنشورات من الحافة للحافة؛ الهوية وباقي المحتوى بهوامشه */}
      <Screen edgeToEdge>
      <TabBarScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 96 }}>
        {/* الشريط العلوي: اسم المستخدم + قائمة ⋮ (الدعوة والبوستر والزوار جواها) */}
        <View style={styles.topBar}>
          <Text style={styles.topUsername} numberOfLines={1}>
            @{profile.username ?? profile.anonymous_alias}
          </Text>
          <TouchableOpacity onPress={onTopMenu} hitSlop={2} style={styles.menuButton}>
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
            onPress={() => {
              if (avatar) {
                // تسليم في الذاكرة — مفيش رابط موقّع في باراميترات التنقل.
                // صورتي أنا: التحميل مسموح.
                pushOnce({
                  pathname: '/media-viewer',
                  params: {
                    h: stashMediaViewer({
                      items: [{ url: avatar, type: 'image' }],
                      index: 0,
                      downloadable: true,
                      viewOnce: false,
                    }),
                  },
                });
              }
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
                pushOnce({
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
                pushOnce({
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
        {profile.bio ? (
          <View style={{ marginTop: spacing.md, paddingHorizontal: spacing.md }}>
            <Text style={styles.bio}>{profile.bio}</Text>
          </View>
        ) : null}
        <View style={styles.identityBtns}>
          <TouchableOpacity
            style={[styles.identityBtn, styles.identityBtnMain]}
            onPress={() => pushOnce('/edit-profile')}>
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
            onPress={() => pushOnce('/follow-requests')}>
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
                    appAlert('', t('profile.accountIdCopied'), undefined, 'checkmark-circle-outline');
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
            value={new Date(profile.created_at).toLocaleDateString()}
          />
        </View>

        {/* منشوراتي — قائمة هادية تحت الهوية والمستوى والدعوة */}
        {myPosts.length > 0 ? (
          <View style={{ marginTop: spacing.lg }}>
            <Text style={styles.sectionTitle}>{t('profile.myPosts')}</Text>
            {myPosts.map((p) => (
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
                  pushOnce({ pathname: '/post/[id]', params: { id: pp.id } })
                }
              />
            ))}
          </View>
        ) : null}

        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته (الشريط 62px +
            مسافة 8px أسفله). */}
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </TabBarScrollView>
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
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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
          <TouchableOpacity onPress={onCopy} hitSlop={8}>
            <Ionicons name="copy-outline" size={16} color={colors.muted} />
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
    backgroundColor: 'rgba(124, 58, 237, 0.10)',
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
    height: 17,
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
    backgroundColor: 'rgba(124, 58, 237, 0.10)',
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 17,
    minHeight: 56,
  },
  requestsTitle: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  requestsDesc: { color: colors.muted, fontSize: fonts.sizes.xs + 1, marginTop: 2 },
  requestsBadge: {
    minWidth: 22,
    height: 22,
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
  followStat: { alignItems: 'center', minWidth: 56 },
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
