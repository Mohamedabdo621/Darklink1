import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { I18nManager, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { appAlert, appPrompt } from '../../lib/dialog';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Chip, GlowCard, NeonButton, Screen, Skeleton } from '../../components/ui';
import { GlassIconChip } from '../../components/GlassIconButton';
import { Avatar } from '../../components/Avatar';
import { formatTimeAr } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { giftEmoji, giftImage } from '../../lib/giftAssets';
import type { Post, PublicProfile } from '../../lib/types';
import { getOrCreateConversation } from '../../services/chat';
import { fetchUserLevel } from '../../services/economy';
import { fetchFollowing, fetchTimeline, postMediaUrl, toggleFollow } from '../../services/timeline';
import { recordProfileVisit } from '../../services/features';
import { avatarSignedUrl } from '../../services/profile';
import {
  blockUser,
  fetchPublicProfile,
  fetchReceivedGifts,
  isBlockedByMe,
  reportUser,
  unblockUser,
  type ReceivedGiftSummary,
} from '../../services/social';
import { fonts, radius, spacing } from '../../theme';
import { supabase } from '../../lib/supabase';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
export default function UserProfile() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile: me } = useAuth();
  const [user, setUser] = useState<PublicProfile | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [gifts, setGifts] = useState<ReceivedGiftSummary[]>([]);
  const [blocked, setBlocked] = useState(false);
  const [seenText, setSeenText] = useState<string | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  // REDESIGN 2026-12-05 — حالة المتابعة + منشورات المستخدم للشبكة
  const [following, setFollowing] = useState(false);
  const [postsCount, setPostsCount] = useState<number | null>(null);
  const [userPosts, setUserPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [tab, setTab] = useState<'grid' | 'saved'>('grid');

  const load = useCallback(async () => {
    if (!id || !me) return;
    // الـ id ممكن يكون الكود العام (A-1…) أو UUID قديم — الملف بيرجع
    // الـ UUID الداخلي، وباقي الطلبات (هدايا/مستوى/حظر/زيارة) بتستخدمه.
    const u = await fetchPublicProfile(id);
    if (!u) {
      setUser(null);
      setLoaded(true);
      return;
    }
    // الملف المجهول (مش أنا): مفيش حاجة بتتكشف غير الاسم المستعار —
    // الهدايا والمستوى والصورة مبتتجابش أصلًا عشان متتسربش للعرض.
    const anonView = me.id !== u.id && u.identity_mode === 'anonymous';
    const [g, b] = await Promise.all([
      anonView
        ? Promise.resolve([] as ReceivedGiftSummary[])
        : fetchReceivedGifts(u.id),
      isBlockedByMe(me.id, u.id),
    ]);
    setUser(u);
    setGifts(g);
    setBlocked(b);
    setLevel(anonView ? null : await fetchUserLevel(u.id));
    if (!anonView) {
      try {
        const fl = await fetchFollowing(me.id);
        setFollowing(fl.some((x) => x.user_id === u.id));
      } catch {
        // تجاهل — زرار المتابعة بيفضل "تابِع"
      }
      try {
        const c = await supabase
          .from('posts')
          .select('id', { count: 'exact', head: true })
          .eq('author_id', u.id);
        setPostsCount(c.count ?? null);
      } catch {
        // تجاهل
      }
      // منشورات المستخدم للشبكة: أول صفحة من الفيد العام ومفلترة عليه
      // (مفيش RPC لمنشورات مستخدم معيّن لسه — باك-إند)
      try {
        const tl = await fetchTimeline(undefined, 'all', null);
        setUserPosts(tl.filter((x) => x.author_id === u.id));
      } catch {
        // تجاهل
      }
      if (me.id === u.id) {
        try {
          setSavedPosts(await fetchTimeline(undefined, 'saved'));
        } catch {
          // تجاهل
        }
      }
    }
    setAvatar(anonView ? null : await avatarSignedUrl(u.avatar_url));
    recordProfileVisit(u.id);
    if (u.last_seen_at) {
      const seen = new Date(u.last_seen_at);
      setSeenText(
        Date.now() - seen.getTime() < 90000
          ? `● ${t('chat.online')}`
          : `${t('chat.lastSeen')} ${formatTimeAr(seen)}`,
      );
    } else setSeenText(null);
    setLoaded(true);
  }, [id, me, t]);

  useEffect(() => {
    // تحميل الملف عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!me)
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: spacing.lg }}>
          <Skeleton circle height={104} width={104} />
        </View>
        <Skeleton height={24} width="50%" style={{ marginTop: spacing.md, alignSelf: 'center' }} />
        <Skeleton height={90} style={{ marginTop: spacing.lg }} />
      </Screen>
    );
  if (loaded && !user) {
    return (
      <Screen title={t('userProfile.title')}>
        <Text style={styles.notFound}>{t('userProfile.notFound')}</Text>
      </Screen>
    );
  }
  if (!user)
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: spacing.lg }}>
          <Skeleton circle height={104} width={104} />
        </View>
        <Skeleton height={24} width="50%" style={{ marginTop: spacing.md, alignSelf: 'center' }} />
        <Skeleton height={90} style={{ marginTop: spacing.lg }} />
      </Screen>
    );

  // الملف المجهول (مش أنا): الزاير يشوف الاسم المستعار بس — الصورة
  // واليوزر والبايو والاهتمامات والمتابَعين وآخر ظهور والمستوى وVIP
  // والهدايا كلها مخفية عشان محدش يعرف مين ده. أنا بشوف ملفي كامل عادي.
  const anonView = me.id !== user.id && user.identity_mode === 'anonymous';

  const onFollow = async () => {
    const res = await toggleFollow(user.id);
    if (res.ok && res.following !== undefined) setFollowing(res.following);
    else if (res.ok) setFollowing((v) => !v);
  };

  const onMenu = () => {
    appAlert(user.shown_name, undefined, [
      {
        text: blocked ? t('userProfile.unblock') : t('userProfile.block'),
        onPress: () => void toggleBlock(),
      },
      { text: t('userProfile.report'), onPress: () => report() },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const startChat = async () => {
    const cid = await getOrCreateConversation(user.id, me.identity_mode);
    if (!cid) {
      appAlert(t('common.error'), t('chat.blockedNotice'));
      return;
    }
    router.push({ pathname: '/chat/[id]', params: { id: cid } });
  };

  const toggleBlock = async () => {
    const ok = blocked
      ? await unblockUser(me.id, user.id)
      : await blockUser(me.id, user.id);
    if (ok) {
      if (!blocked) appAlert(t('userProfile.blocked'));
      setBlocked(!blocked);
    }
  };

  const report = () => {
    appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason'),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        const ok = await reportUser(me.id, user.id, reason.trim());
        if (ok) appAlert('✓', t('userProfile.reportSent'));
      },
    );
  };

  const isMine = me.id === user.id;
  const joined = new Date(user.created_at).toLocaleDateString(
    I18nManager.isRTL ? 'ar-EG' : 'en-US',
    { month: 'short', year: 'numeric' },
  );
  const gridPosts = tab === 'grid' ? userPosts : savedPosts;

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* الغلاف — تدرج بنفسجي مؤقت (مفيش حقل غلاف في القاعدة لسه) */}
        <View style={styles.coverWrap}>
          <LinearGradient
            colors={['#7C3AED', '#4C1D95', '#1E1033']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.cover}
          />
          <TouchableOpacity
            onPress={() => router.back()}
            hitSlop={8}
            style={styles.coverBack}>
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity onPress={onMenu} hitSlop={8} style={styles.coverMenu}>
            <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
        <View style={styles.headRow}>
          <View style={styles.avatarRing}>
            <TouchableOpacity
              activeOpacity={avatar ? 0.7 : 1}
              onPress={() => {
                if (avatar && !anonView) {
                  router.push({
                    pathname: '/media-viewer',
                    params: { url: avatar, type: 'image' },
                  });
                }
              }}>
              <Avatar uri={avatar} name={user.shown_name} size={104} />
            </TouchableOpacity>
            {!anonView && user.is_vip ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark" size={14} color="#fff" />
              </View>
            ) : null}
          </View>
          <View style={{ flex: 1, paddingTop: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.name} numberOfLines={1}>
                {user.shown_name}
                {!anonView && user.is_vip ? ' 👑' : ''}
              </Text>
              {!anonView && user.follows_me ? (
                <View style={styles.followsYouBadge}>
                  <Text style={styles.followsYouText}>يتابعك</Text>
                </View>
              ) : null}
            </View>
            {!anonView && user.username ? (
              <Text style={{ color: colors.faint }}>@{user.username}</Text>
            ) : null}
          </View>
        </View>
        {!anonView && user.bio ? <Text style={styles.bio}>{user.bio}</Text> : null}
        {!anonView ? (
          <View style={styles.metaRow}>
            <Ionicons name="calendar-outline" size={15} color={colors.muted} />
            <Text style={styles.metaText}>
              {t('profile.joined')} {joined}
            </Text>
          </View>
        ) : null}
        {!anonView && seenText ? (
          <Text style={{ color: colors.faint, fontSize: fonts.sizes.xs, marginTop: spacing.sm }}>
            {seenText}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: spacing.sm }}>
          <Chip
            label={
              user.identity_mode === 'anonymous'
                ? `🕶 ${t('common.anonymous')}`
                : `🌐 ${t('common.public')}`
            }
          />
          {!anonView && user.is_vip ? <Chip label="👑 VIP" gold /> : null}
          {!anonView && level ? <Chip label={`⭐ ${t('level.level')} ${level}`} /> : null}
        </View>
        {!anonView && user.interests?.length ? (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 6,
              marginTop: spacing.sm,
            }}>
            {user.interests.map((k) => (
              <Chip key={k} label={t(`interests.${k}`)} />
            ))}
          </View>
        ) : null}

        {/* إحصائيات */}
        {!anonView ? (
          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{postsCount !== null ? postsCount : '—'}</Text>
              <Text style={styles.statLabel}>{t('profile.posts')}</Text>
            </View>
            <TouchableOpacity
              style={styles.stat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: user.id, type: 'followers' },
                })
              }>
              <Text style={styles.statNum}>
                {user.followers_count !== undefined ? user.followers_count : '—'}
              </Text>
              <Text style={styles.statLabel}>{t('profile.followers')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.stat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: user.id, type: 'following' },
                })
              }>
              <Text style={styles.statNum}>
                {user.following_count !== undefined ? user.following_count : '—'}
              </Text>
              <Text style={styles.statLabel}>{t('profile.following')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* أزرار الإجراءات: تابِع / رسالة / هدية — زي الصورة */}
        {!isMine ? (
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[styles.followBtn, following && styles.followBtnActive]}
              onPress={() => void onFollow()}
              activeOpacity={0.85}>
              <Ionicons
                name="person-add-outline"
                size={18}
                color={following ? colors.text : '#fff'}
              />
              <Text
                style={[styles.followBtnText, following && { color: colors.text }]}>
                {following ? t('discover.following') : t('discover.follow')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.msgBtn} onPress={() => void startChat()} activeOpacity={0.85}>
              <Ionicons name="chatbubble-outline" size={18} color={colors.text} />
              <Text style={styles.msgBtnText}>{t('profile.sendMessage')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.giftBtn}
              onPress={() =>
                router.push({ pathname: '/gift-picker', params: { userId: user.id } })
              }
              activeOpacity={0.85}>
              <Ionicons name="gift-outline" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* تبويبا الشبكة / المحفوظ — مفيش ريلز. المحفوظ لملفي أنا بس. */}
        {!anonView ? (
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
            {isMine ? (
              <TouchableOpacity
                style={[styles.tabBtn, tab === 'saved' && styles.tabBtnActive]}
                onPress={() => setTab('saved')}>
                <Ionicons
                  name="bookmark-outline"
                  size={22}
                  color={tab === 'saved' ? colors.primaryBright : colors.muted}
                />
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {!anonView ? (
          gridPosts.length > 0 ? (
            <View style={styles.grid}>
              {gridPosts.map((p) => (
                <UserGridCell key={p.id} post={p} />
              ))}
            </View>
          ) : (
            <Text style={styles.empty}>
              {tab === 'grid' ? t('timeline.noPosts') : t('profile.noSaved')}
            </Text>
          )
        ) : null}

        {/* الكود العام للحساب (A-1…) — دوسة بتنسخه */}
        {!anonView && user.public_code ? (
          <TouchableOpacity
            style={styles.accountIdRow}
            onPress={async () => {
              await Clipboard.setStringAsync(user.public_code as string);
              appAlert('✓', t('profile.accountIdCopied'));
            }}>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
              {t('profile.accountId')}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}>
              <Text
                style={{
                  color: colors.text,
                  fontSize: fonts.sizes.sm,
                  fontFamily: 'monospace',
                }}>
                {user.public_code}
              </Text>
              <Ionicons name="copy-outline" size={14} color={colors.muted} />
            </View>
          </TouchableOpacity>
        ) : null}

        {!anonView ? (
        <>
        <View style={styles.sectionRow}>
          <GlassIconChip name="gift-outline" size={15} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('userProfile.receivedGifts')}
          </Text>
        </View>
        {gifts.length === 0 ? (
          <Text style={{ color: colors.muted }}>{t('userProfile.noGifts')}</Text>
        ) : (
          <View style={styles.giftGrid}>
            {gifts.map((g) => (
              <View key={g.name_key} style={styles.giftItem}>
                {giftImage(g.asset) ? (
                  <Image source={giftImage(g.asset)} style={styles.giftImg} />
                ) : giftEmoji(g.asset) ? (
                  <Text style={{ fontSize: 34 }}>{giftEmoji(g.asset)}</Text>
                ) : null}
                <Text style={{ color: colors.text, fontSize: fonts.sizes.xs }}>
                  {t(`gifts.${g.name_key}`)} ×{g.total}
                </Text>
              </View>
            ))}
          </View>
        )}
        </>
        ) : null}

        <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
          {!isMine ? (
            <NeonButton
              title={t('transfer.title')}
              icon="swap-horizontal-outline"
              variant="ghost"
              onPress={() =>
                router.push({
                  pathname: '/transfer',
                  params: { userId: user.id, name: user.shown_name },
                })
              }
            />
          ) : null}
        </View>

        <GlowCard style={{ marginTop: spacing.lg, marginBottom: spacing.xl }}>
          <TouchableOpacity style={styles.row} onPress={toggleBlock}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="ban-outline" size={14} danger />
              <Text style={{ color: colors.danger, fontSize: fonts.sizes.md }}>
                {blocked ? t('userProfile.unblock') : t('userProfile.block')}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={report}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="flag-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('userProfile.report')}
              </Text>
            </View>
          </TouchableOpacity>
        </GlowCard>
      </ScrollView>
    </Screen>
  );
}

