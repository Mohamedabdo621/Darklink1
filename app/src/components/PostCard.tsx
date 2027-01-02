import React, { memo, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Animated,
  useWindowDimensions,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type TextStyle,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import Reanimated, { FadeInDown } from 'react-native-reanimated';
import { POST_REACTIONS, summarizePostReactions, withMyPostReaction, type PostReactionSummary } from '../lib/posts/postReactions';
import { runOnce } from '../lib/guards/actionGuard';
import {
  NaturalImage,
  frameRatioFor,
} from './NaturalImage';
import { useTranslation } from 'react-i18next';
import { NeonButton } from './ui';
import { Avatar } from './Avatar';
import VoiceBubble from './VoiceBubble';
import { VideoPlaceholder } from './VideoPlaceholder';
import { SharePostSheet } from './SharePostSheet';
import { ProfilePeek } from './ProfilePeek';
import { RollingCount } from './RollingCount';
import { celebrateLike } from './LikeCelebration';
import { appAlert, appPrompt } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import { loadDataSaver } from '../lib/media/dataSaver';
import {
  getKnownCommentsCount,
  getKnownPostLike,
  publishPostLike,
  seedPostLike,
  subscribeCommentsCount,
  subscribePostLike,
  syncPostLikeFromServer,
} from '../lib/posts/postSync';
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
  toggleRepost,
  toggleSavePost,
  votePoll,
  fetchPostReactions,
  setPostReaction,
  markNotInterested,
} from '../services/timeline';
import { fonts, radius, spacing, withAlpha } from '../theme';
import {
  createTabSwipeLockOwner,
  lockTabSwipe,
  unlockTabSwipe,
} from '../lib/tabs/tabSwipeLock';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** نص البوست مع منشن @ وهاشتاج # قابلين للضغط */
function RichBody({ text, style }: { text: string; style: TextStyle }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const parts = text.split(/(#[^\s#]+|@[^\s@]+)/g);
  const openMention = (name: string) =>
    runOnce(`mention-${name.toLowerCase()}`, async () => {
    let u: Awaited<ReturnType<typeof findByUsername>>;
    try {
      u = await findByUsername(name);
    } catch {
      // فشل الشبكة مش «المستخدم مش موجود»
      appAlert(t('common.error'), t('misc.mentionOpenFailed'));
      return;
    }
    if (u) {
      router.push({ pathname: '/user/[id]', params: { id: u.public_code ?? u.id } });
    } else {
      appAlert(t('common.error'), t('timeline.userNotFound'));
    }
    });
  return (
    <Text style={style}>
      {parts.map((part, i) => {
        if (part.startsWith('#') && part.length > 1) {
          return (
            <Text
              key={i}
              style={{ color: colors.primaryBright, fontWeight: '700' }}
              onPress={() =>
                router.navigate({ pathname: '/(tabs)/timeline', params: { tag: part.slice(1) } })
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

/** قص عند حد كلمة: آخر مسافة/سطر جديد قبل الحد، عشان النص ما
 *  يتقطعش في نص كلمة (ولا منشن/هاشتاج). لو مفيش حد كلمة قريب
 *  (رابط أو كلمة واحدة طويلة) بنقص عند الحد نفسه. */
function truncateAtWordBoundary(body: string, limit: number): string {
  if (body.length <= limit) return body;
  const slice = body.slice(0, limit);
  // الحرف اللي بعد القص مسافة أصلًا — القص وقع على حد كلمة
  if (/\s/.test(body[limit])) return slice.trimEnd();
  for (let i = slice.length - 1; i > limit * 0.6; i--) {
    if (/\s/.test(slice[i])) return slice.slice(0, i).trimEnd();
  }
  return slice;
}

/**
 * فيديو منشور بعرض كامل من الحافة للحافة وبنسبته الطبيعية من غير قصّ
 * (نفس قاعدة NaturalImage: الإطار على النسبة الطبيعية مهما طال
 * الفيديو، بلا سقف). النسبة من videoTrack أول ما يتحمل
 * وبتتخزن في كاش النسب المشترك مفتاحه الرابط.
 * frameRatio مفروضة من الكاروسيل (نسبة أول عنصر)؛ من غيرها نسبة
 * الفيديو نفسه، وقبل القياس الإطار الافتراضي 4:5.
 */
function NaturalVideo(props: { frameRatio?: number }) {
  return (
    <VideoPlaceholder
      style={{
        width: '100%',
        aspectRatio: props.frameRatio ?? frameRatioFor(undefined),
      }}
    />
  );
}

function PostCard({
  post,
  currentUserId,
  isAdmin,
  onChanged,
  onDeleted,
  onOpenComments,
  initialMediaList,
}: {
  post: Post;
  currentUserId: string;
  isAdmin: boolean;
  onChanged: (p: Post) => void;
  onDeleted: (id: string) => void;
  onOpenComments: (p: Post) => void;
  /**
   * وسائط متعددة جاية من جلب مجمّع (HomeFeedList):
   * undefined = مفيش جلب مجمّع (شاشات تانية) فالبطاقة تستعلم
   * لوحدها زي قبل كده؛ null = الدفعة لسه جاية فما تستعلمش
   * (media_path المفرد بيظهر لحد ما توصل)؛ مصفوفة = النتيجة
   * النهائية (فاضية = مفيش وسائط إضافية).
   */
  initialMediaList?: { path: string; type: string | null }[] | null;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  // اللايك من نظام المزامنة: لايك من التفاصيل (التعليقات) أو أي
  // شاشة تانية يظهر هنا فورًا، والحالة المعروفة تكسب على نسخة
  // القائمة القديمة لو البطاقة اتركبت من جديد.
  const [liked, setLiked] = useState(
    () => getKnownPostLike(post.id)?.liked ?? post.liked_by_me,
  );
  const [peek, setPeek] = useState(false);
  const [likes, setLikes] = useState(
    () => getKnownPostLike(post.id)?.likes ?? post.likes_count,
  );
  useEffect(() => {
    seedPostLike(post.id, {
      liked: post.liked_by_me,
      likes: post.likes_count,
    });
    return subscribePostLike(post.id, (s) => {
      setLiked(s.liked);
      setLikes(s.likes);
    });
    // البذرة من أول تركيب بس — تحديثات الخادم بعد كده تحت
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);
  // نسخة جديدة من الخادم (تحديث القائمة) تزامن القلب والعدّاد،
  // إلا لو لايكي لسه حاصل من ثواني والجلب رجع بحالة أقدم منه.
  const lastPropLikeRef = useRef(`${post.liked_by_me}|${post.likes_count}`);
  useEffect(() => {
    const key = `${post.liked_by_me}|${post.likes_count}`;
    if (key === lastPropLikeRef.current) return;
    lastPropLikeRef.current = key;
    const shown = syncPostLikeFromServer(post.id, {
      liked: post.liked_by_me,
      likes: post.likes_count,
    });
    setLiked(shown.liked);
    setLikes(shown.likes);
  }, [post.id, post.liked_by_me, post.likes_count]);
  // إعادة نشر فورية زي إنستجرام (قرار Alex 2026-12-16): دوس السهمين
  // يعيد النشر على طول بلا شاشة تعليق، ودوس تاني يلغي.
  const [reposted, setReposted] = useState(post.reposted_by_me);
  const [reposts, setReposts] = useState(post.reposts_count);
  const [repostBusy, setRepostBusy] = useState(false);
  // إعادة نشر إعادة النشر تروح للأصلي، والعدّاد والحالة جايين منه
  // من الخادم (get_timeline/get_post) مش من منشور الغلاف.
  const repostTargetId = post.repost_of ?? post.id;
  const suppressRepostPressRef = useRef(0);
  const [repostSyncKey, setRepostSyncKey] = useState(
    `${post.id}|${post.reposted_by_me}|${post.reposts_count}`,
  );
  const repostKey = `${post.id}|${post.reposted_by_me}|${post.reposts_count}`;
  if (repostKey !== repostSyncKey) {
    setRepostSyncKey(repostKey);
    setReposted(post.reposted_by_me);
    setReposts(post.reposts_count);
  }
  // عدّاد التعليقات: يبدأ من المعروف حيًا (تعليق اتكتب تواً في
  // التفاصيل) أو من الخادم، ويتحدث فورًا عند أي تعليق جديد على
  // نفس المنشور — ومنها منشور إعادة النشر/الاقتباس برقمه هو.
  const [commentsCount, setCommentsCount] = useState(
    () => getKnownCommentsCount(post.id) ?? post.comments_count,
  );
  useEffect(
    () => subscribeCommentsCount(post.id, setCommentsCount),
    [post.id],
  );
  // عدد جديد من الخادم (تحديث/تحميل المزيد) يزامن العرض — بما فيه
  // النقصان بعد حذف تعليق؛ من غير المزامنة دي العدد المحلي القديم
  // يفضل معروض، وMath.max القديم كان بيمنع أي نقصان أصلًا.
  const [lastPropCommentsCount, setLastPropCommentsCount] = useState(
    post.comments_count,
  );
  if (post.comments_count !== lastPropCommentsCount) {
    setLastPropCommentsCount(post.comments_count);
    setCommentsCount(post.comments_count);
  }
  const [shareOpen, setShareOpen] = useState(false);
  const [reactions, setReactions] = useState<PostReactionSummary[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);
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
  // حالة انشغال زر المتابعة للعرض والتعطيل — القفل الفعلي في
  // toggleBusyRef (بيمنع الدوسة التانية قبل أي إعادة رسم)، وده
  // بيخلي الزر معطّلًا ظاهرًا لقارئ الشاشة والمستخدم طول الطلب.
  const [followBusy, setFollowBusy] = useState(false);
  const [votes, setVotes] = useState<number[] | null>(post.poll_votes);
  const [myVote, setMyVote] = useState<number | null>(post.my_vote);
  // أقفال التبديلات: دوسات سريعة ما تكتبش فوق بعضها على الخادم.
  const toggleBusyRef = useRef<Record<string, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(post.body);
  const [editBusy, setEditBusy] = useState(false);
  // قص النص الطويل في التايم لاين — "عرض المزيد" بيفتح البوست كامل
  const [expanded, setExpanded] = useState(false);
  // وسائط متعددة (جدول post_media) — لو فاضي بنرجع لعرض media_path الواحد
  const [ownMediaList, setOwnMediaList] = useState<{ path: string; type: string | null }[]>([]);
  // الوسائط المجمّعة (لو موجودة) هي المصدر، وإلا نتيجة
  // الاستعلام المنفرد — اشتقاق مباشر بلا مزامنة state
  const mediaList = initialMediaList ?? ownMediaList;
  const [mediaUrls, setMediaUrls] = useState<(string | null)[]>([]);
  const [carouselIndex, setCarouselIndex] = useState(0);
  // عرض الكاروسيل: الميديا كاملة العرض من الحافة للحافة، فقيمة
  // أولية = عرض الشاشة كله؛ onLayout بيصححها لأي سياق تاني.
  const { width: windowWidth } = useWindowDimensions();
  const [measuredCarouselWidth, setCarouselWidth] = useState<number | null>(null);
  const carouselWidth = measuredCarouselWidth ?? windowWidth;
  // إطار الكاروسيل كله على نسبة أول عنصر بلا سقف — باقي العناصر
  // بتتعرض كاملة contain جوّه نفس الإطار من غير قصّ
  const [carouselFirstRatio, setCarouselFirstRatio] = useState<
    number | undefined
  >(undefined);
  // سحب التبويبات (TabSwipe) بيقرا سحبة الكاروسيل على إنها سحبة تبويب
  // وبينقلك لتبويب تاني — نفس تعارض صفوف المحادثات، ونفس الحل
  // (tabSwipeLock): القفل من أول لمسة للكاروسيل، والفتح لما السحب
  // يستقر (onMomentumScrollEnd) أو بعد مهلة قصيرة من رفع الإيد،
  // عشان onEnd بتاع الـ Fling بيتنده لحظة الرفع. أمان: الفك عند
  // فك الكومبوننت عشان القفل ميفضلش معلّق لو خرجت من الشاشة.
  // القفل بمالك (خطوة 12): رمز خاص بالبطاقة دي، ففكّها (مؤقّت/
  // استقرار/فك كومبوننت) بيحرّر قفلها بس ومبيفتحش قفل بطاقة تانية
  // لسه بتتسحب — قبل كده أي بطاقة تتفك كانت بتفتح القفل العام كله.
  const [carouselLockOwner] = useState(createTabSwipeLockOwner);
  const carouselUnlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockCarouselSwipe = useCallback(() => {
    if (carouselUnlockTimer.current) {
      clearTimeout(carouselUnlockTimer.current);
      carouselUnlockTimer.current = null;
    }
    lockTabSwipe(carouselLockOwner);
  }, [carouselLockOwner]);
  const unlockCarouselSwipe = useCallback(() => {
    if (carouselUnlockTimer.current) {
      clearTimeout(carouselUnlockTimer.current);
    }
    carouselUnlockTimer.current = setTimeout(() => {
      unlockTabSwipe(carouselLockOwner);
      carouselUnlockTimer.current = null;
    }, 250);
  }, [carouselLockOwner]);
  useEffect(
    () => () => {
      if (carouselUnlockTimer.current) {
        clearTimeout(carouselUnlockTimer.current);
      }
      if (viewerTimer.current) {
        clearTimeout(viewerTimer.current);
      }
      unlockTabSwipe(carouselLockOwner);
    },
    [carouselLockOwner],
  );

  // نبضة زر اللايك
  const [likePop] = useState(() => new Animated.Value(1));
  // نبضة سهمي إعادة النشر — ناعمة بلا لفة كاملة وبلا ألوان
  const [repostPop] = useState(() => new Animated.Value(1));
  // احتفال اللايك بالدوسة المزدوجة — طبقة عامة شاشة كاملة من
  // مكان الصباع (celebrateLike)، برّه القائمة فالتمرير ما يقفش.

  useEffect(() => {
    loadDataSaver().then(setDataSaver);
  }, []);

  useEffect(() => {
    let alive = true;
    // وضع توفير البيانات: متنزلش صورة البوست إلا لما المستخدم يدوس عليها
    if (
      post.media_path &&
      post.media_type !== 'video' &&
      (!dataSaver || imgLoaded)
    ) {
      postMediaUrl(post.media_path).then((u) => {
        if (!alive) return;
        setMediaUrl(u);
        // فشل التوقيع نهائي لهذا التركيب: الإطار المحجوز يتشال
        // بدل ما يفضل فراغ 4:5 على طول
        if (!u) setMediaFailed(true);
      });
    }
    // وسائط متعددة — جدول post_media (position): لو فيه جلب
    // مجمّع (initialMediaList مش undefined) هو المسؤول والبطاقة
    // ما تستعلمش لوحدها (N+1 كان بيهنّج أول فتح/تمريرة). غير
    // كده الاستعلام المنفرد زي ما هو: الصفوف بس (من غير تحميل
    // الصور)؛ لو الجدول لسه مش موجود أو البوست من غير وسائط
    // إضافية، بنرجع لعرض media_path الواحد.
    if (initialMediaList === undefined) {
      supabase
        .from('post_media')
        .select('media_path, media_type, position')
        .eq('post_id', post.id)
        .order('position', { ascending: true })
        .then(({ data, error }) => {
          if (!alive || error || !data || data.length === 0) return;
          setOwnMediaList(
            data.map((r) => ({
              path: r.media_path as string,
              type: r.media_type as string | null,
            })),
          );
        });
    }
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
  }, [post.id, post.media_path, post.media_type, post.repost_media_path, post.repost_media_type, post.author_avatar_url, post.avatar_url, dataSaver, imgLoaded, initialMediaList]);

  // توقيع روابط الوسائط المتعددة — بنفس شرط توفير البيانات زي الصورة الواحدة
  useEffect(() => {
    let alive = true;
    if (mediaList.length > 0 && (!dataSaver || imgLoaded)) {
      Promise.all(
        mediaList.map((m) =>
          m.type === 'video' ? Promise.resolve(null) : postMediaUrl(m.path),
        ),
      ).then((urls) => {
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
      mediaList
        .map((m, i) => ({
          // فيديو قديم أثناء التعطيل: مكان محفوظ في الكاروسيل
          // بعنصر نائب، من غير رابط موقّع ولا تحميل.
          url:
            mediaUrls[i] ??
            (m.type === 'video' &&
            (dataSaver || mediaUrls.length === mediaList.length)
              ? `video-paused-${i}`
              : null),
          type: m.type ?? null,
          path: m.path,
        }))
        .filter(
          (m): m is { url: string; type: string | null; path: string } =>
            !!m.url,
        ),
    [mediaUrls, mediaList, dataSaver],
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

  const burst = useCallback((e: GestureResponderEvent) => {
    celebrateLike(e.nativeEvent.pageX, e.nativeEvent.pageY);
  }, []);

  const doLike = useCallback(async () => {
    if (toggleBusyRef.current.like) return;
    toggleBusyRef.current.like = true;
    const wasLiked = liked;
    const optimisticLikes = Math.max(0, likes + (wasLiked ? -1 : 1));
    setLiked(!wasLiked);
    // نفس إحساس تفاعل الشات: نبضة خفيفة مع كل تبديل لايك
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setLikes(optimisticLikes);
    // كل الشاشات التانية تشوف اللايك في نفس اللحظة
    publishPostLike(
      post.id,
      { liked: !wasLiked, likes: optimisticLikes },
      { own: true },
    );
    Animated.sequence([
      Animated.spring(likePop, { toValue: 1.18, useNativeDriver: true, speed: 40 }),
      Animated.spring(likePop, { toValue: 1, useNativeDriver: true, speed: 20 }),
    ]).start();
    try {
      const res = await togglePostLike(post.id, { desired: !wasLiked, baseline: wasLiked });
      if (res.ok && res.liked !== undefined) {
        const confirmedLikes = res.likes ?? optimisticLikes;
        setLiked(res.liked);
        setLikes(confirmedLikes);
        publishPostLike(
          post.id,
          { liked: res.liked, likes: confirmedLikes },
          { own: true },
        );
        onChanged({ ...post, liked_by_me: res.liked, likes_count: confirmedLikes });
      } else {
        // تراجع كامل — الإعجاب ما اتسجلش على الخادم، في كل الشاشات
        setLiked(wasLiked);
        setLikes(likes);
        publishPostLike(post.id, { liked: wasLiked, likes }, { own: true });
      }
    } finally {
      toggleBusyRef.current.like = false;
    }
  }, [liked, likePop, post, likes, onChanged]);

  const onTap = useCallback(
    (e: GestureResponderEvent) => {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        // الدوسة المزدوجة لايك بس — عمرها ما تلغي، والاحتفال
        // بيطلع من مكان الصباع حتى لو اللايك موجود أصلًا.
        burst(e);
        if (!liked) doLike();
      } else {
        lastTap.current = now;
      }
    },
    [liked, burst, doLike],
  );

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
    (index: number, e: GestureResponderEvent) => {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        if (viewerTimer.current) {
          clearTimeout(viewerTimer.current);
          viewerTimer.current = null;
        }
        burst(e);
        if (!liked) doLike();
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

  /** إعادة نشر فورية: متفائلة محليًا، والخادم بيأكد العدّاد.
   *  عند التفعيل السهمين والعدد بنفسجي (قرار Alex 2027-01-01)،
   *  والحالة ثابتة من الخادم في الفييد والتفاصيل والبروفايل. */
  const doRepost = useCallback(async () => {
    // الضغطة الطويلة بتفتح الاقتباس، وإطلاق الصباع بعدها ما يعملش
    // إعادة نشر كمان. والقفل المتزامن يمنع أي دوسة تانية طول الطلب،
    // فمفيش تكرار ولا إلغاء بالغلط من دوسة مزدوجة سريعة.
    if (Date.now() - suppressRepostPressRef.current < 600) return;
    if (toggleBusyRef.current.repost) return;
    toggleBusyRef.current.repost = true;
    setRepostBusy(true);
    Haptics.selectionAsync().catch(() => {});
    const was = reposted;
    setReposted(!was);
    setReposts((n) => Math.max(0, n + (was ? -1 : 1)));
    Animated.sequence([
      Animated.timing(repostPop, { toValue: 0.82, duration: 110, useNativeDriver: true }),
      Animated.spring(repostPop, { toValue: 1, useNativeDriver: true, speed: 22, bounciness: 6 }),
    ]).start();
    const res = await toggleRepost(repostTargetId, { desired: !was, baseline: was }).finally(() => {
      toggleBusyRef.current.repost = false;
      setRepostBusy(false);
    });
    if (res.ok && res.reposted !== undefined) {
      setReposted(res.reposted);
      if (res.reposts_count !== undefined) setReposts(res.reposts_count);
      onChanged({
        ...post,
        reposted_by_me: res.reposted,
        reposts_count: res.reposts_count ?? reposts,
      });
    } else {
      setReposted(was);
      setReposts((n) => Math.max(0, n + (was ? 1 : -1)));
    }
  }, [reposted, reposts, repostPop, post, onChanged, repostTargetId]);

  // ضغطة طويلة على نفس السهمين: إعادة نشر بتعليق على الأصلي.
  const doQuoteRepost = useCallback(() => {
    suppressRepostPressRef.current = Date.now();
    Haptics.selectionAsync().catch(() => {});
    router.push({
      pathname: '/compose-post',
      params: { repostOf: repostTargetId },
    });
  }, [repostTargetId]);

  const doSave = useCallback(async () => {
    if (toggleBusyRef.current.save) return;
    toggleBusyRef.current.save = true;
    const was = saved;
    setSaved(!was);
    // تبديل هادي زي تبديلات الشات (كتم/حظر): selection
    Haptics.selectionAsync().catch(() => {});
    try {
      const res = await toggleSavePost(post.id, { desired: !was, baseline: was });
      if (res.ok && res.saved !== undefined) {
        setSaved(res.saved);
        onChanged({ ...post, saved_by_me: res.saved });
      } else {
        setSaved(was);
      }
    } finally {
      toggleBusyRef.current.save = false;
    }
  }, [post, onChanged, saved]);

  const doFollow = useCallback(async () => {
    // حارس الدوسة المزدوجة: القفل بيتقفل فورًا (ref) قبل أي await،
    // فدوسة تانية سريعة ما تبعتش طلب متابعة/إلغاء تاني للخادم.
    if (toggleBusyRef.current.follow) return;
    toggleBusyRef.current.follow = true;
    setFollowBusy(true);
    const was = following;
    setFollowing(!was);
    Haptics.selectionAsync().catch(() => {});
    try {
      const res = await toggleFollow(post.author_id, { desired: !was, baseline: was });
      if (res.ok && res.following !== undefined) {
        setFollowing(res.following);
        onChanged({ ...post, following_author: res.following });
      } else {
        setFollowing(was);
      }
    } finally {
      toggleBusyRef.current.follow = false;
      setFollowBusy(false);
    }
  }, [post, onChanged, following]);

  const doVote = useCallback(
    async (option: number) => {
      if (toggleBusyRef.current.vote || myVote === option) return;
      toggleBusyRef.current.vote = true;
      const prevVotes = votes;
      const prevMyVote = myVote;
      // متفائل: صوتك يتحرك فورًا، ويرجع لو الخادم رفض.
      setVotes((cur) => {
        if (!cur) return cur;
        const next = [...cur];
        if (prevMyVote !== null && next[prevMyVote] !== undefined) {
          next[prevMyVote] = Math.max(0, next[prevMyVote] - 1);
        }
        if (next[option] !== undefined) next[option] += 1;
        return next;
      });
      setMyVote(option);
      try {
        const res = await votePoll(post.id, option, prevMyVote);
        if (res.ok && res.queued) {
          // أوفلاين: الصوت اتخزّن وهيتبعت عند رجوع النت،
          // والحالة المتفائلة تفضل زي ما هي
          onChanged({ ...post, my_vote: option });
        } else if (res.ok && res.votes) {
          setVotes(res.votes);
          setMyVote(res.my_vote ?? option);
          onChanged({ ...post, poll_votes: res.votes, my_vote: res.my_vote ?? option });
        } else {
          setVotes(prevVotes);
          setMyVote(prevMyVote);
        }
      } finally {
        toggleBusyRef.current.vote = false;
      }
    },
    [post, onChanged, votes, myVote],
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

  const openReactionPicker = useCallback(() => {
    Haptics.selectionAsync().catch(() => {});
    setPickerOpen(true);
    // جلب كسول عند الفتح بس — مفيش طلب لكل بطاقة في الفييد
    void fetchPostReactions(post.id).then((rows) => {
      if (rows) setReactions(summarizePostReactions(rows, currentUserId));
    });
  }, [post.id, currentUserId]);
  const doReact = useCallback(async (emoji: string) => {
    const mine = reactions.find((r) => r.mine)?.emoji ?? null;
    const target = mine === emoji ? null : emoji;
    const prev = reactions;
    setReactions(withMyPostReaction(prev, target));
    setPickerOpen(false);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const ok = await setPostReaction(post.id, currentUserId, target);
    if (!ok) setReactions(prev);
  }, [reactions, post.id, currentUserId]);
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
          style: 'destructive',
          onPress: () => {
            appAlert(t('timeline.delete'), t('timeline.deleteConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('timeline.delete'),
                style: 'destructive',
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
          style: 'destructive',
          onPress: async () => {
            if (await deletePost(post.id)) onDeleted(post.id);
          },
        },
      ]);
      return;
    }
    appAlert(t('timeline.postOptions'), undefined, [
      {
        text: t('timeline.notInterested'),
        onPress: async () => {
          Haptics.selectionAsync().catch(() => {});
          await markNotInterested(post.id, currentUserId, post.author_id);
          onDeleted(post.id);
          appAlert(t('timeline.notInterested'), t('timeline.notInterestedDone'));
        },
      },
      {
        text: t('timeline.report'),
        onPress: () =>
          appPrompt(t('timeline.report'), undefined, t('common.send'), async (reason) => {
            const res = await reportPost(post.id, reason ?? '');
            if (res.ok) appAlert(t('timeline.report'), t('timeline.reported'));
          }),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }, [post, currentUserId, isAdmin, onDeleted, onChanged, t]);

  const totalVotes = (votes ?? []).reduce((a, b) => a + b, 0);

  // قص النص الطويل في التايم لاين + "عرض المزيد"
  const isLongBody = (post.body?.length ?? 0) > BODY_TRUNCATE_CHARS;
  const shownBody =
    !expanded && isLongBody
      ? truncateAtWordBoundary(post.body, BODY_TRUNCATE_CHARS)
      : post.body;
  const showMoreLabel = t('misc.showMore');
  const showLessLabel = t('misc.showLess');

  // عدد اللايكات بيفتح قايمة اللي عجبهم البوست (شاشة /likers بتاعة فريق تاني —
  // دفع بمسار نصي عشان ميتطلبش وجود الملف وقت الترجمة)
  const openLikers = useCallback(() => {
    router.push(`/likers?type=post&id=${post.id}`);
  }, [post.id]);

  return (
    <View>
      {/* منشور بلا كارت ولا إطار ولا حواف دائرية — المحتوى النصي
          بهوامش جانبية والميديا كاملة العرض من الحافة للحافة */}
      <View style={styles.post}>
        <View style={styles.header}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yOpenProfile', { name: post.shown_name })}
            onPress={() =>
              router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
            }
            onLongPress={() => setPeek(true)}
            delayLongPress={380}>
            <Avatar uri={avatarUrl} name={post.shown_name} size={44} />
          </TouchableOpacity>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TouchableOpacity
                style={{ flexShrink: 1, minWidth: 0 }}
                onPress={() =>
                  router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
                }
                onLongPress={() => setPeek(true)}
                delayLongPress={380}>
                <Text style={styles.name} numberOfLines={1}>
                  {post.shown_name}
                </Text>
              </TouchableOpacity>
              {post.follows_me ? (
                <View style={styles.followsYouBadge}>
                  <Text style={styles.followsYouText}>{t('misc.followsYou')}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.time}>
              {formatTimeAr(post.created_at, 'relative')}
              {post.edited ? ` • ${t('timeline.edited')}` : ''}
              {post.is_pinned ? t('misc.pinnedPost') : ''}
            </Text>
          </View>
          {post.author_id !== currentUserId ? (
            <TouchableOpacity
              onPress={() => void doFollow()}
              disabled={followBusy}
              accessibilityState={{ disabled: followBusy, busy: followBusy }}
              hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
              style={[
                styles.followChip,
                following && styles.followChipOn,
                followBusy && styles.followChipBusy,
              ]}>
              <Text style={[styles.followText, following && styles.followTextOn]}>
                {following ? t('timeline.following') : t('timeline.follow')}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onMenu} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('misc.a11yPostOptions')}>
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.muted} />
          </TouchableOpacity>
        </View>

        {editing ? (
          <View style={styles.textPad}>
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
          <TouchableOpacity activeOpacity={1} onPress={onTap}>
            {post.body ? <RichBody text={shownBody} style={styles.body} /> : null}
            {isLongBody ? (
              <TouchableOpacity
                onPress={() => setExpanded((v) => !v)}
                hitSlop={10}
                style={styles.showMoreBtn}>
                <Text style={styles.showMoreText}>
                  {expanded ? showLessLabel : `... ${showMoreLabel}`}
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
                  scrollEventThrottle={16}
                  onScroll={(e) => {
                    // العدّاد والنقط بيتحركوا مع السحبة نفسها،
                    // مش بس بعد ما تقف — وبيتحدثوا عند تغيّر
                    // الصفحة بس فمفيش إعادة رسم مع كل بكسل
                    if (carouselWidth > 0) {
                      const next = Math.max(
                        0,
                        Math.min(
                          visibleMedia.length - 1,
                          Math.round(e.nativeEvent.contentOffset.x / carouselWidth),
                        ),
                      );
                      if (next !== carouselIndex) setCarouselIndex(next);
                    }
                  }}
                  onMomentumScrollEnd={(e) => {
                    if (carouselWidth > 0) {
                      setCarouselIndex(
                        Math.round(e.nativeEvent.contentOffset.x / carouselWidth),
                      );
                    }
                    unlockTabSwipe(carouselLockOwner);
                  }}
                  renderItem={({ item, index }) =>
                    item.type === 'video' ? (
                      // فيديو الكاروسيل بلا غلاف ضغطة: لا دخول
                      // بضغطة واحدة نهائيًا (بند 2)، وأدواته
                      // الناتيف هي صاحبة اللمس.
                      <View style={{ width: carouselWidth || undefined }}>
                        <NaturalVideo
                          frameRatio={frameRatioFor(carouselFirstRatio)}
                        />
                      </View>
                    ) : (
                      <TouchableOpacity
                        activeOpacity={1}
                        accessibilityRole="button"
                        accessibilityLabel={t('misc.a11yViewPhoto')}
                        onPress={(e) => handlePhotoPress(index, e)}
                        style={{ width: carouselWidth || undefined }}>
                        <NaturalImage
                          uri={item.url}
                          cacheKey={item.path}
                          frameRatio={frameRatioFor(carouselFirstRatio)}
                          onNaturalRatio={
                            index === 0 ? setCarouselFirstRatio : undefined
                          }
                        />
                      </TouchableOpacity>
                    )
                  }
                />
                {/* عدّاد الصفحات ٢/٥ فوق الصورة — اللمس بيعدّي من تحته */}
                <View style={styles.carouselCounter} pointerEvents="none">
                  <Text style={styles.carouselCounterText}>
                    {Math.min(carouselIndex + 1, visibleMedia.length)}/{visibleMedia.length}
                  </Text>
                </View>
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
              visibleMedia[0].type === 'video' ? (
                // فيديو التغذية إيماءاته عنده (بند 2): ضغطتين قلب
                // فقط، طويلة 2x، وواحدة لا شيء — بلا غلاف ضغطة
                // يفتح عارض.
                <View style={styles.mediaBleed}>
                  <VideoPlaceholder style={{ width: '100%', aspectRatio: 4 / 5 }} />
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={1}
                  accessibilityRole="button"
                  accessibilityLabel={t('misc.a11yViewPhoto')}
                  onPress={(e) => handlePhotoPress(0, e)}
                  style={styles.mediaBleed}>
                  <NaturalImage
                    uri={visibleMedia[0].url}
                    cacheKey={visibleMedia[0].path}
                  />
                </TouchableOpacity>
              )
            ) : (
              <>
                {!mediaUrl &&
                !mediaFailed &&
                post.media_type !== 'voice' &&
                post.media_type !== 'video' &&
                (post.media_type === 'image' || mediaList.length > 0) &&
                (!dataSaver || imgLoaded) ? (
                  <View style={[styles.mediaBleed, styles.mediaPlaceholder]} />
                ) : null}
                {mediaUrl && post.media_type === 'image' ? (
                  <TouchableOpacity
                    activeOpacity={1}
                    accessibilityRole="button"
                    accessibilityLabel={t('misc.a11yViewPhoto')}
                    onPress={(e) => handlePhotoPress(0, e)}
                    style={styles.mediaBleed}>
                    <NaturalImage
                    uri={mediaUrl}
                    cacheKey={post.media_path ?? undefined}
                  />
                  </TouchableOpacity>
                ) : null}
                {post.media_type === 'video' ? (
                  <View style={styles.mediaBleed}>
                    <VideoPlaceholder style={{ width: '100%', aspectRatio: 4 / 5 }} />
                  </View>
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
                  avatarUri={avatarUrl}
                  avatarName={post.shown_name}
                  fillWidth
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
                  {post.repost_media_path &&
                  post.repost_media_type === 'image' &&
                  !repostImgUrl ? (
                    <View style={styles.repostImg} />
                  ) : null}
                  {repostImgUrl ? (
                    <Image
                      source={{
                        uri: repostImgUrl,
                        cacheKey: post.repost_media_path ?? undefined,
                      }}
                      style={styles.repostImg}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                      allowDownscaling
                      recyclingKey={post.repost_media_path ?? repostImgUrl}
                    />
                  ) : null}
                </View>
              </TouchableOpacity>
            ) : null}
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

        {(post.media_path || mediaList.length > 0) &&
        dataSaver &&
        !imgLoaded &&
        (mediaList.some((m) => m.type !== 'video') ||
          (mediaList.length === 0 && post.media_type !== 'video')) ? (
          <TouchableOpacity
            style={styles.tapToLoad}
            onPress={() => setImgLoaded(true)}>
            <Ionicons
              name={post.media_type === 'video' ? 'videocam-outline' : 'image-outline'}
              size={30}
              color={colors.muted}
            />
            <Text style={styles.tapToLoadText}>{t('chat.tapToLoad')}</Text>
          </TouchableOpacity>
        ) : null}

        {pickerOpen ? (
          <Reanimated.View entering={FadeInDown.springify().damping(16)} style={styles.reactionPicker}>
            {POST_REACTIONS.map((e) => (
              <TouchableOpacity key={e} onPress={() => void doReact(e)} hitSlop={6}
                accessibilityRole="button" accessibilityLabel={`${t('timeline.reactToPost')} ${e}`}
                style={[styles.reactionEmojiBtn, reactions.find((r) => r.mine)?.emoji === e && styles.reactionEmojiMine]}>
                <Text style={styles.reactionEmoji}>{e}</Text>
              </TouchableOpacity>
            ))}
          </Reanimated.View>
        ) : null}
        {reactions.length ? (
          <TouchableOpacity style={styles.reactionSummary} hitSlop={8}
            accessibilityRole="button" accessibilityLabel={t('timeline.whoReacted')}
            onPress={() => router.push(`/likers?type=reactions&id=${post.id}`)}>
            <Text style={styles.reactionSummaryText}>
              {reactions.map((r) => `${r.emoji} ${r.count}`).join('  ·  ')}
            </Text>
          </TouchableOpacity>
        ) : null}
        {/* صف أفعال زي إنستجرام: قلب، تعليق، إعادة نشر، سهم إرسال
            متجمعين في جهة البداية، والحفظ لوحده في الطرف التاني.
            flexDirection row بيحترم الاتجاه: العربي يبدأ من اليمين
            والحفظ شمال، والإنجليزي العكس. */}
        <View style={styles.actions}>
          <View style={styles.actionBtn}>
            <TouchableOpacity onPress={doLike} onLongPress={openReactionPicker} delayLongPress={320} hitSlop={8} style={styles.actionHit} accessibilityRole="button" accessibilityLabel={t(liked ? 'misc.a11yUnlike' : 'misc.a11yLike')} accessibilityState={{ selected: liked }}>
              <Animated.View style={{ transform: [{ scale: likePop }] }}>
                <Ionicons
                  name={liked ? 'heart' : 'heart-outline'}
                  size={26}
                  color={liked ? colors.pink : colors.text}
                />
              </Animated.View>
            </TouchableOpacity>
            <TouchableOpacity onPress={openLikers} hitSlop={8} style={styles.actionHit} accessibilityRole="button" accessibilityLabel={t('timeline.likesCount', { count: likes })}>
              <RollingCount value={likes} style={styles.actionCount} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={() => onOpenComments(post)} hitSlop={8} style={styles.actionBtn} accessibilityRole="button" accessibilityLabel={`${t('misc.a11yComments')} (${commentsCount})`}>
            <Ionicons name="chatbubble-outline" size={24} color={colors.text} />
            <Text style={styles.actionCount}>{commentsCount}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void doRepost()}
            onLongPress={doQuoteRepost}
            delayLongPress={350}
            disabled={repostBusy}
            accessibilityRole="button"
            accessibilityLabel={t(reposted ? 'timeline.undoRepost' : 'timeline.repost')}
            accessibilityState={{ selected: reposted, disabled: repostBusy }}
            hitSlop={8}
            style={[styles.actionBtn, repostBusy && { opacity: 0.55 }]}>
            <Animated.View style={{ transform: [{ scale: repostPop }] }}>
              <Ionicons
                name={reposted ? 'repeat' : 'repeat-outline'}
                size={25}
                color={reposted ? colors.pink : colors.text}
              />
            </Animated.View>
            <Text
              style={[styles.actionCount, reposted && { color: colors.pink }]}>
              {reposts}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShareOpen(true)} hitSlop={12} style={styles.actionBtn} accessibilityRole="button" accessibilityLabel={t('misc.a11yShare')}>
            <Ionicons name="paper-plane-outline" size={23} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void doSave()}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t(saved ? 'misc.a11yUnsavePost' : 'misc.a11ySavePost')}
            accessibilityState={{ selected: saved }}
            style={[styles.actionBtn, styles.actionSave]}>
            <Ionicons
              name={saved ? 'bookmark' : 'bookmark-outline'}
              size={24}
              color={saved ? colors.accent : colors.text}
            />
          </TouchableOpacity>
        </View>
        {shareOpen ? (
          <SharePostSheet
            post={post}
            currentUserId={currentUserId}
            visible={shareOpen}
            onClose={() => setShareOpen(false)}
          />
        ) : null}
        <ProfilePeek
          userId={peek ? post.author_id : null}
          onClose={() => setPeek(false)}
        />
      </View>
    </View>
  );
}

export default memo(PostCard);

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  post: {
    // مسافة 30 بين المنشورات من غير خط فاصل (اختيار أليكس): 15 + 11 + 4
    marginBottom: 11,
    paddingTop: spacing.xs,
    paddingBottom: 15,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  /** هوامش المحتوى النصي (الميديا بس هي اللي من الحافة للحافة) */
  textPad: { paddingHorizontal: spacing.md },
  avatar: { width: 38, height: 38, borderRadius: 19 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md, flexShrink: 1 },
  /** شارة «يتابعك» — بتظهر جنب اسم كاتب البوست لما يكون بيتابعني */
  followsYouBadge: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  followsYouText: { color: colors.muted, fontSize: fonts.sizes.xs, fontWeight: '700' },
  time: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 },
  body: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    paddingHorizontal: spacing.md,
  },
  /** زرار "عرض المزيد / عرض أقل" للنص الطويل في التايم لاين */
  showMoreBtn: {
    marginTop: spacing.xs,
    alignSelf: 'flex-start',
    marginHorizontal: spacing.md,
    // هدف لمس ≥44 مع hitSlop={10}: حشو رأسي بدل ما السطر نفسه يكبر
    paddingVertical: 6,
  },
  showMoreText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700' },
  /** كاروسيل الوسائط المتعددة + النقط */
  // الميديا من الحافة للحافة: شاشات الفيد (رئيسية/مجتمع/بروفايل)
  // edgeToEdge بلا حشو أفقي، والنصوص بهوامشها جوّه PostCard نفسه.
  carouselWrap: { marginTop: spacing.sm, position: 'relative' },
  carouselCounter: {
    position: 'absolute',
    top: spacing.sm,
    end: spacing.sm,
    zIndex: 2,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  carouselCounterText: { color: '#fff', fontSize: fonts.sizes.xs, fontWeight: '700' },
  carouselDots: {
    position: 'absolute',
    bottom: spacing.sm,
    start: 0,
    end: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  carouselDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.55)' },
  carouselDotActive: { backgroundColor: colors.primary, width: 16 },
  /** ميديا مفردة من الحافة للحافة (NaturalImage/NaturalVideo بعرض كامل) */
  mediaBleed: { marginTop: spacing.sm },
  /** إطار محجوز بنفس نسبة الصورة النهائية لحد ما الرابط يوصل */
  mediaPlaceholder: {
    width: '100%',
    aspectRatio: 4 / 5,
    backgroundColor: colors.surfaceLight,
  },
  voiceRow: {
    // فويس البوست بالحجم المريح السابق (~80) والموجة تملأ عرض
    // الفقاعة وارتفاعها (fillWidth) — الأعمدة واضحة عبر المساحة.
    minHeight: 80,
    justifyContent: 'center',
    marginTop: spacing.sm,
    marginHorizontal: spacing.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  repostCard: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  repostName: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700' },
  repostBody: { color: colors.text, fontSize: fonts.sizes.sm, lineHeight: 20, marginTop: 2 },
  repostImg: {
    width: '100%',
    aspectRatio: 16 / 9,
    maxHeight: 220,
    borderRadius: radius.sm,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  poll: {
    marginTop: spacing.md,
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  pollQ: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  pollOpt: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
  },
  // خياري أنا: سطح أفتح سنة + شريط النسبة — من غير إطار
  pollOptMine: { backgroundColor: colors.surfaceLight },
  pollBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    // شريط نسبة التصويت بيبدأ من بداية السطر (يمين في العربي)
    start: 0,
    backgroundColor: withAlpha(colors.primary, 0.2),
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
    flexShrink: 1,
    zIndex: 1,
  },
  /** نص خياري أنا — نفس لون النص العادي عشان يفضل مقروء فوق الشريط:
   *  primaryBright الفاتح كان تباينه ~3.9:1 بس فوق الشريط الممتلئ
   *  في الثيم الفاتح؛ "خياري" باين من الحد البنفسجي + الشريط نفسه. */
  pollOptTextMine: { color: colors.text },
  pollPct: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700', zIndex: 1 },
  pollTotal: { color: colors.faint, fontSize: fonts.sizes.xs },
  // متابعة هادية بلا إطار: نص بنفسجي على سطح خفيف، و«بتتابعه» رمادي
  followChip: {
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  followChipOn: { backgroundColor: colors.surface },
  followChipBusy: { opacity: 0.55 },
  followText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '700' },
  followTextOn: { color: colors.muted },
  // تعديل بلا صندوق/إطار — المؤشر بس (قاعدة الحقول الثابتة)
  editInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 80,
    textAlignVertical: 'top',
    paddingVertical: spacing.xs,
    backgroundColor: 'transparent',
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
    height: 160,
    borderRadius: 0,
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tapToLoadText: { color: colors.muted, fontSize: fonts.sizes.sm },
  /** صف أفعال إنستجرام: المجموعة في جهة البداية والحفظ في الطرف
   *  التاني (marginStart auto) — الاتجاه بيقلب مع اللغة لوحده */
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flexWrap: 'wrap',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  actionSave: { marginStart: 'auto' },
  /** قلب/عدّاد اللايك جوّه عمودهما: نفس ارتفاع اللمس */
  actionHit: { minHeight: 44, justifyContent: 'center' },
  actionCount: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: '700' },
  reactionPicker: { flexDirection: 'row', alignSelf: 'flex-start', gap: 4, marginTop: spacing.sm, marginHorizontal: spacing.md, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.surface },
  reactionEmojiBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  reactionEmojiMine: { backgroundColor: withAlpha(colors.primary, 0.25) },
  reactionEmoji: { fontSize: 22 },
  reactionSummary: { alignSelf: 'flex-start', marginTop: spacing.xs, marginHorizontal: spacing.md, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.full, backgroundColor: colors.surface },
  reactionSummaryText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: '700' },
});
