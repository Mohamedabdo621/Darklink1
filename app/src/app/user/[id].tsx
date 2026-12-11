import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { appAlert, appPrompt } from '../../lib/dialog';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Chip, Screen, Skeleton } from '../../components/ui';
import { GlassIconChip } from '../../components/GlassIconButton';
import { Avatar } from '../../components/Avatar';
import { StoryRing } from '../../components/StoryRing';
import { formatTimeAr } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import type { PublicProfile } from '../../lib/types';
import { getOrCreateConversation } from '../../services/chat';
import { fetchUserLevel } from '../../services/levels';
import { recordProfileVisit } from '../../services/profile-visits';
import { avatarSignedUrl } from '../../services/profile';
import {
  blockUser,
  fetchPublicProfile,
  isBlockedByMe,
  reportUser,
  unblockUser,
} from '../../services/social';
import { toggleFollow } from '../../services/timeline';
import { fetchStories, fetchMyViewedStoryIds } from '../../services/stories';
import { fonts, radius, spacing } from '../../theme';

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
  const [blocked, setBlocked] = useState(false);
  const [seenText, setSeenText] = useState<string | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  // بند 23: هل أنا بتابع صاحب الملف؟ (i_follow من get_public_profile
  // عند الوكيل A — لسه مش واصل، فالقيمة الافتراضية false لحد ما يوصل).
  const [iFollow, setIFollow] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** البند 69: حارس دوسة مزدوجة على زر المراسلة */
  const [chatBusy, setChatBusy] = useState(false);
  /** البند 82: مؤشر نسخ عابر بدل نافذة منبثقة حاجبة */
  const [copiedCode, setCopiedCode] = useState(false);
  /** البند 21: هل صاحب الملف عنده ستوري نشطة؟ (لحلقة الستوري) */
  const [userStory, setUserStory] = useState<{ has: boolean; seen: boolean }>({
    has: false,
    seen: true,
  });

  const load = useCallback(async () => {
    if (!id || !me) return;
    // الـ id ممكن يكون الكود العام (A-1…) أو UUID قديم — الملف بيرجع
    // الـ UUID الداخلي، وباقي الطلبات (مستوى/حظر/زيارة) بتستخدمه.
    const u = await fetchPublicProfile(id);
    if (!u) {
      setUser(null);
      setLoaded(true);
      return;
    }
    const b = await isBlockedByMe(me.id, u.id);
    setUser(u);
    setBlocked(b);
    setIFollow((u as PublicProfile & { i_follow?: boolean }).i_follow ?? false);
    setLevel(await fetchUserLevel(u.id));
    setAvatar(await avatarSignedUrl(u.avatar_url));
    // البند 21: ستوري صاحب الملف النشطة + هل اتشافت
    const [stories, viewed] = await Promise.all([
      fetchStories(),
      fetchMyViewedStoryIds(me.id),
    ]);
    const theirStories = stories.filter((s) => s.user_id === u.id);
    setUserStory({
      has: theirStories.length > 0,
      seen:
        theirStories.length === 0 ||
        theirStories.every((s) => viewed.has(s.id)),
    });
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

  const onToggleFollow = async () => {
    if (followBusy || !user) return;
    setFollowBusy(true);
    const prev = iFollow;
    setIFollow(!prev);
    const res = await toggleFollow(user.id);
    setFollowBusy(false);
    if (res.ok && res.following !== undefined) {
      setIFollow(res.following);
      // عدّاد المتابعين بيتحدّث مع إعادة التحميل
      setUser((cur) =>
        cur
          ? {
              ...cur,
              followers_count: Math.max(
                0,
                (cur.followers_count ?? 0) + (res.following ? 1 : -1),
              ),
            }
          : cur,
      );
    } else {
      setIFollow(prev);
    }
  };

  const startChat = async () => {
    // البند 69: حارس دوسة مزدوجة — الزر بيتعطّل أثناء إنشاء المحادثة
    if (chatBusy) return;
    setChatBusy(true);
    try {
      const cid = await getOrCreateConversation(user.id);
      if (!cid) {
        appAlert(t('common.error'), t('chat.blockedNotice'));
        return;
      }
      router.push({ pathname: '/chat/[id]', params: { id: cid } });
    } finally {
      setChatBusy(false);
    }
  };

  const toggleBlock = async () => {
    if (blocked) {
      const ok = await unblockUser(me.id, user.id);
      if (ok) setBlocked(false);
      return;
    }
    // البند 69: الحظر بتأكيد — قرار خصوصية مبيتاخدش بدوسة عارضة
    appAlert(t('userProfile.blockConfirmTitle'), t('userProfile.blockConfirmBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('userProfile.block'),
        style: 'destructive',
        onPress: async () => {
          const ok = await blockUser(me.id, user.id);
          if (!ok) return;
          setBlocked(true);
          // تراجع فوري بعد الحظر — فك الحظر بعدين من الإعدادات
          appAlert(t('userProfile.blocked'), t('userProfile.blockedUndoHint'), [
            { text: t('common.cancel'), style: 'cancel' },
            {
              text: t('userProfile.undo'),
              onPress: async () => {
                if (await unblockUser(me.id, user.id)) setBlocked(false);
              },
            },
          ]);
        },
      },
    ]);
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

  return (
    <Screen title={user.shown_name}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', marginTop: spacing.lg }}>
          <TouchableOpacity
            activeOpacity={userStory.has ? 0.7 : avatar ? 0.7 : 1}
            onPress={() => {
              if (userStory.has) {
                // البند 21: الدوسة على الصورة بتفتح ستوري صاحب الملف
                router.push({
                  pathname: '/story-viewer',
                  params: { userId: user.id },
                });
              } else if (avatar) {
                router.push({
                  pathname: '/media-viewer',
                  params: { url: avatar, type: 'image', source: 'profile' },
                });
              }
            }}>
            {userStory.has ? (
              <StoryRing uri={avatar} name={user.shown_name} size={104} seen={userStory.seen} />
            ) : (
              <Avatar uri={avatar} name={user.shown_name} size={104} />
            )}
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.md }}>
            <Text style={[styles.name, { marginTop: 0 }]}>{user.shown_name}</Text>
            {user.follows_me ? (
              <View style={styles.followsYouBadge}>
                <Text style={styles.followsYouText}>{t('userProfile.followsYou')}</Text>
              </View>
            ) : null}
          </View>
          {user.username ? (
            <Text style={{ color: colors.faint }}>@{user.username}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: spacing.sm }}>
            {level ? <Chip label={`⭐ ${t('level.level')} ${level}`} /> : null}
          </View>
          {/* عدّادات المتابعة — دوسة بتفتح قائمة الأسماء */}
          <View style={styles.followRow}>
            <TouchableOpacity
              style={styles.followStat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: user.id, type: 'followers' },
                })
              }>
              <Text style={styles.followNum}>
                {user.followers_count !== undefined ? user.followers_count : '—'}
              </Text>
              <Text style={styles.followLabel}>{t('userProfile.followers')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.followStat}
              onPress={() =>
                router.push({
                  pathname: '/follow-list',
                  params: { userId: user.id, type: 'following' },
                })
              }>
              <Text style={styles.followNum}>
                {user.following_count !== undefined ? user.following_count : '—'}
              </Text>
              <Text style={styles.followLabel}>{t('userProfile.followingTab')}</Text>
            </TouchableOpacity>
          </View>
          {seenText ? (
            <Text style={{ color: colors.faint, fontSize: fonts.sizes.xs, marginTop: spacing.sm }}>
              {seenText}
            </Text>
          ) : null}
          {user.bio ? <Text style={styles.bio}>{user.bio}</Text> : null}
          {user.interests?.length ? (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 6,
                justifyContent: 'center',
                marginTop: spacing.sm,
              }}>
              {user.interests.map((k) => (
                <Chip key={k} label={t(`interests.${k}`)} />
              ))}
            </View>
          ) : null}
        </View>

        {/* الكود العام للحساب (A-1…) — دوسة بتنسخه؛ البند 82:
            مؤشر نسخ عابر بدل نافذة منبثقة حاجبة */}
        {user.public_code ? (
          <TouchableOpacity
            style={styles.accountIdRow}
            onPress={async () => {
              await Clipboard.setStringAsync(user.public_code as string);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 1500);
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
              {copiedCode ? (
                <Text style={{ color: colors.success, fontSize: fonts.sizes.sm }}>
                  ✓ {t('profile.accountIdCopied')}
                </Text>
              ) : (
                <Ionicons name="copy-outline" size={14} color={colors.muted} />
              )}
            </View>
          </TouchableOpacity>
        ) : null}

        {me.id !== user.id ? (
          <View style={styles.actionRow}>
            {/* البند 68: زر متابعة موحّد — متابعة = تعبئة أساسية،
                أتابعه/أصدقاء = محيطي محايد (النص بس اللي بيتغيّر)،
                ومؤشر أثناء الانشغال بدل الدوسة الميتة */}
            <TouchableOpacity
              style={[
                styles.followBtn,
                iFollow ? styles.followBtnOutline : styles.followBtnFollow,
                followBusy && { opacity: 0.6 },
              ]}
              onPress={() => void onToggleFollow()}
              disabled={followBusy}>
              {followBusy ? (
                <ActivityIndicator
                  size="small"
                  color={iFollow ? colors.text : colors.onPrimary}
                />
              ) : (
                <Text
                  style={[
                    styles.followBtnText,
                    iFollow && { color: colors.text },
                  ]}>
                  {iFollow && user.follows_me
                    ? t('userProfile.friends')
                    : iFollow
                      ? t('userProfile.following')
                      : t('userProfile.follow')}
                </Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.messageBtn, chatBusy && { opacity: 0.6 }]}
              onPress={() => void startChat()}
              disabled={chatBusy}>
              {chatBusy ? (
                <ActivityIndicator size="small" color={colors.text} />
              ) : (
                <Ionicons name="chatbubble-outline" size={18} color={colors.text} />
              )}
              <Text style={styles.messageBtnText}>{t('profile.sendMessage')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={{ marginTop: spacing.lg, marginBottom: spacing.xl }}>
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
        </View>
      </ScrollView>
    </Screen>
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
  },
  name: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    marginTop: spacing.md,
  },
  /** شارة «يتابعك» — بتظهر جنب الاسم لما صاحب الملف بيتابعني */
  followsYouBadge: {
    backgroundColor: 'rgba(168,85,247,0.15)',
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  /** بند 23: زراران بعرض نص الشاشة تحت العدّادات */
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  followBtn: {
    flex: 1,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  /** البند 68: متابعة = تعبئة أساسية؛ أتابعه/أصدقاء = محيطي محايد */
  followBtnFollow: { backgroundColor: colors.primary },
  followBtnOutline: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  followBtnText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  messageBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  messageBtnText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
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
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    marginTop: spacing.md,
    lineHeight: 22,
  },
  row: {
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  accountIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
  },
});
