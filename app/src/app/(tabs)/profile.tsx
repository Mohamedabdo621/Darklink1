import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { I18nManager, Platform, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Copy, Heart, Lock, Menu, Mic, Pencil, Trophy } from 'lucide-react-native';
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
import { shownNameOf } from '../../lib/types';
import {
  fetchMyLevel,
  fetchMyReferralCount,
  type MyLevel,
} from '../../services/economy';
import { fetchMyReferralStats, fetchTimeline, postMediaUrl } from '../../services/timeline';
import { fetchPublicProfile } from '../../services/social';
import { fetchWallet } from '../../services/wallet';
import type { Post } from '../../lib/types';
import { ACHIEVEMENT_KEYS, fetchMyAchievements } from '../../services/features';
import { avatarSignedUrl } from '../../services/profile';
import { fonts, gradients, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

type ProfileTabKey = 'posts' | 'photos' | 'saved';

// البروفايل — إعادة تصميم 2026-12-04 (ستايل المعاينة v2):
// صورة كبيرة في النص + 3 إحصائيات (متابعون/يتابع/إجمالي الإعجابات
// محسوب من بوستاتي من غير أي تغيير في القاعدة) + تبويبات
// منشورات/صور/محفوظ بجريد صور. المستوى والهدايا والدعوات
// والإنجازات لسه موجودين تحت الجريد — متشالوش.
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
  const [totalLikes, setTotalLikes] = useState(0);
  const [gems, setGems] = useState<number | null>(null);
  const [tab, setTab] = useState<ProfileTabKey>('posts');
  /** عدّادات المتابعة — بتيجي من get_public_profile (null لحد ما الهجرة تتطبق) */
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  /** أول تحميل اكتمل؟ — الأرقام بتبدأ 0، فقبل التحميل لازم هياكل مش 0/0 */
  const [firstLoaded, setFirstLoaded] = useState(false);

  const inviteLink = `https://darklinkeg.vercel.app/r/${refCode}`;

  const shareInvite = async () => {
    if (!refCode) return;
    await Share.share({
      message: t('referral.shareText', { code: refCode, link: inviteLink }),
    });
  };

  /** مشاركة البوستر: نص جاهز فيه الكود والرابط (نفس محتوى البوستر).
   *  تصدير البوستر كصورة فعلية محتاج react-native-view-shot — مش
   *  مثبّتة، فمفيش تثبيت جديد هنا؛ المشاركة النصية هي المتاحة دلوقتي. */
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
    // كل بوستاتي (صفحات ورا بعض) — عشان إجمالي الإعجابات والجريد
    const all: Post[] = [];
    let before: string | undefined;
    for (let i = 0; i < 10; i++) {
      const rows = await fetchTimeline(before, 'mine');
      all.push(...rows);
      if (rows.length < 20) break;
      before = rows[rows.length - 1]?.created_at;
    }
    setMyPosts(all);
    // إجمالي الإعجابات = مجموع likes_count بتاع بوستاتي (من غير هجرة)
    setTotalLikes(all.reduce((sum, p) => sum + (p.likes_count ?? 0), 0));
    setSavedPosts(await fetchTimeline(undefined, 'saved'));
    const w = await fetchWallet(profile.id);
    setGems(w?.balance ?? null);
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

  const gridPosts =
    tab === 'posts' ? myPosts : tab === 'photos' ? myPosts.filter((p) => p.media_type === 'image' && p.media_path) : savedPosts;

  return (
    <TabSwipe current="profile">
      <Screen>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* هيدر موحّد: أيقونة شمال، العنوان في النص، تعديل يمين */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.push('/settings')} hitSlop={8}>
            <Menu size={26} color={colors.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('tabs.profile')}</Text>
          <TouchableOpacity onPress={() => router.push('/edit-profile')} hitSlop={8}>
            <Pencil size={24} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View style={{ alignItems: 'center', marginTop: spacing.sm }}>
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
            <Avatar uri={avatar} name={shownNameOf(profile)} size={120} />
          </TouchableOpacity>
          {/* شارة VIP جنب الاسم نفسه (الشريحة اللي تحت لسه موجودة) */}
          <Text style={styles.name}>
            {shownNameOf(profile)}
            {profile.is_vip ? ' 👑' : ''}
          </Text>
          <Text style={{ color: colors.faint, fontFamily: fonts.families.inter }}>
            @{profile.anonymous_alias}
          </Text>
          {profile.bio ? (
            <Text style={styles.bio}>{profile.bio}</Text>
          ) : null}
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
          {/* 3 إحصائيات: المتابعون / يتابع / إجمالي الإعجابات */}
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
              <Text style={styles.followLabel}>{t('profile.followers')}</Text>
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
              <Text style={styles.followLabel}>{t('profile.following')}</Text>
            </TouchableOpacity>
            <View style={styles.followStat}>
              <Text style={styles.followNum}>
                {firstLoaded ? totalLikes : '—'}
              </Text>
              <Text style={styles.followLabel}>{t('profile.totalLikes')}</Text>
            </View>
          </View>
          {/* تعديل الملف (بدل "متابعة" — دي صفحتي أنا) */}
          <View style={{ width: '100%', marginTop: spacing.md }}>
            <NeonButton
              title={t('profile.editProfile')}
              onPress={() => router.push('/edit-profile')}
            />
          </View>
        </View>

        {/* المحفظة — اتنقلت هنا من التبويب الملغي */}
        <GlowCard style={{ marginTop: spacing.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <GlassIconChip name="diamond-outline" size={14} />
              <Text style={{ color: colors.muted }}>{t('profile.walletBalance')}</Text>
            </View>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.lg, fontFamily: fonts.families.jakartaBold }}>
              {gems === null ? '—' : `${gems} 💎`}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('profile.openStore')}
                icon="cart-outline"
                onPress={() => router.push('/store')}
              />
            </View>
            <View style={{ flex: 1 }}>
              <NeonButton
                title={t('profile.openWallet')}
                icon="diamond-outline"
                variant="ghost"
                onPress={() => router.push('/(tabs)/wallet')}
              />
            </View>
          </View>
        </GlowCard>

        {/* تبويبات: منشورات / صور / محفوظ */}
        <View style={styles.tabsRow}>
          {(
            [
              { key: 'posts', label: t('profile.tabPosts') },
              { key: 'photos', label: t('profile.tabPhotos') },
              { key: 'saved', label: t('profile.tabSaved') },
            ] as const
          ).map((item) => (
            <TouchableOpacity
              key={item.key}
              style={[styles.gridTab, tab === item.key && styles.gridTabOn]}
              onPress={() => setTab(item.key)}>
              <Text style={[styles.gridTabText, tab === item.key && styles.gridTabTextOn]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {!firstLoaded ? (
          <View style={styles.grid}>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} height={160} borderRadius={radius.lg} style={{ width: '47%' }} />
            ))}
          </View>
        ) : gridPosts.length === 0 ? (
          <Text style={styles.empty}>
            {tab === 'photos' ? t('profile.noPhotos') : tab === 'saved' ? t('profile.noSaved') : t('timeline.noPosts')}
          </Text>
        ) : (
          <View style={styles.grid}>
            {gridPosts.map((p) => (
              <View key={p.id} style={styles.gridCell}>
                <ProfileGridCard post={p} />
              </View>
            ))}
          </View>
        )}

        {/* معلومات الحساب */}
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
          <InfoRow
            label={t('profile.memberSince')}
            value={new Date(profile.created_at).toLocaleDateString()}
          />
        </GlowCard>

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
                <Text style={{ color: colors.text, fontFamily: fonts.families.jakartaBold, fontSize: fonts.sizes.md }}>
                  {t('level.level')} {myLevel.level}
                </Text>
              </View>
              <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.inter }}>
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

        {/* الدعوات */}
        <GlowCard style={{ marginTop: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <GlassIconChip name="gift-outline" size={14} />
            <Text style={{ color: colors.text, fontFamily: fonts.families.jakartaBold, fontSize: fonts.sizes.md }}>
              {t('referral.title')}
            </Text>
          </View>
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 4, lineHeight: 19, fontFamily: fonts.families.jakarta }}>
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
                fontFamily: fonts.families.jakartaExtraBold,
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
            <Text style={{ color: colors.gold, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakartaBold }}>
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
          {/* بوستر الدعوة — بطاقة جاهزة للمشاركة (كود + رابط + مكافأة).
              تصديرها كصورة محتاج react-native-view-shot (مش مثبّتة)؛
              زرار "مشاركة البوستر" بيشارك نفس المحتوى كنص دلوقتي. */}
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
                {has ? (
                  <Trophy size={24} color={colors.gold} />
                ) : (
                  <Lock size={24} color={colors.muted} />
                )}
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
        {/* مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
            المحتوى، ومن غيرها آخر العناصر بتقعد تحته (الشريط 62px +
            مسافة 8px أسفله). */}
        <View style={{ height: Platform.OS === 'web' ? 100 : 0 }} />
      </WebPageScroll>
    </Screen>
    </TabSwipe>
  );
}

