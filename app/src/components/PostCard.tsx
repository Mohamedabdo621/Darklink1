import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Animated,
  Dimensions,
  FlatList,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { router } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { NeonButton } from './ui';
import { Avatar } from './Avatar';
import { AvatarPreview } from './AvatarPreview';
import VoiceBubble from './VoiceBubble';
import { appAlert, appPrompt } from '../lib/dialog';
import { loadDataSaver } from '../lib/dataSaver';
import { supabase } from '../lib/supabase';
import type { Post } from '../lib/types';
import { avatarSignedUrl } from '../services/profile';
import {
  deletePost,
  editPost,
  findByUsername,
  postMediaUrl,
  reportPost,
  toggleFollow,
  togglePinPost,
  togglePostLike,
  toggleSavePost,
  votePoll,
} from '../services/timeline';
import { fonts, radius, spacing } from '../theme';
import { setTabSwipeLocked } from '../lib/tabSwipeLock';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const BURST_HEARTS = [
  { left: '18%', delay: 0, size: 18 },
  { left: '32%', delay: 90, size: 24 },
  { left: '46%', delay: 40, size: 16 },
  { left: '58%', delay: 130, size: 22 },
  { left: '72%', delay: 70, size: 18 },
];

function timeAgo(t: TFunction<'translation', undefined>, iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t('timeline.justNow');
  if (s < 3600) return t('timeline.minutesAgo', { count: Math.floor(s / 60) });
  if (s < 86400) return t('timeline.hoursAgo', { count: Math.floor(s / 3600) });
  return t('timeline.daysAgo', { count: Math.floor(s / 86400) });
}

