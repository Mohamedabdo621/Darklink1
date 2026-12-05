// REDESIGN 2026-12-05 — الملف الشخصي زي الصورة 4:
// غلاف + أفاتار بحلقة بنفسجي وشارة تحقق، الاسم/@اليوزر/النبذة/
// تاريخ الانضمام، إحصائيات (منشورات/متابِعون/أتابَع)، أزرار إجراءات،
// وتبويبان بس: الشبكة / المحفوظ (مفيش ريلز خالص).
// ملاحظات بيانات: مفيش حقل غلاف ولا موقع في القاعدة — الغلاف تدرج
// بنفسجي مؤقت، وسطر الموقع متشال لحد ما الباك-إند يضيفه. المحفظة
// والمكافأة اليومية والمستوى والدعوات والإنجازات (اللي كانت في
// الرئيسية) بقت هنا تحت التبويبات عشان تفضل شغالة.
import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { I18nManager, Image, Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { TabSwipe } from '../../components/TabSwipe';
import { WebPageScroll } from '../../components/WebPageScroll';
import { useTranslation } from 'react-i18next';
import { Chip, GlowCard, NeonButton, Screen } from '../../components/ui';
import { Skeleton } from '../../components/Skeleton';
import { GlassIconChip } from '../../components/GlassIconButton';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { supabase } from '../../lib/supabase';
import { shownNameOf, type Post, type Wallet } from '../../lib/types';
import {
  checkAchievements,
  claimDailyReward,
  fetchDailyStatus,
  fetchMyAchievements,
  ACHIEVEMENT_KEYS,
  type DailyStatus,
} from '../../services/features';
import { fetchMyLevel, fetchMyReferralCount, type MyLevel } from '../../services/economy';
import { fetchMyReferralStats, fetchTimeline, postMediaUrl } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import PostCard from '../../components/PostCard';
import { avatarSignedUrl } from '../../services/profile';
import { fonts, gradients, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

type ProfileGridTab = 'grid' | 'saved';

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export default function ProfileTab() {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [received, setReceived] = useState(0);
  const [sent, setSent] = useState(0);
  const [achievements, setAchievements] = useState<string[]>([]);
  const [myLevel, setMyLevel] = useState<MyLevel | null>(null);
  const [refCode, setRefCode] = useState('');
  const [refCount, setRefCount] = useState(0);
  const [refEarned, setRefEarned] = useState(0);
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [postsCount, setPostsCount] = useState<number | null>(null);
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  const [firstLoaded, setFirstLoaded] = useState(false);
  const [tab, setTab] = useState<ProfileGridTab>('grid');
  // المحفظة + المكافأة اليومية (منقولين من الرئيسية)
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [daily, setDaily] = useState<DailyStatus | null>(null);
  const [claiming, setClaiming] = useState(false);

  const inviteLink = `https://darklinkeg.vercel.app/r/${refCode}`;

  const shareInvite = async () => {
    if (!refCode) return;
    await Share.share({
      message: t('referral.shareText', { code: refCode, link: inviteLink }),
    });
  };

  const sharePoster = async () => {
    if (!refCode) return;
    await Share.share({
      message:
        '🌙 DARKLINK — انضم عن طريقي وخد 25 جوهرة هدية!\n' +
        `كود الدعوة: ${refCode}\n` +
        `الرابط: ${inviteLink}`,
    });
  };

  const copyInviteCode = async () => {
    if (!refCode) return;
    await Clipboard.setStringAsync(refCode);
    appAlert('✓', t('referral.copied'));
  };

  const load = useCallback(async () => {
    if (!profile) return;
    setAvatar(await avatarSignedUrl(profile.avatar_url));
    setAchievements(await fetchMyAchievements(profile.id));
    setMyLevel(await fetchMyLevel());
    const mine = await fetchTimeline(undefined, 'mine');
    setMyPosts(mine);
    setSavedPosts(await fetchTimeline(undefined, 'saved'));
    const pub = await fetchPublicProfile(profile.id);
    if (pub) {
      setFollowersCount(pub.followers_count ?? null);
      setFollowingCount(pub.following_count ?? null);
    }
    const stats = await fetchMyReferralStats();
    if (stats) {
      setRefCode(stats.code);
      setRefCount(stats.invited);
      setRefEarned(stats.gems_earned);
    } else {
      setRefCount(await fetchMyReferralCount(profile.id));
    }
    const r = await supabase
      .from('gift_sends')
      .select('id', { count: 'exact', head: true })
      .eq('receiver_id', profile.id);
    const s = await supabase
      .from('gift_sends')
      .select('id', { count: 'exact', head: true })
      .eq('sender_id', profile.id);
    setReceived(r.count ?? 0);
    setSent(s.count ?? 0);
    // عدّاد المنشورات — لو فشل، بنقع على طول القايمة المحمّلة
    try {
      const c = await supabase
        .from('posts')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', profile.id);
      setPostsCount(c.count ?? mine.length);
    } catch {
      setPostsCount(mine.length);
    }
    // المحفظة + المكافأة اليومية (من الرئيسية)
    const { data: w } = await supabase
      .from('wallets')
      .select('*')
      .eq('user_id', profile.id)
      .single();
    if (w) setWallet(w as Wallet);
    setDaily(await fetchDailyStatus());
    const fresh = await checkAchievements();
    if (fresh.length) {
      appAlert(
        t('achievements.unlocked'),
        fresh.map((k) => '• ' + t(`achievements.${k}`)).join('\n'),
      );
    }
    setFirstLoaded(true);
  }, [profile, t]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const onClaim = async () => {
    setClaiming(true);
    const res = await claimDailyReward();
    setClaiming(false);
    if (res?.claimed) {
      appAlert(
        t('home.dailyTitle'),
        `${t('home.dailyGot')} ${res.amount} 💎 — ${res.streak} ${t('home.streakDays')}`,
      );
      load();
    }
  };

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

  const joined = new Date(profile.created_at).toLocaleDateString(
    I18nManager.isRTL ? 'ar-EG' : 'en-US',
    { month: 'short', year: 'numeric' },
  );
  const gridPosts = tab === 'grid' ? myPosts : savedPosts;

  return (
    <TabSwipe current="profile">
      <Screen>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* الغلاف — تدرج بنفسجي مؤقت (مفيش حقل غلاف في القاعدة لسه) */}
        <View style={styles.coverWrap}>
          <LinearGradient
            colors={['#7C3AED', '#4C1D95', '#1E1033']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.cover}
          />
          <TouchableOpacity
            onPress={() => router.push('/settings')}
            hitSlop={8}
            style={styles.coverMenu}>
            <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push('/edit-profile')}
            hitSlop={8}
            style={styles.coverBack}>
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
        <View style={styles.headRow}>
          <View style={styles.avatarRing}>
            <Avatar uri={avatar} name={shownNameOf(profile)} size={104} />
            {profile.is_vip ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark" size={14} color="#fff" />
              </View>
            ) : null}
          </View>
          <View style={{ flex: 1, paddingTop: spacing.md }}>
            <Text style={styles.name} numberOfLines={1}>
              {shownNameOf(profile)}
              {profile.is_vip ? ' 👑' : ''}
            </Text>
            <Text style={styles.username}>
              @{profile.username ?? profile.anonymous_alias}
            </Text>
          </View>
        </View>
        {profile.bio ? (
          <Text style={styles.bio}>{profile.bio}</Text>
        ) : null}
        <View style={styles.metaRow}>
          <Ionicons name="calendar-outline" size={15} color={colors.muted} />
          <Text style={styles.metaText}>
            {t('profile.joined')} {joined}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: spacing.sm }}>
          <Chip
            label={
              profile.identity_mode === 'anonymous'
                ? `🕶 ${t('common.anonymous')}`
                : `🌐 ${t('common.public')}`
            }
          />
          {profile.is_vip ? <Chip label="👑 VIP" gold /> : null}
        </View>

        {/* إحصائيات */}
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statNum}>
              {postsCount !== null ? postsCount : '—'}
            </Text>
            <Text style={styles.statLabel}>{t('profile.posts')}</Text>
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
              {followersCount !== null ? formatCount(followersCount) : '—'}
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
              {followingCount !== null ? formatCount(followingCount) : '—'}
            </Text>
            <Text style={styles.statLabel}>{t('profile.following')}</Text>
          </TouchableOpacity>
        </View>

        {/* أزرار الإجراءات */}
        <View style={styles.actionsRow}>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('profile.editProfile')}
              onPress={() => router.push('/edit-profile')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('profile.wallet')}
              icon="diamond-outline"
              variant="ghost"
              onPress={() => router.push('/(tabs)/wallet')}
            />
          </View>
          <TouchableOpacity
            style={styles.iconAction}
            onPress={shareInvite}
            hitSlop={8}>
            <Ionicons name="share-social-outline" size={22} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* تبويبا الشبكة / المحفوظ — مفيش ريلز */}
        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tabBtn, tab === 'grid' && styles.tabBtnActive]}
            onPress={() => setTab('grid')}>
            <Ionicons
              name="grid-outline"
              size={22}
              color={tab === 'grid' ? colors.primaryBright : colors.muted}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabBtn, tab === 'saved' && styles.tabBtnActive]}
            onPress={() => setTab('saved')}>
            <Ionicons
              name="bookmark-outline"
              size={22}
              color={tab === 'saved' ? colors.primaryBright : colors.muted}
            />
          </TouchableOpacity>
        </View>

        {/* الشبكة */}
        {gridPosts.length > 0 ? (
          <View style={styles.grid}>
            {gridPosts.map((p) => (
              <GridCell key={p.id} post={p} />
            ))}
          </View>
        ) : (
          <Text style={styles.empty}>
            {tab === 'grid' ? t('timeline.noPosts') : t('profile.noSaved')}
          </Text>
        )}

        {/* منشوراتي الكاملة (نص + تفاعلات) */}
        {tab === 'grid' && myPosts.length > 0 ? (
          <View style={{ marginTop: spacing.lg }}>
            <Text style={styles.sectionTitle}>{t('profile.myPosts')}</Text>
            {myPosts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                currentUserId={profile.id}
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

        {/* المحفظة + المكافأة اليومية */}
        <GlowCard style={{ marginTop: spacing.lg }}>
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
          {daily?.claimable ? (
            <View style={{ marginTop: spacing.md }}>
              <NeonButton
                title={t('home.dailyClaim')}
                onPress={onClaim}
                loading={claiming}
              />
            </View>
          ) : null}
        </GlowCard>

        {/* المستوى والخبرة */}
        {myLevel ? (
          <GlowCard style={{ marginTop: spacing.lg }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <GlassIconChip name="star-outline" size={14} color={colors.gold} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md }}>
                  {t('level.level')} {myLevel.level}
                </Text>
              </View>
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
          </GlowCard>
        ) : null}

        {/* الهدايا */}
        <View style={styles.statsRow}>
          <GlowCard style={styles.stat}>
            {!firstLoaded ? (
              <Skeleton width="50%" height={26} borderRadius={8} />
            ) : (
              <Text style={styles.statNum}>{received}</Text>
            )}
            <View style={styles.statLabelRow}>
              <GlassIconChip name="gift-outline" size={13} />
              <Text style={styles.statLabel}>{t('profile.giftsReceived')}</Text>
            </View>
          </GlowCard>
          <GlowCard style={styles.stat}>
            {!firstLoaded ? (
              <Skeleton width="50%" height={26} borderRadius={8} />
            ) : (
              <Text style={styles.statNum}>{sent}</Text>
            )}
            <View style={styles.statLabelRow}>
              <GlassIconChip name="paper-plane-outline" size={13} />
              <Text style={styles.statLabel}>{t('profile.giftsSent')}</Text>
            </View>
          </GlowCard>
        </View>

        {/* الدعوات */}
        <GlowCard style={{ marginTop: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <GlassIconChip name="gift-outline" size={14} />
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
              {refCode}
            </Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
              {t('referral.invited', { count: refCount })}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <GlassIconChip name="diamond-outline" size={13} color={colors.gold} />
            <Text style={{ color: colors.gold, fontSize: fonts.sizes.sm, fontWeight: '700' }}>
              {t('referral.earned', { count: refEarned })}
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
          {firstLoaded && refCode ? (
            <View style={{ marginTop: spacing.md }}>
              <LinearGradient
                colors={resolved === 'classic' ? [...gradients.classicGold] : ['#7c3aed', '#a855f7', '#d946ef']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.poster}>
                <Text style={styles.posterLogo}>DARKLINK 🌙</Text>
                <Text style={styles.posterTag}>انضم وخد 25 جوهرة هدية!</Text>
                <Text style={styles.posterCode}>{refCode}</Text>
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

        {/* الإنجازات */}
        <View style={styles.sectionTitleRow}>
          <GlassIconChip name="trophy-outline" size={15} color={colors.gold} />
          <Text style={[styles.sectionTitle, { marginTop: 0, marginBottom: 0 }]}>
            {t('achievements.title')}
          </Text>
        </View>
        <View style={styles.achGrid}>
          {ACHIEVEMENT_KEYS.map((k) => {
            const has = achievements.includes(k);
            return (
              <View key={k} style={[styles.achItem, !has && { opacity: 0.35 }]}>
                <Ionicons
                  name={has ? 'trophy' : 'lock-closed-outline'}
                  size={24}
                  color={has ? colors.gold : colors.muted}
                />
                <Text style={styles.achLabel}>{t(`achievements.${k}`)}</Text>
              </View>
            );
          })}
        </View>

        <View style={{ gap: spacing.md, marginTop: spacing.lg, marginBottom: spacing.xl }}>
          <NeonButton
            title={t('visitors.title')}
            icon="eye-outline"
            variant="ghost"
            onPress={() => router.push('/profile-visitors')}
          />
          <NeonButton
            title={t('quests.title')}
            icon="list-outline"
            variant="ghost"
            onPress={() => router.push('/quests')}
          />
          {profile.is_admin ? (
            <NeonButton
              title={t('admin.title')}
              icon="construct-outline"
              variant="gold"
              onPress={() => router.push('/admin')}
            />
          ) : null}
          <NeonButton
            title={t('profile.privacySettings')}
            variant="ghost"
            onPress={() => router.push('/edit-profile')}
          />
        </View>
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </WebPageScroll>
    </Screen>
    </TabSwipe>
  );
}

/** خلية شبكة: صورة + عدّاد لايك؛ المنشور النصي بيظهر نصّه على خلفية سادة */
function GridCell({ post }: { post: Post }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (post.media_type === 'image' && post.media_path) {
      postMediaUrl(post.media_path).then((u) => {
        if (live) setUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [post.media_path, post.media_type]);
  return (
    <TouchableOpacity
      style={styles.gridCell}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
      activeOpacity={0.85}>
      {url ? (
        <Image source={{ uri: url }} style={styles.gridImg} resizeMode="cover" />
      ) : (
        <View style={[styles.gridImg, styles.gridTextCell]}>
          <Text style={styles.gridText} numberOfLines={4}>
            {post.body}
          </Text>
        </View>
      )}
      <View style={styles.gridLike}>
        <Ionicons name="heart-outline" size={13} color="#fff" />
        <Text style={styles.gridLikeText}>{formatCount(post.likes_count)}</Text>
      </View>
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  coverWrap: { marginHorizontal: -spacing.lg, marginTop: -spacing.md, position: 'relative' },
  cover: { height: 190, width: '100%' },
  coverBack: {
    position: 'absolute',
    top: 12,
    start: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverMenu: {
    position: 'absolute',
    top: 12,
    end: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: -52,
  },
  avatarRing: {
    borderWidth: 3,
    borderColor: '#7C3AED',
    borderRadius: 999,
    padding: 3,
    backgroundColor: colors.bg,
  },
  verifiedBadge: {
    position: 'absolute',
    bottom: 2,
    end: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#7C3AED',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg,
  },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
  },
  username: { color: colors.muted, fontSize: fonts.sizes.md, marginTop: 2 },
  bio: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 22, marginTop: spacing.sm },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  metaText: { color: colors.muted, fontSize: fonts.sizes.sm },
  statsRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
  },
  stat: { flex: 1, alignItems: 'center' },
  statNum: { color: colors.text, fontSize: fonts.sizes.xl, fontWeight: fonts.weights.black },
  statLabel: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  statLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    alignItems: 'center',
  },
  iconAction: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.stroke,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.stroke,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: { borderBottomColor: '#7C3AED' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginTop: 3 },
  gridCell: { width: '32.6%', aspectRatio: 1, borderRadius: 4, overflow: 'hidden' },
  gridImg: { width: '100%', height: '100%' },
  gridTextCell: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
  },
  gridText: { color: colors.text, fontSize: fonts.sizes.sm, textAlign: 'center' },
  gridLike: {
    position: 'absolute',
    bottom: 6,
    start: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  gridLikeText: { color: '#fff', fontSize: fonts.sizes.xs, fontWeight: '700' },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
    fontSize: fonts.sizes.md,
  },
  balance: {
    color: colors.text,
    fontSize: fonts.sizes.hero,
    fontWeight: fonts.weights.black,
    marginTop: 4,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  achGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  achItem: {
    width: '31%',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 5,
  },
  achLabel: {
    color: colors.text,
    fontSize: fonts.sizes.xs,
    textAlign: 'center',
    lineHeight: 15,
  },
  levelBarBg: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surfaceLight,
    overflow: 'hidden',
    marginTop: spacing.sm,
  },
  levelBarFill: { height: '100%', backgroundColor: colors.gold, borderRadius: 4 },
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
