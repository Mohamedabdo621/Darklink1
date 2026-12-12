import React, { useCallback, useState, useMemo } from 'react';
import { I18nManager, Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { TabSwipe } from '../../components/TabSwipe';
import { WebPageScroll } from '../../components/WebPageScroll';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { GlassIconChip } from '../../components/GlassIconButton';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { AppDialogButton } from '../../lib/dialog';
import { shownNameOf } from '../../lib/types';
import { fetchTimeline } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import PostCard from '../../components/PostCard';
import type { Post } from '../../lib/types';
import { avatarSignedUrl } from '../../services/profile';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function ProfileTab() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, activeIdentityId } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  /** عدّادات المتابعة — بتيجي من get_public_profile (null لحد ما الهجرة تتطبق) */
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  /** أول تحميل اكتمل؟ — الأرقام بتبدأ 0، فقبل التحميل لازم هياكل مش 0/0 */
  const [firstLoaded, setFirstLoaded] = useState(false);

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

  /** مشاركة البوستر: نص جاهز فيه الكود والرابط (نفس محتوى البوستر).
   *  تصدير البوستر كصورة فعلية محتاج react-native-view-shot — مش
   *  مثبّتة، فمفيش تثبيت جديد هنا؛ المشاركة النصية هي المتاحة دلوقتي. */
  const sharePoster = async () => {
    if (!inviteCode) return;
    await Share.share({
      message:
        '🌙 DARKLINK — انضم عن طريقي!\n' +
        `كود الدعوة: ${inviteCode}\n` +
        `الرابط: ${inviteLink}`,
    });
  };

  const copyInviteCode = async () => {
    if (!inviteCode) return;
    await Clipboard.setStringAsync(inviteCode);
    appAlert('✓', t('referral.copied'));
  };

  /** قائمة ⋮ العلوية — نفس نمط قائمة ••• بتاعة البوست (appAlert):
   *  تعديل الملف + لوحة الإدارة (للأدمن بس) + إعدادات الخصوصية. */
  const onTopMenu = useCallback(() => {
    const items: AppDialogButton[] = [
      { text: t('profile.editProfile'), onPress: () => router.push('/edit-profile') },
    ];
    if (profile?.is_admin) {
      items.push({ text: t('admin.title'), onPress: () => router.push('/admin') });
    }
    items.push(
      { text: t('profile.privacySettings'), onPress: () => router.push('/edit-profile') },
      { text: t('common.cancel'), style: 'cancel' },
    );
    appAlert(t('profile.options'), undefined, items);
  }, [profile?.is_admin, t]);

  const load = useCallback(async () => {
    if (!profile) return;
    setAvatar(await avatarSignedUrl(profile.avatar_url));
    setMyPosts((await fetchTimeline(undefined, 'mine')).slice(0, 3));
    const pub = await fetchPublicProfile(profile.id);
    if (pub) {
      setFollowersCount(pub.followers_count ?? null);
      setFollowingCount(pub.following_count ?? null);
    }
    setFirstLoaded(true);
  }, [profile]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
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
      <Screen>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* الشريط العلوي: «مين زار بروفايلي» شمال + قائمة ⋮ يمين.
            في RTL أول عنصر بيروح يمين، فترتيب العناصر [⋮، الزوار]
            بيحط ⋮ يمين والزوار شمال في العربي والإنجليزي. */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onTopMenu} hitSlop={8} style={styles.menuButton}>
            <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.visitorsChip}
            onPress={() => router.push('/profile-visitors')}>
            <Ionicons name="eye-outline" size={18} color={colors.accent} />
            <Text style={styles.visitorsChipText}>{t('visitors.title')}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ alignItems: 'center', marginTop: spacing.md }}>
          <TouchableOpacity
            activeOpacity={avatar ? 0.7 : 1}
            onPress={() => {
              if (avatar) {
                router.push({
                  pathname: '/media-viewer',
                  params: { url: avatar, type: 'image' },
                });
              }
            }}>
            <Avatar uri={avatar} name={shownNameOf(profile)} size={110} />
          </TouchableOpacity>
          <Text style={styles.name}>
            {shownNameOf(profile)}
          </Text>
          <Text style={{ color: colors.faint }}>@{profile.anonymous_alias}</Text>
          {/* عدّادات المتابعة — دوسة بتفتح قائمة الأسماء */}
          <View style={styles.followRow}>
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
              <Text style={styles.followLabel}>المتابعون</Text>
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
              <Text style={styles.followLabel}>يتابع</Text>
            </TouchableOpacity>
          </View>
        </View>

        <GlowCard style={{ marginTop: spacing.lg }}>
          <InfoRow
            label={t('profile.accountId')}
            value={profile.public_code ?? '—'}
            mono
            onCopy={
              profile.public_code
                ? async () => {
                    await Clipboard.setStringAsync(profile.public_code as string);
                    appAlert('✓', t('profile.accountIdCopied'));
                  }
                : undefined
            }
          />
          <InfoRow
            label={t('profile.username')}
            value={profile.username ? `@${profile.username}` : '—'}
          />
          <InfoRow label={t('profile.bio')} value={profile.bio ?? t('profile.noBio')} />
          <InfoRow
            label={t('profile.memberSince')}
            value={new Date(profile.created_at).toLocaleDateString()}
          />
        </GlowCard>

        {/* منشوراتي — المثبّت أولاً */}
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
                  router.push({ pathname: '/post/[id]', params: { id: pp.id } })
                }
              />
            ))}
          </View>
        ) : null}

        {/* الدعوات — رابط وكود بس، من غير مكافآت */}
        <GlowCard style={{ marginTop: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <GlassIconChip name="share-social-outline" size={14} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md }}>
              {t('referral.title')}
            </Text>
          </View>
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 4, lineHeight: 19 }}>
            {t('referral.desc')}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: spacing.sm,
            }}>
            <Text
              selectable
              style={{
                color: colors.gold,
                fontSize: fonts.sizes.lg,
                fontWeight: fonts.weights.black,
                letterSpacing: 1,
              }}>
              {inviteCode}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('referral.share')}
                icon="paper-plane-outline"
                onPress={shareInvite}
              />
            </View>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('referral.copy')}
                icon="copy-outline"
                variant="ghost"
                onPress={copyInviteCode}
              />
            </View>
          </View>
          {/* بوستر الدعوة — بطاقة جاهزة للمشاركة (كود + رابط).
              تصديرها كصورة محتاج react-native-view-shot (مش مثبّتة)؛
              زرار "مشاركة البوستر" بيشارك نفس المحتوى كنص دلوقتي. */}
          {firstLoaded && inviteCode ? (
            <View style={{ marginTop: spacing.md }}>
              <LinearGradient
                colors={['#7c3aed', '#a855f7', '#d946ef']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.poster}>
                <Text style={styles.posterLogo}>DARKLINK 🌙</Text>
                <Text style={styles.posterTag}>انضم لـ DARKLINK!</Text>
                <Text style={styles.posterCode}>{inviteCode}</Text>
                <Text style={styles.posterLink} numberOfLines={1}>
                  {inviteLink}
                </Text>
                <Text style={styles.posterName}>{shownNameOf(profile)}</Text>
              </LinearGradient>
              <View style={{ height: spacing.sm }} />
              <NeonButton
                title="مشاركة البوستر"
                icon="share-social-outline"
                variant="ghost"
                onPress={sharePoster}
              />
            </View>
          ) : null}
        </GlowCard>

        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته (الشريط 62px +
            مسافة 8px أسفله). */}
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </WebPageScroll>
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
            textAlign: I18nManager.isRTL ? 'left' : 'right',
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
    flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  menuButton: { padding: 8, borderRadius: 20 },
  visitorsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.stroke,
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
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    marginTop: spacing.md,
  },
  followRow: {
    flexDirection: 'row',
    gap: spacing.xl,
    marginTop: spacing.md,
  },
  followStat: { alignItems: 'center' },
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
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  /** صف عنوان قسم: شريحة أيقونة زجاجية + العنوان */
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  poster: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: 'center',
    gap: 6,
  },
  posterLogo: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    letterSpacing: 3,
  },
  posterTag: { color: colors.onPrimary, fontSize: fonts.sizes.md, fontWeight: '700' },
  posterCode: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.hero,
    fontWeight: fonts.weights.black,
    letterSpacing: 2,
    marginTop: spacing.sm,
  },
  posterLink: { color: colors.onPrimary, opacity: 0.85, fontSize: fonts.sizes.xs },
  posterName: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    marginTop: spacing.sm,
  },
});