/** خلية شبكة ملف المستخدم: صورة + عدّاد لايك؛ النصي بيظهر نصّه */
function UserGridCell({ post }: { post: Post }) {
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
        <Text style={styles.gridLikeText}>{post.likes_count}</Text>
      </View>
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  notFound: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: 80,
    fontSize: fonts.sizes.md,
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
  },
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
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    alignItems: 'center',
  },
  followBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#7C3AED',
    borderRadius: radius.lg,
    paddingVertical: 12,
  },
  followBtnActive: { backgroundColor: colors.surfaceLight, borderWidth: 1, borderColor: colors.stroke },
  followBtnText: { color: '#fff', fontWeight: fonts.weights.bold, fontSize: fonts.sizes.md },
  msgBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    paddingVertical: 12,
  },
  msgBtnText: { color: colors.text, fontWeight: fonts.weights.bold, fontSize: fonts.sizes.md },
  giftBtn: {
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
  /** شارة «يتابعك» — بتظهر جنب الاسم لما صاحب الملف بيتابعني */
  followsYouBadge: {
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: 'rgba(168,85,247,0.15)',
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  followsYouText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700' },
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
  bio: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    marginTop: spacing.md,
    lineHeight: 22,
  },
  section: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  /** صف عنوان قسم: شريحة أيقونة زجاجية + العنوان */
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  giftGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  giftItem: { alignItems: 'center', width: 72, gap: 4 },
  giftImg: { width: 56, height: 56, borderRadius: 12 },
  row: { paddingVertical: spacing.md },
  accountIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.md,
  },
});