/** كارت بوست في الجريد: صورة (لو فيه) وإلا بطاقة نص، + عدد اللايكات */
function ProfileGridCard({ post }: { post: Post }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [url, setUrl] = useState<string | null>(null);
  const hasImage = post.media_type === 'image' && post.media_path;
  useEffect(() => {
    if (!hasImage) return;
    let live = true;
    postMediaUrl(post.media_path).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [hasImage, post.media_path]);
  return (
    <TouchableOpacity
      style={styles.gridCard}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      {hasImage ? (
        url ? (
          <Image
            source={{ uri: url }}
            style={styles.gridImg}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={url}
          />
        ) : (
          <View style={[styles.gridImg, { backgroundColor: colors.surfaceLight }]} />
        )
      ) : (
        <View style={styles.gridTextCard}>
          {post.media_type === 'voice' ? (
            <Mic size={26} color={colors.primaryBright} />
          ) : null}
          <Text style={styles.gridText} numberOfLines={5}>
            {post.body || '…'}
          </Text>
        </View>
      )}
      <View style={styles.gridLikes}>
        <Heart size={14} color={colors.vibelyPink} fill={colors.vibelyPink} />
        <Text style={styles.gridLikesText}>{post.likes_count}</Text>
      </View>
    </TouchableOpacity>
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
      <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakarta }}>{label}</Text>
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
            <Copy size={16} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  headerTitle: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
  },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontFamily: fonts.families.jakartaExtraBold,
    marginTop: spacing.md,
  },
  bio: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
    textAlign: 'center',
    marginTop: spacing.sm,
    lineHeight: 22,
    paddingHorizontal: spacing.lg,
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
    fontFamily: fonts.families.jakartaExtraBold,
  },
  followLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.inter,
    marginTop: 2,
  },
  tabsRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.stroke,
  },
  gridTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  gridTabOn: { borderBottomColor: colors.primary },
  gridTabText: { color: colors.muted, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold },
  gridTabTextOn: { color: colors.primaryBright },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginTop: spacing.md,
  },
  gridCell: { width: '47%' },
  gridCard: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  gridImg: { width: '100%', aspectRatio: 1, backgroundColor: colors.surfaceLight },
  gridTextCard: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: colors.surfaceLight,
    padding: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  gridText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.jakarta,
    lineHeight: 19,
    textAlign: 'center',
  },
  gridLikes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  gridLikesText: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.jakartaBold },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.lg,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
  },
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
    fontFamily: fonts.families.jakartaBold,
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
    fontFamily: fonts.families.inter,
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
  statsRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  stat: { flex: 1, alignItems: 'center' },
  statNum: { color: colors.text, fontSize: fonts.sizes.xxl, fontFamily: fonts.families.jakartaExtraBold },
  statLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 2,
  },
  statLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.inter,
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
    fontFamily: fonts.families.jakartaExtraBold,
    letterSpacing: 3,
  },
  posterTag: { color: colors.onPrimary, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaBold },
  posterCode: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.hero,
    fontFamily: fonts.families.jakartaExtraBold,
    letterSpacing: 2,
    marginTop: spacing.sm,
  },
  posterLink: {
    color: colors.onPrimary,
    opacity: 0.85,
    fontSize: fonts.sizes.xs,
    fontFamily: fonts.families.inter,
  },
  posterName: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.jakartaBold,
    marginTop: spacing.sm,
  },
});
