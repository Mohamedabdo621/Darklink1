import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { appAlert, appPrompt } from '../../lib/dialog';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Chip, RetryState, Screen, Skeleton } from '../../components/ui';
import { RollingCount } from '../../components/RollingCount';
import { Avatar } from '../../components/Avatar';
import { CircularAvatarViewer } from '../../components/CircularAvatarViewer';
import { formatTimeAr } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import type { Post, PublicProfile } from '../../lib/types';
import PostCard from '../../components/PostCard';
import { fetchFollowing, fetchUserPosts, toggleFollow } from '../../services/timeline';
import { getOrCreateConversation } from '../../services/chat';
import { readTabCache } from '../../lib/tabCache';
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
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

/** حقول الخصوصية/الحضور من get_public_profile (اختيارية لحد ما الهجرة تتطبق) */
type PrivacyProfile = PublicProfile & {
  is_private?: boolean;
  can_view?: boolean;
  follow_requested?: boolean;
  i_follow?: boolean;
  online?: boolean;
  last_seen_label?: string | null;
};
export default function UserProfile() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile: me, activeIdentityId } = useAuth();
  const [user, setUser] = useState<PrivacyProfile | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [avatarViewerOpen, setAvatarViewerOpen] = useState(false);
  const [blocked, setBlocked] = useState<boolean | null>(null);
  /** زر الرسالة أثناء إنشاء محادثة جديدة — مؤشر ظاهر وقفل دوسات */
  const [chatBusy, setChatBusy] = useState(false);
  const chatBusyRef = useRef(false);
  const [seenText, setSeenText] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(false);
  const [level, setLevel] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** فشل تحميل (ملف/منشورات) — خطأ صادق مع إعادة محاولة،
   *  مش «غير موجود» ولا «حساب خاص» ولا هياكل للأبد */
  const [loadError, setLoadError] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [requested, setRequested] = useState(false);
  const followBusyRef = React.useRef(false);

  const load = useCallback(async () => {
    if (!id || !me) return;
    setLoadError(false);
    try {
    // الـ id ممكن يكون الكود العام (A-1…) أو UUID قديم — الملف بيرجع
    // الـ UUID الداخلي، وباقي الطلبات (مستوى/حظر/زيارة) بتستخدمه.
    const u = (await fetchPublicProfile(id)) as PrivacyProfile | null;
    if (!u) {
      setUser(null);
      setLoaded(true);
      return;
    }
    // بالتوازي بدل التسلسل: الحظر والمتابعة والمستوى والصورة
    // طلبات مستقلة بعد ما الملف وصل — كانت ٤ موجات شبكة ورا بعض.
    // فشل فحص الحظر مش «غير محظور»: null مجهول، والمنشورات ما
    // تتجلبش ولا تتعرض لحد ما الحالة تتأكد.
    const needFollowing =
      u.id !== me.id && typeof u.i_follow !== 'boolean';
    const [blockRes, followingRes, levelRes, avatarRes] =
      await Promise.allSettled([
        isBlockedByMe(me.id, u.id),
        needFollowing ? fetchFollowing(me.id) : Promise.resolve(null),
        fetchUserLevel(u.id),
        avatarSignedUrl(u.avatar_url),
      ]);
    const b: boolean | null =
      blockRes.status === 'fulfilled' ? blockRes.value : null;
    if (u.id !== me.id) {
      // i_follow من الخادم؛ القائمة احتياطي لحد ما الهجرة تتطبق
      if (typeof u.i_follow === 'boolean') {
        setFollowing(u.i_follow);
      } else if (followingRes.status === 'fulfilled' && followingRes.value) {
        setFollowing(followingRes.value.some((f) => f.user_id === u.id));
      }
      setRequested(!!u.follow_requested);
    }
    setUser(u);
    setBlocked(b);
    if (levelRes.status === 'fulfilled') setLevel(levelRes.value);
    if (avatarRes.status === 'fulfilled') setAvatar(avatarRes.value);
    // فشل أي طلب جانبي = خطأ صادق وإعادة محاولة، والمعروض يفضل —
    // مش قيم فاضية بتتظاهر إنها الحقيقة.
    if (
      (needFollowing && followingRes.status === 'rejected') ||
      levelRes.status === 'rejected' ||
      avatarRes.status === 'rejected'
    ) {
      setLoadError(true);
    }
    recordProfileVisit(u.id);
    // الحضور من الخادم: online + last_seen_label التقريبي؛
    // last_seen_at الدقيق بييجي للأصدقاء بس. الاحتياطي للخادم القديم.
    const labelText: Record<string, string> = ar
      ? { recently: 'مؤخرًا', within_week: 'خلال أسبوع', within_month: 'خلال شهر', long_ago: 'منذ فترة' }
      : { recently: 'recently', within_week: 'within a week', within_month: 'within a month', long_ago: 'a while ago' };
    if (typeof u.online === 'boolean' || u.last_seen_label) {
      setIsOnline(!!u.online);
      setSeenText(
        u.online
          ? t('chat.online')
          : u.last_seen_label && labelText[u.last_seen_label]
            ? `${t('chat.lastSeen')} ${labelText[u.last_seen_label]}`
            : u.last_seen_at
              ? `${t('chat.lastSeen')} ${formatTimeAr(new Date(u.last_seen_at))}`
              : null,
      );
    } else if (u.last_seen_at) {
      const seen = new Date(u.last_seen_at);
      const online = Date.now() - seen.getTime() < 90000;
      setIsOnline(online);
      setSeenText(
        online ? t('chat.online') : `${t('chat.lastSeen')} ${formatTimeAr(seen)}`,
      );
    } else {
      setIsOnline(false);
      setSeenText(null);
    }
    setLoaded(true);
    // منشوراته ووسائطه تحت الهوية — من نفس بيانات التايم لاين
    // بخصوصيتها وحظرها، بلا أي تجاوز.
    const lockedNow =
      u.id !== me.id && !!u.is_private && u.can_view === false;
    if (b === false && !lockedNow) {
      try {
        setPosts(await fetchUserPosts(u.id));
        setPostsLoaded(true);
      } catch {
        // فشل الشبكة: المنشورات المعروضة تفضل، ومفيش postsLoaded
        // بيتعلم كأن مفيش منشورات فعلًا — خطأ صريح + إعادة محاولة
        setLoadError(true);
      }
    } else {
      setPosts([]);
      setPostsLoaded(true);
    }
    } catch {
      // فشل الشبكة: الملف المعروض يفضل زي ما هو بدل «مش موجود»
      // أو قيم فاضية (الخدمات بترمي بدل null/[] صالحة). بلا ملف
      // معروض، الخطأ بيظهر صريح مع إعادة محاولة بدل هياكل أبدية.
      setLoadError(true);
    }
  }, [id, me, t, ar]);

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
    return loadError ? (
      <Screen title={t('userProfile.title')}>
        <RetryState
          icon="cloud-offline-outline"
          text={t('common.loadFailed')}
          onRetry={() => void load()}
        />
      </Screen>
    ) : (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: spacing.lg }}>
          <Skeleton circle height={104} width={104} />
        </View>
        <Skeleton height={24} width="50%" style={{ marginTop: spacing.md, alignSelf: 'center' }} />
        <Skeleton height={90} style={{ marginTop: spacing.lg }} />
      </Screen>
    );

  const isSelf = user.id === me.id;
  // حساب خاص لغير المتابِع: قفل، بلا منشورات ولا قوائم — الأعداد باينة
  const locked = !isSelf && !!user.is_private && following !== true;
  const onFollow = async () => {
    if (followBusyRef.current) return;
    followBusyRef.current = true;
    const res = (await toggleFollow(user.id).finally(() => {
      followBusyRef.current = false;
    })) as {
      ok: boolean;
      following?: boolean;
      requested?: boolean;
    };
    if (res.ok && typeof res.following === 'boolean') {
      const delta = (res.following ? 1 : 0) - (following ? 1 : 0);
      setFollowing(res.following);
      setRequested(!!res.requested);
      if (delta !== 0) {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                followers_count: Math.max(0, (prev.followers_count ?? 0) + delta),
              }
            : prev,
        );
      }
    }
  };
  const shareProfile = async () => {
    if (!user.public_code) return;
    await Share.share({
      message: t('misc.inviteShareOther', { code: user.public_code, link: `https://darklinkeg.vercel.app/r/${user.public_code}` }),
    });
  };
  const onTopMenu = () => {
    appAlert(user.shown_name, undefined, [
      { text: t('userProfile.report'), onPress: report },
      {
        text:
          blocked === null
            ? ar
              ? 'حالة الحظر غير مؤكدة'
              : 'Block status unverified'
            : blocked
              ? t('userProfile.unblock')
              : t('userProfile.block'),
        style: 'destructive',
        onPress: toggleBlock,
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const startChat = async () => {
    if (chatBusyRef.current) return;
    // محادثة موجودة أصلًا في كاش قائمة الشاتات: دخول فوري بلا أي
    // انتظار شبكة — نفس إصلاح دوسة الشات في القائمة.
    try {
      const cached = await readTabCache<
        { conversationId: string | null; otherId: string }[]
      >(`tabcache:chats:${me.id}`);
      const known = cached?.data.find(
        (r) => r.otherId === user.id && r.conversationId,
      );
      if (known?.conversationId) {
        router.push({ pathname: '/chat/[id]', params: { id: known.conversationId } });
        return;
      }
    } catch {
      // كاش غير مقروء — نكمل للمسار العادي
    }
    // محادثة جديدة فعلًا: إنشاء على الخادم بمؤشر ظاهر، والفشل صادق —
    // «محظور» بس لو الحظر مؤكد، وغير كده خطأ شبكة/عام مش تهمة حظر.
    chatBusyRef.current = true;
    setChatBusy(true);
    try {
      const cid = await getOrCreateConversation(user.id);
      if (!cid) {
        appAlert(
          t('common.error'),
          blocked ? t('chat.blockedNotice') : t('common.loadFailed'),
        );
        return;
      }
      router.push({ pathname: '/chat/[id]', params: { id: cid } });
    } finally {
      chatBusyRef.current = false;
      setChatBusy(false);
    }
  };

  const toggleBlock = async () => {
    if (blocked === null) {
      appAlert(t('common.error'));
      return;
    }
    // فك الحظر فوري بلا تأكيد — التأكيد قبل الحظر بس (ضغطة مقصودة).
    if (blocked) {
      if (await unblockUser(me.id, user.id)) setBlocked(false);
      return;
    }
    appAlert(t('userProfile.block'), t('chat.blockedNotice'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('userProfile.block'),
        style: 'destructive',
        onPress: async () => {
          if (await blockUser(me.id, user.id)) {
            appAlert(t('userProfile.blocked'));
            setBlocked(true);
          }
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
        if (ok) appAlert(t('common.success'), t('userProfile.reportSent'));
      },
    );
  };

  return (
    <Screen edgeToEdge>
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* الشريط العلوي زي الملف العادي: @اسم المستخدم + ⋮ (والرجوع لأنها شاشة داخلية) */}
        <View style={styles.topBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 1 }}>
            <TouchableOpacity onPress={() => router.back()} hitSlop={8} style={styles.menuButton} accessibilityLabel={t('misc.a11yBack')}>
              <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
            </TouchableOpacity>
            <Text style={styles.topUsername} numberOfLines={1}>
              @{user.username ?? user.shown_name}
            </Text>
          </View>
          {!isSelf ? (
            <TouchableOpacity onPress={onTopMenu} hitSlop={2} style={styles.menuButton}>
              <Ionicons name="ellipsis-vertical" size={24} color={colors.text} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* الهوية زي العادي: صورة بحلقة + ٣ أرقام */}
        <View style={styles.identityRow}>
          <TouchableOpacity
            activeOpacity={avatar ? 0.7 : 1}
            onPress={() => {
              // صورة الغلاف المدورة تفتح دائرة كاملة في النص؛
              // تحميلها لصاحبها بس (downloadable تحت)
              if (avatar) setAvatarViewerOpen(true);
            }}>
            <LinearGradient
              colors={[colors.primary, colors.accent]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarRing}>
              <View style={styles.avatarRingInner}>
                <Avatar uri={avatar} name={user.shown_name} size={101} />
              </View>
            </LinearGradient>
          </TouchableOpacity>
          <View style={styles.identityText}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Text style={styles.name} numberOfLines={1}>{user.shown_name}</Text>
              {user.is_private ? (
                <Ionicons name="lock-closed" size={16} color={colors.muted} />
              ) : null}
              {user.follows_me ? (
                <View style={styles.followsYouBadge}>
                  <Text style={styles.followsYouText}>{t('misc.followsYou')}</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.statsRow}>
            <View style={styles.followStat}>
              <Text style={styles.followNum}>{locked || !postsLoaded ? '—' : posts.length}</Text>
              <Text style={styles.followLabel}>{t('misc.posts')}</Text>
            </View>
            <TouchableOpacity
              style={styles.followStat}
              disabled={locked}
              onPress={() => router.push({ pathname: '/follow-list', params: { userId: user.id, type: 'followers' } })}>
              {user.followers_count !== undefined ? (<RollingCount value={user.followers_count} style={styles.followNum} />) : (<Text style={styles.followNum}>—</Text>)}
              <Text style={styles.followLabel}>{t('misc.followers')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.followStat}
              disabled={locked}
              onPress={() => router.push({ pathname: '/follow-list', params: { userId: user.id, type: 'following' } })}>
              {user.following_count !== undefined ? (<RollingCount value={user.following_count} style={styles.followNum} />) : (<Text style={styles.followNum}>—</Text>)}
              <Text style={styles.followLabel}>{t('misc.following')}</Text>
            </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* بايو زي العادي (الاسم جنب الصورة فوق) */}
        <View style={{ marginTop: spacing.md, paddingHorizontal: spacing.md }}>
          {user.bio ? <Text style={styles.bio}>{user.bio}</Text> : null}
          {seenText ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: spacing.sm }}>
              {isOnline ? (
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success }} />
              ) : null}
              <Text style={{ color: isOnline ? colors.success : colors.faint, fontSize: fonts.sizes.xs }}>
                {seenText}
              </Text>
            </View>
          ) : null}
          {user.interests?.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm }}>
              {user.interests.map((k) => (
                <Chip key={k} label={t(`interests.${k}`)} />
              ))}
            </View>
          ) : null}
        </View>

        {/* زرارين مكان تعديل/مشاركة: متابعة/رسالة (ولنفسه: تعديل/مشاركة زي العادي) */}
        <View style={styles.identityBtns}>
          {isSelf ? (
            <>
              <TouchableOpacity style={[styles.identityBtn, styles.identityBtnMain]} onPress={() => router.push('/edit-profile')}>
                <Text style={[styles.identityBtnText, { color: colors.onPrimary }]}>{t('home.editProfile')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.identityBtn} onPress={shareProfile}>
                <Text style={[styles.identityBtnText, { color: colors.text }]}>{t('misc.shareProfile')}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.identityBtn, following || requested ? null : styles.identityBtnMain]}
                onPress={onFollow}
                accessibilityState={{ selected: !!following || requested }}>
                <Text style={[styles.identityBtnText, { color: following || requested ? colors.primaryBright : colors.onPrimary }]}>
                  {following
                    ? t('misc.followed')
                    : requested
                      ? ar ? 'تم الطلب' : 'Requested'
                      : user.is_private
                        ? ar ? 'طلب متابعة' : 'Request to follow'
                        : t('misc.following')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.identityBtn, chatBusy ? { opacity: 0.6 } : null]}
                onPress={startChat}
                disabled={chatBusy}
                accessibilityState={{ disabled: chatBusy, busy: chatBusy }}>
                {chatBusy ? (
                  <ActivityIndicator size="small" color={colors.text} />
                ) : (
                  <Text style={[styles.identityBtnText, { color: colors.text }]}>{t('profile.sendMessage')}</Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* صندوق المستوى زي العادي — بيانات الغير فيها رقم المستوى بس،
            مفيش نقاط/حد تالي فمفيش شريط تقدم مخترع */}
        {level ? (
          <View style={styles.levelBox}>
            <Text style={{ color: colors.primaryBright, fontWeight: '800', fontSize: fonts.sizes.sm + 1 }}>
              {t('level.level')} {level}
            </Text>
          </View>
        ) : null}

        {/* «عضو منذ» ظاهرة لأي حد — قرار Alex، بلا شرط سماح. */}
        {user.created_at ? (
          <View style={styles.memberSinceRow}>
            <Ionicons name="calendar-outline" size={16} color={colors.muted} />
            <Text style={styles.memberSinceText}>
              {t('profile.memberSince')} {new Date(user.created_at).toLocaleDateString()}
            </Text>
          </View>
        ) : null}


        {/* حساب خاص لغير المتابِع: قفل بدل المنشورات */}
        {blocked === null && !isSelf ? (
          <RetryState
            icon="cloud-offline-outline"
            text={ar ? 'مش قادرين نتأكد من حالة الحظر دلوقتي' : "Couldn't verify block status right now"}
            onRetry={() => void load()}
          />
        ) : locked && !blocked ? (
          <View style={styles.privateWrap}>
            <View style={styles.privateLock}>
              <Ionicons name="lock-closed" size={26} color={colors.muted} />
            </View>
            <Text style={styles.privateText}>{ar ? 'حساب خاص' : 'Private account'}</Text>
          </View>
        ) : !blocked ? (
          <View style={{ marginTop: spacing.lg, marginBottom: spacing.xl }}>
            <Text style={styles.sectionTitle}>{t('userProfile.posts')}</Text>
            {!postsLoaded ? (
              loadError ? (
                <RetryState
                  icon="cloud-offline-outline"
                  text={t('common.loadFailed')}
                  onRetry={() => void load()}
                />
              ) : (
                <View style={{ paddingHorizontal: spacing.md, gap: spacing.md }}>
                  <Skeleton height={120} />
                  <Skeleton height={120} />
                </View>
              )
            ) : posts.length ? (
              posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={activeIdentityId}
                  isAdmin={me.is_admin}
                  onChanged={(np) => setPosts((prev) => prev.map((x) => (x.id === np.id ? np : x)))}
                  onDeleted={(pid) => setPosts((prev) => prev.filter((x) => x.id !== pid))}
                  onOpenComments={(pp) => router.push({ pathname: '/post/[id]', params: { id: pp.id } })}
                />
              ))
            ) : (
              <Text style={styles.emptyText}>{t('userProfile.noPosts')}</Text>
            )}
          </View>
        ) : null}
      </ScrollView>
      <CircularAvatarViewer
        uri={avatar}
        name={user.shown_name}
        visible={avatarViewerOpen}
        downloadable={isSelf}
        onClose={() => setAvatarViewerOpen(false)}
      />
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
  /** نفس أنماط الملف الشخصي العادي بالظبط */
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
  menuButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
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
  avatarRing: { borderRadius: 999, padding: 3 },
  avatarRingInner: {
    borderRadius: 999,
    padding: 3,
    backgroundColor: colors.bg,
  },
  name: {
    color: colors.text,
    fontSize: 23,
    fontWeight: fonts.weights.black,
    textAlign: 'center',
    flexShrink: 1,
  },
  bio: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 22,
    marginTop: 2,
  },
  followsYouBadge: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  followsYouText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700' },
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
  levelBox: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 15,
    paddingHorizontal: 17,
  },
  memberSinceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  memberSinceText: { color: colors.muted, fontSize: fonts.sizes.sm },
  followStat: { alignItems: 'center', minWidth: 56 },
  followNum: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.black,
  },
  followLabel: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
  },
  privateWrap: { alignItems: 'center', marginTop: spacing.xl, marginBottom: spacing.xl, gap: spacing.sm },
  privateLock: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privateText: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  emptyText: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.lg,
    fontSize: fonts.sizes.md,
  },
});