/** نص البوست مع منشن @ وهاشتاج # قابلين للضغط */
function RichBody({ text, style }: { text: string; style: TextStyle }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const parts = text.split(/(#[^\s#]+|@[^\s@]+)/g);
  const openMention = async (name: string) => {
    const u = await findByUsername(name);
    if (u) {
      router.push({ pathname: '/user/[id]', params: { id: u.public_code ?? u.id } });
    } else {
      appAlert(t('common.error'), t('timeline.userNotFound'));
    }
  };
  return (
    <Text style={style}>
      {parts.map((part, i) => {
        if (part.startsWith('#') && part.length > 1) {
          return (
            <Text
              key={i}
              style={{ color: colors.primaryBright, fontWeight: '700' }}
              onPress={() =>
                router.push({ pathname: '/(tabs)/home', params: { tag: part.slice(1) } })
              }>
              {part}
            </Text>
          );
        }
        if (part.startsWith('@') && part.length > 1) {
          return (
            <Text
              key={i}
              style={{ color: colors.primaryBright, fontWeight: '700' }}
              onPress={() => void openMention(part.slice(1))}>
              {part}
            </Text>
          );
        }
        return <Text key={i}>{part}</Text>;
      })}
    </Text>
  );
}

/** حد قص نص البوست الطويل في التايم لاين (البوستات بقت لحد 5000 حرف) */
const BODY_TRUNCATE_CHARS = 300;

/** فيديو داخل كاروسيل الوسائط المتعددة — لاعب مستقل لكل عنصر */
function CarouselVideo({ url }: { url: string }) {
  const { colors } = useTheme();
  const player = useVideoPlayer(url);
  return (
    <VideoView
      player={player}
      style={{
        width: '100%',
        height: 260,
        borderRadius: 18,
        backgroundColor: colors.surfaceLight,
      }}
      nativeControls
      contentFit="cover"
    />
  );
}

export default function PostCard({
  post,
  currentUserId,
  isAdmin,
  onChanged,
  onDeleted,
  onOpenComments,
  selectionMode = false,
  selected = false,
  onLongPressPost,
  onToggleSelect,
}: {
  post: Post;
  currentUserId: string;
  isAdmin: boolean;
  onChanged: (p: Post) => void;
  onDeleted: (id: string) => void;
  onOpenComments: (p: Post) => void;
  /** وضع التحديد (ضغطة مطوّلة — نموذج واتساب): الكارت كله بيبقى قابل للتحديد */
  selectionMode?: boolean;
  selected?: boolean;
  onLongPressPost?: (post: Post) => void;
  onToggleSelect?: (post: Post) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const [liked, setLiked] = useState(post.liked_by_me);
  const [likes, setLikes] = useState(post.likes_count);
  // إعادة النشر بقت بتعليق بس — مفيش تبديل محلي للعدّاد هنا؛
  // القيمتين من البوست نفسه وبيتحدثوا مع onChanged / إعادة تحميل الفيد.
  const reposted = post.reposted_by_me;
  const reposts = post.reposts_count;
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [repostImgUrl, setRepostImgUrl] = useState<string | null>(null);
  // توفير البيانات: صورة البوست متنزلش إلا لما المستخدم يدوس عليها
  const [dataSaver, setDataSaver] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const lastTap = useRef(0);
  // مؤقت فتح عارض الصور — بيتأجل بعد مهلة الدبل-تاب عشان الضغطتين يعملوا لايك
  const viewerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // حفظ / متابعة / استطلاع / تعديل — حالة محلية بتتزامن مع onChanged
  const [saved, setSaved] = useState(post.saved_by_me);
  const [following, setFollowing] = useState(post.following_author);
  const [votes, setVotes] = useState<number[] | null>(post.poll_votes);
  const [myVote, setMyVote] = useState<number | null>(post.my_vote);
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(post.body);
  const [editBusy, setEditBusy] = useState(false);
  // قص النص الطويل في التايم لاين — "عرض المزيد" بيفتح البوست كامل
  const [expanded, setExpanded] = useState(false);
  // وسائط متعددة (جدول post_media) — لو فاضي بنرجع لعرض media_path الواحد
  const [mediaList, setMediaList] = useState<{ path: string; type: string | null }[]>([]);
  const [mediaUrls, setMediaUrls] = useState<(string | null)[]>([]);
  const [carouselIndex, setCarouselIndex] = useState(0);
  // عرض الكاروسيل: قيمة أولية = عرض الشاشة ناقص حواف Screen (16×2)
  // والكارت (16×2)؛ onLayout بيصححها لأي سياق تاني (زي صفحة البوست).
  const [carouselWidth, setCarouselWidth] = useState(
    () => Dimensions.get('window').width - 64,
  );
  // سحب التبويبات (TabSwipe) بيقرا سحبة الكاروسيل على إنها سحبة تبويب
  // وبينقلك لتبويب تاني — نفس تعارض صفوف المحادثات، ونفس الحل
  // (tabSwipeLock): القفل من أول لمسة للكاروسيل، والفتح لما السحب
  // يستقر (onMomentumScrollEnd) أو بعد مهلة قصيرة من رفع الإيد،
  // عشان onEnd بتاع الـ Fling بيتنده لحظة الرفع. أمان: الفك عند
  // فك الكومبوننت عشان القفل ميفضلش معلّق لو خرجت من الشاشة.
  const carouselUnlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockCarouselSwipe = useCallback(() => {
    if (carouselUnlockTimer.current) {
      clearTimeout(carouselUnlockTimer.current);
      carouselUnlockTimer.current = null;
    }
    setTabSwipeLocked(true);
  }, []);
  const unlockCarouselSwipe = useCallback(() => {
    if (carouselUnlockTimer.current) {
      clearTimeout(carouselUnlockTimer.current);
    }
    carouselUnlockTimer.current = setTimeout(() => {
      setTabSwipeLocked(false);
      carouselUnlockTimer.current = null;
    }, 250);
  }, []);
  useEffect(
    () => () => {
      if (carouselUnlockTimer.current) {
        clearTimeout(carouselUnlockTimer.current);
      }
      if (viewerTimer.current) {
        clearTimeout(viewerTimer.current);
      }
      setTabSwipeLocked(false);
    },
    [],
  );

  // دخول ناعم للبوست الجديد
  const [enter] = useState(() => new Animated.Value(0));
  // نبضة زر اللايك (reanimated — على خيط الواجهة)
  const likeScale = useSharedValue(1);
  const likeAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: likeScale.value }],
  }));
  // بطاقة معاينة الأفاتار (ضغطة مطوّلة على صورة الكاتب)
  const [previewOpen, setPreviewOpen] = useState(false);
  // القلب الكبير في النص
  const [bigHeart] = useState(() => new Animated.Value(0));
  // القلوب الصغيرة الطايرة
  const [floaters] = useState(() => BURST_HEARTS.map(() => new Animated.Value(0)));

  const player = useVideoPlayer(post.media_type === 'video' ? mediaUrl : null);

  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 350, useNativeDriver: true }).start();
  }, [enter]);

  useEffect(() => {
    loadDataSaver().then(setDataSaver);
  }, []);

  useEffect(() => {
    let alive = true;
    // وضع توفير البيانات: متنزلش صورة البوست إلا لما المستخدم يدوس عليها
    if (post.media_path && (!dataSaver || imgLoaded)) {
      postMediaUrl(post.media_path).then((u) => {
        if (alive) setMediaUrl(u);
      });
    }
    // وسائط متعددة — جدول post_media (position): نفس نمط postMediaUrl،
    // بس الصفوف بس (من غير تحميل الصور)؛ لو الجدول لسه مش موجود أو
    // البوست من غير وسائط إضافية، بنرجع لعرض media_path الواحد.
    supabase
      .from('post_media')
      .select('media_path, media_type, position')
      .eq('post_id', post.id)
      .order('position', { ascending: true })
      .then(({ data, error }) => {
        if (!alive || error || !data || data.length === 0) return;
        setMediaList(
          data.map((r) => ({
            path: r.media_path as string,
            type: r.media_type as string | null,
          })),
        );
      });
    if (post.repost_media_path && post.repost_media_type === 'image') {
      postMediaUrl(post.repost_media_path).then((u) => {
        if (alive) setRepostImgUrl(u);
      });
    }
    // صورة الكاتب لقطة مجمّدة من الخادم (author_avatar_url الجديد،
    // وavatar_url القديم بديل) — مفيش إعادة حلّ للاسم/الصورة من الملف الحي.
    const authorAvatarPath = post.author_avatar_url ?? post.avatar_url;
    if (authorAvatarPath) {
      avatarSignedUrl(authorAvatarPath).then((u) => {
        if (alive) setAvatarUrl(u);
      });
    }
    return () => {
      alive = false;
    };
  }, [post.id, post.media_path, post.repost_media_path, post.repost_media_type, post.author_avatar_url, post.avatar_url, dataSaver, imgLoaded]);

  // توقيع روابط الوسائط المتعددة — بنفس شرط توفير البيانات زي الصورة الواحدة
  useEffect(() => {
    let alive = true;
    if (mediaList.length > 0 && (!dataSaver || imgLoaded)) {
      Promise.all(mediaList.map((m) => postMediaUrl(m.path))).then((urls) => {
        if (alive) setMediaUrls(urls);
      });
    }
    return () => {
      alive = false;
    };
  }, [mediaList, dataSaver, imgLoaded]);

  // صور قابلة للعرض بس — أي رابط فشل توقيعه بيتشال من الكاروسيل
  // عشان ميطلعش صفحة سوداء، ولو مفيش ولا صورة بتحمل مفيش منطقة وسائط أصلًا.
  const visibleMedia = useMemo(
    () =>
      mediaUrls
        .map((url, i) => ({ url, type: mediaList[i]?.type ?? null }))
        .filter((m): m is { url: string; type: string | null } => !!m.url),
    [mediaUrls, mediaList],
  );

  // عناصر عارض الصور (صور + فيديو بس — الفويس مالوش عارض)
  const viewerItems = useMemo(() => {
    if (visibleMedia.length > 0) {
      return visibleMedia.map((m) => ({
        url: m.url,
        type: m.type === 'video' ? 'video' : 'image',
      }));
    }
    if (mediaUrl && post.media_type && post.media_type !== 'voice') {
      return [{ url: mediaUrl, type: post.media_type === 'video' ? 'video' : 'image' }];
    }
    return [];
  }, [visibleMedia, mediaUrl, post.media_type]);

  const burst = useCallback(() => {
    bigHeart.setValue(0);
    floaters.forEach((v) => v.setValue(0));
    Animated.sequence([
      Animated.timing(bigHeart, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.timing(bigHeart, { toValue: 0, duration: 350, useNativeDriver: true }),
    ]).start();
    const runs = floaters.map((v, i) =>
      Animated.sequence([
        Animated.delay(BURST_HEARTS[i].delay),
        Animated.timing(v, { toValue: 1, duration: 650, useNativeDriver: true }),
      ]),
    );
    Animated.parallel(runs).start();
  }, [bigHeart, floaters]);

  const doLike = useCallback(async () => {
    const wasLiked = liked;
    setLiked(!wasLiked);
    setLikes((n) => n + (wasLiked ? -1 : 1));
    // قيمة مشتركة من reanimated — بتتعدّل بالتصميم، مش حالة ريأكت.
    // eslint-disable-next-line react-hooks/immutability
    likeScale.value = withSequence(
      withSpring(1.35, { damping: 8, stiffness: 400 }),
      withSpring(1, { damping: 10, stiffness: 300 }),
    );
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const res = await togglePostLike(post.id);
    if (res.ok && res.liked !== undefined) {
      setLiked(res.liked);
      if (res.likes !== undefined) setLikes(res.likes);
      onChanged({ ...post, liked_by_me: res.liked, likes_count: res.likes ?? likes });
    }
  }, [liked, likeScale, post, likes, onChanged]);

  /** ضغطة مطوّلة على البوست (النص/الصورة/الاسم) — دخول وضع التحديد */
  const handleLongPress = useCallback(() => {
    if (!onLongPressPost) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onLongPressPost(post);
  }, [onLongPressPost, post]);

  const onTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      if (!liked) {
        burst();
        doLike();
      } else {
        burst();
      }
    } else {
      lastTap.current = now;
    }
  }, [liked, burst, doLike]);

  // فتح عارض الصور: ضغطة واحدة بتفتح العارض بعد مهلة الدبل-تاب،
  // وضغطتين بيلغوا الفتح وبيعملوا لايك زي الأول.
  const openViewer = useCallback(
    (index: number) => {
      if (viewerItems.length === 0) return;
      router.push({
        pathname: '/media-viewer',
        params: {
          photos: JSON.stringify(viewerItems),
          index: String(Math.min(index, viewerItems.length - 1)),
        },
      });
    },
    [viewerItems],
  );
  const handlePhotoPress = useCallback(
    (index: number) => {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        if (viewerTimer.current) {
          clearTimeout(viewerTimer.current);
          viewerTimer.current = null;
        }
        if (!liked) {
          burst();
          doLike();
        } else {
          burst();
        }
      } else {
        lastTap.current = now;
        if (viewerTimer.current) clearTimeout(viewerTimer.current);
        viewerTimer.current = setTimeout(() => {
          viewerTimer.current = null;
          openViewer(index);
        }, 320);
      }
    },
    [liked, burst, doLike, openViewer],
  );

  const onShare = useCallback(async () => {
    await Share.share({
      message: `${post.shown_name}: ${post.body}\nhttps://darklinkeg.vercel.app/post/${post.id}`,
    });
  }, [post]);

  /** إعادة النشر دايمًا بتعليق: بيفتح شاشة الكتابة والبوست الأصلي
   *  مضمّن جواها. مفيش إعادة نشر فوري من غير تعليق — العدّاد بيزيد
   *  لما النشر يتم (الـ RPC بيسجّل صف في post_reposts). */
  const openQuoteRepost = useCallback(() => {
    router.push({ pathname: '/compose-post', params: { repostOf: post.id } });
  }, [post.id]);

  const doSave = useCallback(async () => {
    const res = await toggleSavePost(post.id);
    if (res.ok && res.saved !== undefined) {
      setSaved(res.saved);
      onChanged({ ...post, saved_by_me: res.saved });
    }
  }, [post, onChanged]);

  const doFollow = useCallback(async () => {
    const res = await toggleFollow(post.author_id);
    if (res.ok && res.following !== undefined) {
      setFollowing(res.following);
      onChanged({ ...post, following_author: res.following });
    }
  }, [post, onChanged]);

  const doVote = useCallback(
    async (option: number) => {
      const res = await votePoll(post.id, option);
      if (res.ok && res.votes) {
        setVotes(res.votes);
        setMyVote(res.my_vote ?? option);
        onChanged({ ...post, poll_votes: res.votes, my_vote: res.my_vote ?? option });
      }
    },
    [post, onChanged],
  );

  const saveEdit = useCallback(async () => {
    if (editBody.trim().length < 1) return;
    setEditBusy(true);
    const res = await editPost(post.id, editBody.trim());
    setEditBusy(false);
    if (res.ok) {
      onChanged({ ...post, body: editBody.trim(), edited: true });
      setEditing(false);
    }
  }, [editBody, post, onChanged]);

  const onMenu = useCallback(() => {
    const mine = post.is_mine ?? post.author_id === currentUserId;
    if (mine) {
      appAlert(t('timeline.postOptions'), undefined, [
        {
          text: t('timeline.editPost'),
          onPress: () => {
            setEditBody(post.body);
            setEditing(true);
          },
        },
        {
          text: post.is_pinned ? t('timeline.unpin') : t('timeline.pin'),
          onPress: async () => {
            const res = await togglePinPost(post.id);
            if (res.ok) {
              onChanged({ ...post, is_pinned: res.pinned ?? !post.is_pinned });
            }
          },
        },
        {
          text: t('timeline.delete'),
          onPress: () => {
            appAlert(t('timeline.delete'), t('timeline.deleteConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('timeline.delete'),
                onPress: async () => {
                  if (await deletePost(post.id)) onDeleted(post.id);
                },
              },
            ]);
          },
        },
        { text: t('common.cancel'), style: 'cancel' },
      ]);
      return;
    }
    if (isAdmin) {
      appAlert(t('timeline.delete'), t('timeline.deleteConfirm'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('timeline.delete'),
          onPress: async () => {
            if (await deletePost(post.id)) onDeleted(post.id);
          },
        },
      ]);
      return;
    }
    appPrompt(t('timeline.report'), undefined, t('common.send'), async (reason) => {
      const res = await reportPost(post.id, reason ?? '');
      if (res.ok) appAlert('✓', t('timeline.reported'));
    });
  }, [post, currentUserId, isAdmin, onDeleted, onChanged, t]);

  const bigScale = bigHeart.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.3, 1.25, 1],
  });
  const bigOpacity = bigHeart.interpolate({
    inputRange: [0, 0.6, 1],
    outputRange: [0, 1, 0],
  });

  const totalVotes = (votes ?? []).reduce((a, b) => a + b, 0);

  // قص النص الطويل في التايم لاين + "عرض المزيد"
  const isLongBody = (post.body?.length ?? 0) > BODY_TRUNCATE_CHARS;
  const shownBody =
    !expanded && isLongBody ? post.body.slice(0, BODY_TRUNCATE_CHARS) : post.body;
  const showMoreLabel = i18n.language?.startsWith('ar') ? 'عرض المزيد' : 'Show more';
  const showLessLabel = i18n.language?.startsWith('ar') ? 'عرض أقل' : 'Show less';

  // عدد اللايكات بيفتح قايمة اللي عجبهم البوست (شاشة /likers بتاعة فريق تاني —
  // دفع بمسار نصي عشان ميتطلبش وجود الملف وقت الترجمة)
  const openLikers = useCallback(() => {
    router.push(`/likers?type=post&id=${post.id}`);
  }, [post.id]);

  return (
    <Animated.View
      style={{
        opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
      }}>
      <View style={[styles.card, selected && styles.cardSelected]}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() =>
              router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
            }
            onLongPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              setPreviewOpen(true);
            }}
            delayLongPress={350}>
            <Avatar uri={avatarUrl} name={post.shown_name} size={44} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TouchableOpacity
                style={{ flexShrink: 1, minWidth: 0 }}
                onPress={() =>
                  router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
                }
                onLongPress={handleLongPress}
                delayLongPress={350}>
                <Text style={styles.name} numberOfLines={1}>
                  {post.shown_name}
                </Text>
              </TouchableOpacity>
              {post.follows_me ? (
                <View style={styles.followsYouBadge}>
                  <Text style={styles.followsYouText}>يتابعك</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.time}>
              {timeAgo(t, post.created_at)}
              {post.edited ? ` • ${t('timeline.edited')}` : ''}
              {post.is_pinned ? ' • 📌' : ''}
            </Text>
          </View>
          {post.author_id !== currentUserId ? (
            <TouchableOpacity onPress={() => void doFollow()} style={[styles.followChip, following && styles.followChipOn]}>
              <Text style={[styles.followText, following && styles.followTextOn]}>
                {following ? `✓ ${t('timeline.following')}` : t('timeline.follow')}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onMenu} hitSlop={8} style={styles.menuBtn}>
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.muted} />
          </TouchableOpacity>
        </View>

        {editing ? (
          <View>
            <TextInput
              style={styles.editInput}
              value={editBody}
              onChangeText={(v) => setEditBody(v.slice(0, 5000))}
              multiline
              autoFocus
            />
            <View style={styles.editRow}>
              <TouchableOpacity onPress={() => setEditing(false)}>
                <Text style={styles.editCancel}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <NeonButton title={t('common.save')} onPress={() => void saveEdit()} loading={editBusy} />
            </View>
          </View>
        ) : (
          <TouchableOpacity
            activeOpacity={1}
            onPress={onTap}
            onLongPress={handleLongPress}
            delayLongPress={350}>
            {post.body ? <RichBody text={shownBody} style={styles.body} /> : null}
            {isLongBody ? (
              <TouchableOpacity
                onPress={() => setExpanded((v) => !v)}
                hitSlop={6}
                style={styles.showMoreBtn}>
                <Text style={styles.showMoreText}>
                  {expanded ? `${showLessLabel} ▲` : `... ${showMoreLabel}`}
                </Text>
              </TouchableOpacity>
            ) : null}
            {visibleMedia.length > 1 ? (
              <View
                style={styles.carouselWrap}
                onLayout={(e) => setCarouselWidth(e.nativeEvent.layout.width)}
                onTouchStart={lockCarouselSwipe}
                onTouchEnd={unlockCarouselSwipe}
                onTouchCancel={unlockCarouselSwipe}>
                <FlatList
                  data={visibleMedia}
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  keyExtractor={(_, i) => String(i)}
                  onMomentumScrollEnd={(e) => {
                    if (carouselWidth > 0) {
                      setCarouselIndex(
                        Math.round(e.nativeEvent.contentOffset.x / carouselWidth),
                      );
                    }
                    setTabSwipeLocked(false);
                  }}
                  renderItem={({ item, index }) => (
                    <TouchableOpacity
                      activeOpacity={1}
                      onPress={() => handlePhotoPress(index)}
                      style={{ width: carouselWidth || undefined }}>
                      {item.type === 'video' ? (
                        <CarouselVideo url={item.url} />
                      ) : (
                        <Image
                          source={{ uri: item.url }}
                          style={[styles.postImg, styles.carouselImg]}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                          recyclingKey={item.url}
                        />
                      )}
                    </TouchableOpacity>
                  )}
                />
                <View style={styles.carouselDots}>
                  {visibleMedia.map((_, i) => (
                    <View
                      key={i}
                      style={[styles.carouselDot, i === carouselIndex && styles.carouselDotActive]}
                    />
                  ))}
                </View>
              </View>
            ) : visibleMedia.length === 1 ? (
              <TouchableOpacity activeOpacity={1} onPress={() => handlePhotoPress(0)}>
                {visibleMedia[0].type === 'video' ? (
                  <CarouselVideo url={visibleMedia[0].url} />
                ) : (
                  <Image
                    source={{ uri: visibleMedia[0].url }}
                    style={styles.postImg}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    recyclingKey={visibleMedia[0].url}
                  />
                )}
              </TouchableOpacity>
            ) : (
              <>
                {mediaUrl && post.media_type === 'image' ? (
                  <TouchableOpacity activeOpacity={1} onPress={() => handlePhotoPress(0)}>
                    <Image
                      source={{ uri: mediaUrl }}
                      style={styles.postImg}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      recyclingKey={mediaUrl}
                    />
                  </TouchableOpacity>
                ) : null}
                {mediaUrl && post.media_type === 'video' ? (
                  <TouchableOpacity activeOpacity={1} onPress={() => handlePhotoPress(0)}>
                    <VideoView
                      player={player}
                      style={styles.postVideo}
                      nativeControls
                      contentFit="cover"
                    />
                  </TouchableOpacity>
                ) : null}
              </>
            )}
            {post.media_type === 'voice' ? (
              <View style={styles.voiceRow}>
                <VoiceBubble
                  messageId={post.id}
                  mediaPath={post.media_path}
                  durationSec={post.voice_duration}
                  mine={false}
                  bucket="post-media"
                />
              </View>
            ) : null}
            {post.repost_of ? (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() =>
                  router.push({ pathname: '/post/[id]', params: { id: post.repost_of } })
                }>
                <View style={styles.repostCard}>
                  <Text style={styles.repostName}>{post.repost_author_name ?? ''}</Text>
                  {post.repost_body ? (
                    <Text style={styles.repostBody} numberOfLines={4}>{post.repost_body}</Text>
                  ) : null}
                  {repostImgUrl ? (
                    <Image
                      source={{ uri: repostImgUrl }}
                      style={styles.repostImg}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      recyclingKey={repostImgUrl}
                    />
                  ) : null}
                </View>
              </TouchableOpacity>
            ) : null}
            <View pointerEvents="none" style={styles.burstLayer}>
              <Animated.View
                style={{
                  opacity: bigOpacity,
                  transform: [{ scale: bigScale }],
                }}>
                <Ionicons name="heart" size={84} color={colors.pink} />
              </Animated.View>
              {floaters.map((v, i) => (
                <Animated.View
                  key={i}
                  style={{
                    position: 'absolute',
                    left: BURST_HEARTS[i].left,
                    bottom: 10,
                    opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 0] }),
                    transform: [
                      { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -110] }) },
                      { scale: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.6, 1.1, 0.9] }) },
                    ],
                  }}>
                  <Ionicons name="heart" size={BURST_HEARTS[i].size} color={colors.accent} />
                </Animated.View>
              ))}
            </View>
          </TouchableOpacity>
        )}

        {post.poll ? (
          <View style={styles.poll}>
            {post.poll.question ? (
              <Text style={styles.pollQ}>{post.poll.question}</Text>
            ) : null}
            {post.poll.options.map((opt, i) => {
              const v = votes?.[i] ?? 0;
              const pct = totalVotes > 0 ? Math.round((v / totalVotes) * 100) : 0;
              const mine = myVote === i;
              return (
                <TouchableOpacity
                  key={i}
                  onPress={() => void doVote(i)}
                  style={[styles.pollOpt, mine && styles.pollOptMine]}
                  activeOpacity={0.8}>
                  {myVote !== null ? (
                    <View style={[styles.pollBar, { width: `${pct}%` }]} />
                  ) : null}
                  <Text style={[styles.pollOptText, mine && styles.pollOptTextMine]}>
                    {opt.text}
                  </Text>
                  {myVote !== null ? <Text style={styles.pollPct}>{pct}%</Text> : null}
                </TouchableOpacity>
              );
            })}
            <Text style={styles.pollTotal}>{t('timeline.votesCount', { count: totalVotes })}</Text>
          </View>
        ) : null}

        {(post.media_path || mediaList.length > 0) && dataSaver && !imgLoaded ? (
          <TouchableOpacity
            style={styles.tapToLoad}
            onPress={() => setImgLoaded(true)}>
            <Ionicons
              name={post.media_type === 'video' ? 'videocam-outline' : 'image-outline'}
              size={30}
              color={colors.muted}
            />
            <Text style={styles.tapToLoadText}>↓ {t('chat.tapToLoad')}</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.actions}>
          <View style={styles.actionGroup}>
            <View style={styles.actionBtn}>
              <Pressable
                onPress={() => void doLike()}
                hitSlop={4}
                style={({ pressed }) => [styles.actionIcon, pressed && styles.pressed]}
                accessibilityLabel={t('timeline.likesCount', { count: likes })}>
                <Reanimated.View style={likeAnimatedStyle}>
                  <Ionicons
                    name={liked ? 'heart' : 'heart-outline'}
                    size={24}
                    color={liked ? colors.accent : colors.muted}
                  />
                </Reanimated.View>
              </Pressable>
              <Pressable
                onPress={openLikers}
                hitSlop={4}
                style={({ pressed }) => [styles.actionIcon, pressed && styles.pressed]}>
                <Text style={styles.actionCount}>{likes}</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={() => onOpenComments(post)}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}>
              <Ionicons name="chatbubble-outline" size={24} color={colors.muted} />
              <Text style={styles.actionCount}>{post.comments_count}</Text>
            </Pressable>
            <Pressable
              onPress={openQuoteRepost}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}>
              <Ionicons
                name={reposted ? 'repeat' : 'repeat-outline'}
                size={24}
                color={reposted ? colors.accent : colors.muted}
              />
              <Text style={styles.actionCount}>{reposts}</Text>
            </Pressable>
          </View>
          <View style={styles.actionGroup}>
            <Pressable
              onPress={() => void doSave()}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}>
              <Ionicons
                name={saved ? 'bookmark' : 'bookmark-outline'}
                size={24}
                color={saved ? colors.accent : colors.muted}
              />
            </Pressable>
            <Pressable
              onPress={onShare}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}>
              <Ionicons name="share-social-outline" size={24} color={colors.muted} />
            </Pressable>
          </View>
        </View>
        {selectionMode ? (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => onToggleSelect?.(post)}
            accessibilityLabel="toggle select"
          />
        ) : null}
        {selected ? (
          <View style={styles.selectedBadge} pointerEvents="none">
            <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
          </View>
        ) : null}
        <AvatarPreview
          visible={previewOpen}
          onClose={() => setPreviewOpen(false)}
          name={post.shown_name}
          avatarUrl={avatarUrl}
          userId={post.author_id}
        />
      </View>
    </Animated.View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // بند 26: بوست مسطّح بعرض كامل — فاصل شعري بس بين البوستات
  card: {
    marginBottom: spacing.md,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  /** الكارت المحدد في وضع التحديد — خلفية لافندر باهتة + زوايا مدورة */
  cardSelected: {
    backgroundColor: colors.tint,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderBottomWidth: 0,
  },
  /** علامة ✓ للمحدد — فوق الكارت على الطرف */
  selectedBadge: {
    position: 'absolute',
    top: spacing.sm,
    end: spacing.sm,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  menuBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 38, height: 38, borderRadius: 19 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 16,
    fontFamily: fonts.family.arabic,
    flexShrink: 1,
  },
  /** شارة «يتابعك» — بتظهر جنب اسم كاتب البوست لما يكون بيتابعني */
  followsYouBadge: {
    backgroundColor: colors.tint,
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  followsYouText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: '700', fontFamily: fonts.family.arabic },
  time: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2, fontFamily: fonts.family.arabic },
  body: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: fonts.lineHeights.body,
    fontFamily: fonts.family.arabic,
  },
  /** زرار "عرض المزيد / عرض أقل" للنص الطويل في التايم لاين */
  showMoreBtn: { marginTop: spacing.xs, alignSelf: 'flex-start' },
  showMoreText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700', fontFamily: fonts.family.arabic },
  /** كاروسيل الوسائط المتعددة + النقط */
  carouselWrap: { marginTop: spacing.sm },
  carouselDots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.sm,
  },
  carouselDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.stroke },
  carouselDotActive: { backgroundColor: colors.primary, width: 16 },
  /** صورة البوست: مدخولة بزوايا مدورة 18 — مش full-bleed */
  postImg: {
    width: '100%',
    height: 260,
    marginTop: spacing.sm,
    borderRadius: 18,
    backgroundColor: colors.surfaceLight,
  },
  // جوه الكاروسيل: الغلاف نفسه ممدود أصلًا، فالصورة من غير هامش سالب
  carouselImg: { marginTop: 0, marginHorizontal: 0 },
  postVideo: {
    width: '100%',
    height: 260,
    marginTop: spacing.sm,
    borderRadius: 18,
    backgroundColor: colors.surfaceLight,
  },
  voiceRow: {
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
  },
  // إعادة النشر كاقتباس طبيعي: خلفية أفتح بس، من غير أي إطار
  repostCard: {
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  repostName: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700' },
  repostBody: { color: colors.text, fontSize: fonts.sizes.sm, lineHeight: 20, marginTop: 2 },
  repostImg: {
    width: '100%',
    height: 140,
    borderRadius: radius.md,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  poll: { marginTop: spacing.md, gap: spacing.sm },
  pollQ: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md, fontFamily: fonts.family.arabic },
  pollOpt: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceLight,
  },
  pollOptMine: { backgroundColor: colors.tint },
  pollBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    // شريط نسبة التصويت بيبدأ من بداية السطر (يمين في العربي)
    start: 0,
    backgroundColor: colors.tint,
    // صريح تحت النص — من غيره الطبقة بتعتمد على ترتيب الإخوات بس
    zIndex: 0,
  },
  /** نص الخيار — فوق الشريط صراحة (zIndex) وبيتقلص بدل ما يطلع برا
   *  الصف ويتقص بـ overflow:hidden: قبل كده الطبقة كانت معتمدة على
   *  ترتيب الإخوات بس، والنص الطويل كان بيتقص من غير ما يتلف. */
  pollOptText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: '600',
    fontFamily: fonts.family.arabic,
    flexShrink: 1,
    zIndex: 1,
  },
  /** نص خياري أنا — نفس لون النص العادي عشان يفضل مقروء فوق الشريط:
   *  primaryBright الفاتح كان تباينه ~3.9:1 بس فوق الشريط الممتلئ
   *  في الثيم الفاتح؛ "خياري" باين من الحد البنفسجي + الشريط نفسه. */
  pollOptTextMine: { color: colors.text },
  pollPct: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700', zIndex: 1 },
  pollTotal: { color: colors.faint, fontSize: fonts.sizes.xs },
  followChip: {
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  followChipOn: { backgroundColor: colors.tint },
  followText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700', fontFamily: fonts.family.arabic },
  followTextOn: { color: colors.primaryBright },
  editInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 80,
    textAlignVertical: 'top',
    borderRadius: radius.lg,
    padding: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  editCancel: { color: colors.muted, fontSize: fonts.sizes.md },
  /** مكان صورة البوست في وضع توفير البيانات — دوس لتحميلها */
  tapToLoad: {
    width: '100%',
    height: 160,
    borderRadius: radius.lg,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tapToLoadText: { color: colors.muted, fontSize: fonts.sizes.sm },
  burstLayer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    start: 0,
    end: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  /** مجموعة أكشنات (لايك/تعليق/إعادة — أو حفظ/مشاركة على الطرف التاني) */
  actionGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  /** زرار أكشن — هدف لمس 44px على الأقل */
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 4,
  },
  /** أيقونة/عدد جوه زرار الأكشن — منطقة لمس 44px */
  actionIcon: { minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  actionCount: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    fontFamily: fonts.family.arabic,
  },
});
