import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { LinearGradient } from 'expo-linear-gradient';
import { Image as ExpoImage } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Screen } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
import { GlassIconButton } from '../components/GlassIconButton';
import { SmoothSheet } from '../components/SmoothSheet';
import { formatTimeAr } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import { focusComposerInput } from '../lib/focusComposer';
import type { Story } from '../lib/types';
import {
  addStoryComment,
  deleteStory,
  fetchStories,
  getStoryComments,
  getStoryLikeState,
  getStoryStats,
  POST_STORY_CAPTION_PREFIX,
  recordStoryView,
  storySignedUrl,
  toggleStoryLike,
  type StoryComment,
  type StoryStats,
} from '../services/stories';
import { avatarSignedUrl } from '../services/profile';
import { fetchPublicProfile } from '../services/social';
import { getOrCreateConversation, sendTextMessage } from '../services/chat';
import { fonts, radius, spacing } from '../theme';
import { VideoPlaceholder } from '../components/VideoPlaceholder';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

/** مدة القصة الواحدة — شريط التقدم بيمتلئ خلالها */
const STORY_MS = 5000;

/** ستوري فيديو قديمة: عنصر نائب هادئ بملء الشاشة، بلا مشغّل. */
function StoryVideo() {
  return <VideoPlaceholder style={StyleSheet.absoluteFill} />;
}

/** عارض قصص مستخدم واحد: تقدم تلقائي + تنقل باللمس */
export default function StoryViewer() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { userId, storyId } = useLocalSearchParams<{ userId: string; storyId?: string }>();
  const { profile: me, activeIdentityId, isMyIdentityId } = useAuth();
  const [stories, setStories] = useState<Story[]>([]);
  const [idx, setIdx] = useState(0);
  // حالة الجلب صريحة: قبل أول نجاح «…» تحميل حقيقي، وبعده غياب
  // القصة يعني منتهية/مش موجودة، والفشل خطأ — مش «…» للأبد
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // اتفتح على قصة معينة (إشعار) وهي مش في القائمة: منتهية/اتمسحت،
  // ما نفتحش قصة تانية مكانها بالغلط
  const [storyMissing, setStoryMissing] = useState(false);
  // رابط الوسائط مربوط بمعرّف قصته: رابط قصة سابقة ما يتعرضش
  // تحت قصة جديدة لحد ما رابطها هي يوصل
  const [media, setMedia] = useState<{ id: string; url: string } | null>(null);
  // رابط وسائط القصة دي اتحسم وفشل — بدل «…» لحد ما الشريط يخلص
  const [mediaFailedId, setMediaFailedId] = useState<string | null>(null);
  // قصص الصور اللي صورتها اتحمّلت فعلًا — مؤقّت القصة ما يبدأش
  // قبل ما الصورة تظهر، والرجوع لقصة اتحمّلت قبل كده فوري
  const [imageLoadedIds, setImageLoadedIds] = useState<ReadonlySet<string>>(new Set());
  const markImageLoaded = useCallback((id: string) => {
    setImageLoadedIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  // أبعاد الصورة الفعلية — مربوطة بمعرّف القصة عشان أبعاد قصة قديمة
  // متتسربش للجديدة (من غير setState متزامن جوه الـ effect).
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  // تفاعلات الستوري: قلب + تعليقات + إحصائيات المالك
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(0);
  const [comments, setComments] = useState<StoryComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentFocused, setCommentFocused] = useState(false);
  const commentSendingRef = useRef(false);
  const commentInputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  // رد خاص (DM): حارس فوري ضد الإرسال المزدوج + تأكيد هادي
  // بيظهر ويختفي لوحده بدل تنبيه بيقطع المشاهدة.
  const [dmSending, setDmSending] = useState(false);
  const dmSendingRef = useRef(false);
  const [dmNotice, setDmNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const dmNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showDmNotice = useCallback((kind: 'success' | 'error', text: string) => {
    if (dmNoticeTimerRef.current) clearTimeout(dmNoticeTimerRef.current);
    setDmNotice({ kind, text });
    dmNoticeTimerRef.current = setTimeout(() => setDmNotice(null), 2600);
  }, []);
  useEffect(
    () => () => {
      if (dmNoticeTimerRef.current) clearTimeout(dmNoticeTimerRef.current);
    },
    [],
  );
  // قلب القصة: مرآة فورية للحالة + طابور كتابات متسلسل — الضغطات
  // السريعة بتتنفذ بالترتيب على السيرفر وآخر رد هو المعتمد،
  // فالعدد عمره ما يتلخبط من سباق طلبات متوازية.
  const likeRef = useRef({ storyId: '', liked: false, count: 0 });
  const likeChainRef = useRef<Promise<void>>(Promise.resolve());
  const likePendingRef = useRef(0);
  const currentStoryIdRef = useRef<string | null>(null);
  const [stats, setStats] = useState<StoryStats | null>(null);
  const [sheet, setSheet] = useState<'none' | 'views' | 'comments'>('none');
  const viewedRef = useRef(new Set<string>());
  // شريط التقدم المتحرك: القيمة الحالية (0→1) + آخر قيمة وصلها عند الإيقاف
  const [barAnim] = useState(() => new Animated.Value(0));
  const barValueRef = useRef(0);
  // ضغطة مطولة على الستوري = إيقاف مؤقت (زي واتساب)
  const [holding, setHolding] = useState(false);

  // سحب لتحت للخروج من الاستوري (زي واتساب): الشاشة بتنزل مع الصباع
  // وبتبهت؛ الإفلات بعد ربع الشاشة (أو بسرعة كافية لتحت) بيقفلها،
  // وقبل كده بترجع مكانها بنابض.
  const { height: winH } = useWindowDimensions();
  const dragY = useSharedValue(0);
  const dismissDragRef = useRef(false);
  const dismissStartYRef = useRef(0);
  const bottomBarTopRef = useRef(Number.POSITIVE_INFINITY);
  const dismissStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
    opacity: interpolate(dragY.value, [0, winH * 0.6], [1, 0.35], 'clamp'),
  }));
  // كولباكات الـ Pan دي إيفنت هاندلرز بتتنفذ عند اللمس (بعد الريندر)،
  // مش أثناءه — الـ lint مبيقدرش يفرّقها عن طريق سلسلة الـ builder
  // بتاعة gesture-handler، فالسطور دي مستثناة عمدًا.
  /* eslint-disable react-hooks/refs, react-hooks/immutability */
  const dismissPan = Gesture.Pan()
    .activeOffsetY(12)
    .failOffsetX([-12, 12])
    .onBegin((e) => {
      dismissDragRef.current = false;
      dismissStartYRef.current = e.y;
    })
    .onUpdate((e) => {
      // السحب اللي بيبدأ من شريط الرد تحت مبيقفلش الستوري
      if (dismissStartYRef.current > bottomBarTopRef.current) return;
      if (e.translationY <= 0) {
        dragY.value = 0;
        return;
      }
      dismissDragRef.current = true;
      dragY.value = e.translationY;
    })
    .onEnd((e) => {
      if (dismissStartYRef.current > bottomBarTopRef.current) return;
      if (dragY.value > winH * 0.25 || e.velocityY > 900) {
        runOnJS(router.back)();
      } else {
        dragY.value = withSpring(0, { damping: 20, stiffness: 300 });
      }
    });
  /* eslint-enable react-hooks/refs, react-hooks/immutability */

  const load = useCallback(async () => {
    // من غير معرّف مستخدم مفيش قصة تتجاب — حالة منتهية/غير موجودة
    // صريحة بدل «…» ما بتخلصش
    if (!userId) {
      setLoaded(true);
      return;
    }
    try {
    const all = await fetchStories();
    const mine = all.filter((s) => s.user_id === userId);
    setStories(mine);
    setLoaded(true);
    setLoadError(false);
    // فتح على قصة معينة (من إشعار مثلًا) بدل أول قصة
    if (storyId) {
      const i = mine.findIndex((s) => s.id === storyId);
      if (i >= 0) {
        setIdx(i);
        setStoryMissing(false);
      } else {
        setStoryMissing(true);
      }
    }
    // لقطة الكاتب المجمّدة من صف الستوري (لو الهجرة أضافتها) بتتفضّل
    // على الحلّ الحي من الملف — وإلا السلوك القديم زي ما هو.
    const snap = mine[0];
    if (snap?.shown_name) {
      setName(snap.shown_name);
      setAvatar(await avatarSignedUrl(snap.author_avatar_url ?? null));
    } else {
      const pub = await fetchPublicProfile(userId);
      if (pub) {
        setName(pub.shown_name);
        setAvatar(await avatarSignedUrl(pub.avatar_url));
      }
    }
    } catch {
      // فشل الشبكة: الستوريهات المعروضة تفضل، ولو لسه مفيش قصة
      // معروضة تظهر حالة خطأ بإعادة محاولة بدل «…» للأبد
      setLoadError(true);
    }
  }, [userId, storyId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const current = stories[idx];

  useEffect(() => {
    currentStoryIdRef.current = current?.id ?? null;
  }, [current]);

  useEffect(() => {
    let live = true;
    if (current?.type === 'image') {
      storySignedUrl(current.media_path).then((u) => {
        if (!live) return;
        setMedia(u ? { id: current.id, url: u } : null);
        // الرابط اتحسم ومفيش رابط: فشل صريح بدل «…» لحد آخر الشريط
        if (!u) setMediaFailedId(current.id);
        else setMediaFailedId((prev) => (prev === current.id ? null : prev));
      }).catch(() => {
        if (live) setMediaFailedId(current.id);
      });
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMedia(null);
    }
    return () => {
      live = false;
    };
  }, [current]);

  // تفاعلات القصة الحالية: سجّل المشاهدة مرة واحدة، وحمّل القلب/التعليقات/الإحصائيات
  useEffect(() => {
    // قصة مطلوبة واختفت: الشاشة حالة انتهاء، فلا مشاهدة تتسجل
    // لقصة ما اتعرضتش أصلًا
    if (!current || !me || storyMissing) return;
    const isMine = isMyIdentityId(current.user_id);
    if (!isMine && !viewedRef.current.has(current.id)) {
      viewedRef.current.add(current.id);
      void recordStoryView(current.id);
    }
    let live = true;
    if (isMine) {
      void getStoryStats(current.id)
        .then((s) => {
          if (live && s) setStats(s);
        })
        .catch(() => {
          // الإحصائيات المعروضة تفضل عند فشل الشبكة
        });
      // تعليقات الستوري خاصة بصاحبها بس (قرار Alex): غير المالك
      // ما بيجلبش التعليقات أصلاً ولا بيشوف قائمة المعلّقين.
      void getStoryComments(current.id)
        .then((list) => {
          if (live) setComments(list);
        })
        .catch(() => {
          // التعليقات المعروضة تفضل عند فشل الشبكة
        });
    } else {
      void getStoryLikeState(current.id)
        .then((s) => {
          // لو المستخدم ضغط القلب قبل ما التحميل يخلص، الحالة
          // المتفائلة/رد السيرفر أحدث — التحميل القديم ما يرجّعهاش.
          if (live && s && !(likeRef.current.storyId === current.id && likePendingRef.current > 0)) {
            likeRef.current = { storyId: current.id, liked: s.liked, count: s.likes };
            setLiked(s.liked);
            setLikesCount(s.likes);
          }
        })
        .catch(() => {
          // حالة القلب المعروضة تفضل عند فشل الشبكة
        });
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCommentText('');
    // قلب/عدد قصة سابقة ما يتسربوش لقصة جديدة لحد ما حالتها تحمل
    if (likeRef.current.storyId !== current.id) {
      setLiked(false);
      setLikesCount(0);
    }
    // تعليقات/ورقة قصة سابقة ما تتسربش لقصة جديدة
    setComments([]);
    setSheet('none');
    return () => {
      live = false;
    };
  }, [current, me, isMyIdentityId, storyMissing]);

  // شريط التقدم بيمتلئ 0→100% خلال مدة القصة، والانتقال للقصة اللي بعدها
  // بيحصل لما الأنيميشن يخلص — فالإيقاف المؤقت (تعليق/ورقة/ضغطة مطولة)
  // بيوقف الشريط والمؤقت مع بعض، والإفلات بيكمل من نفس النقطة
  // صورة القصة لسه بتتحمّل (رابط موقّع أو الصورة نفسها): المؤقّت
  // وشريط التقدم واقفين لحد ما تظهر، فمدة العرض كاملة من لحظة
  // ظهورها مش من لحظة فتحها. الفشل الصريح بيحرّر المؤقّت.
  const waitingImage =
    current?.type === 'image' &&
    mediaFailedId !== current.id &&
    !imageLoadedIds.has(current.id);
  const paused = commentFocused || sheet !== 'none' || holding || dmSending || waitingImage;
  // سقف انتظار التحميل: شبكة معلّقة ما تحبسش القصة للأبد —
  // بعد ١٥ ثانية المؤقّت بيكمل عادي (والتنقل باللمس شغال طول الوقت)
  useEffect(() => {
    if (!waitingImage || !current) return;
    const id = current.id;
    const timer = setTimeout(() => markImageLoaded(id), 15000);
    return () => clearTimeout(timer);
  }, [waitingImage, current, markImageLoaded]);
  /** ضغطة سريعة (<250ms) على الثلث الأيمن/الأيسر = تنقّل، والضغطة
   *  المطولة = إيقاف مؤقت طول ما الإصبع على الشاشة */
  const HOLD_TAP_MS = 250;
  const holdZoneRef = useRef<'start' | 'center' | 'end'>('center');
  const holdPressAtRef = useRef(0);
  const holdGrant = (zone: 'start' | 'center' | 'end') => {
    holdZoneRef.current = zone;
    holdPressAtRef.current = Date.now();
    setHolding(true);
  };
  const holdRelease = () => {
    const pressMs = Date.now() - holdPressAtRef.current;
    setHolding(false);
    // سحبة إغلاق لتحت حصلت — متتنقلش لقصة تانية بالغلط عند الإفلات
    if (dismissDragRef.current) {
      dismissDragRef.current = false;
      return;
    }
    if (pressMs < HOLD_TAP_MS) {
      if (holdZoneRef.current === 'start') {
        if (idx > 0) setIdx(idx - 1);
      } else if (holdZoneRef.current === 'end') {
        if (idx < stories.length - 1) setIdx(idx + 1);
        else router.back();
      }
    }
  };
  const holdTerminate = () => {
    // النظام قتل اللمسة من برّه — عاملها زي الإفلات
    holdRelease();
  };
  useEffect(() => {
    // قصة جديدة = شريط من الصفر
    barValueRef.current = 0;
    barAnim.setValue(0);
  }, [idx, barAnim]);
  useEffect(() => {
    // حالة الانتهاء ما لهاش شريط — ما تخرجش لوحدها بعد ٥ ثواني
    if (!stories.length || !current || storyMissing) return;
    if (paused) {
      barAnim.stopAnimation((v) => {
        barValueRef.current = v;
      });
      return;
    }
    const storyMs = STORY_MS;
    const remaining = Math.max(200, (1 - barValueRef.current) * storyMs);
    const anim = Animated.timing(barAnim, {
      toValue: 1,
      duration: remaining,
      useNativeDriver: false,
    });
    anim.start(({ finished }) => {
      if (!finished) return;
      if (idx < stories.length - 1) setIdx(idx + 1);
      else router.back();
    });
    return () => anim.stop();
  }, [idx, paused, stories.length, current, barAnim, storyMissing]);

  // مفيش قصة معروضة: تحميل حقيقي قبل أول جلب، وبعده يا خطأ شبكة
  // يا قصة منتهية/مش موجودة — في الحالتين رجوع وإعادة محاولة بدل
  // «…» ما بتخلصش. ولو اتفتح على قصة معينة واختفت، نفس حالة
  // الانتهاء حتى لو صاحبها عنده قصص تانية.
  if (!current || storyMissing) {
    const failed = loadError && !loaded;
    const settled = loaded || failed;
    return (
      <Screen>
        <View style={styles.stateCenter}>
          {settled ? (
            <>
              <Ionicons
                name={failed ? 'cloud-offline-outline' : 'time-outline'}
                size={44}
                color={colors.faint}
              />
              <Text style={styles.stateTitle}>
                {failed ? t('common.error') : t('misc.storyExpiredTitle')}
              </Text>
              {!failed ? (
                <Text style={styles.stateBody}>{t('misc.storyExpiredBody')}</Text>
              ) : null}
              <TouchableOpacity
                hitSlop={8}
                style={styles.stateBtn}
                onPress={() => {
                  setLoadError(false);
                  void load();
                }}>
                <Text style={styles.stateBtnText}>{t('common.retry')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                hitSlop={8}
                style={styles.stateBtn}
                onPress={() => router.back()}>
                <Text style={styles.stateBtnText}>{t('common.back')}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={{ color: colors.muted, textAlign: 'center' }}>…</Text>
              <TouchableOpacity
                hitSlop={8}
                style={styles.stateBtn}
                onPress={() => router.back()}>
                <Text style={styles.stateBtnText}>{t('common.back')}</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </Screen>
    );
  }

  const mine = isMyIdentityId(current.user_id);
  const mediaUrl = media?.id === current.id ? media.url : null;

  /** تعليق القصة — عمود stories.caption (مش في نوع Story لسه).
   *  كارت منشور مشترك لستوري بيخزن علامة darklink-post:<id> هنا:
   *  ما تتعرضش كنص، وزرار «عرض المنشور» بيفتح المنشور نفسه. */
  const rawCaption = (current as Story & { caption?: string | null }).caption ?? null;
  const sharedPostId = rawCaption?.startsWith(POST_STORY_CAPTION_PREFIX)
    ? rawCaption.slice(POST_STORY_CAPTION_PREFIX.length) || null
    : null;
  const caption = sharedPostId ? null : rawCaption;

  /** فتح قائمة اللي عجبتهم القصة */
  const openLikers = () => {
    if (!current) return;
    router.push({ pathname: '/likers', params: { type: 'story', id: current.id } });
  };

  const onDelete = () => {
    appAlert(t('stories.delete'), t('stories.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          if (await deleteStory(current)) router.back();
        },
      },
    ]);
  };

  /** قلب / إلغاء قلب — تحديث متفائل فوري، والكتابات بتتسلسل
   *  في طابور واحد: ضغطات سريعة ما تبعتش طلبات متوازية تتسابق
   *  على العدد، وآخر رد من السيرفر هو الحالة المعتمدة. */
  const onToggleLike = () => {
    if (!current) return;
    const storyId = current.id;
    const base =
      likeRef.current.storyId === storyId
        ? likeRef.current
        : { storyId, liked, count: likesCount };
    const next = {
      storyId,
      liked: !base.liked,
      count: Math.max(0, base.count + (base.liked ? -1 : 1)),
    };
    likeRef.current = next;
    setLiked(next.liked);
    setLikesCount(next.count);
    likePendingRef.current += 1;
    likeChainRef.current = likeChainRef.current.then(async () => {
      let res: { liked: boolean; likes: number } | null = null;
      try {
        res = await toggleStoryLike(storyId);
      } catch {
        res = null;
      }
      likePendingRef.current -= 1;
      // لسه فيه ضغطات في الطابور: حالتها المتفائلة أحدث، وآخر
      // طلب في الطابور هو اللي هيعتمد رد السيرفر.
      if (likePendingRef.current > 0) return;
      const apply = (likedValue: boolean, count: number) => {
        if (likeRef.current.storyId === storyId) {
          likeRef.current = { storyId, liked: likedValue, count };
        }
        // ما نكتبش على عرض قصة تانية لو المستخدم اتنقل خلاص
        if (currentStoryIdRef.current === storyId) {
          setLiked(likedValue);
          setLikesCount(count);
        }
      };
      if (res) {
        apply(res.liked, res.likes);
        return;
      }
      // آخر كتابة فشلت: ارجع لحقيقة السيرفر، ولو الجلب فشل
      // كمان اعكس آخر خطوة متفائلة بس.
      try {
        const truth = await getStoryLikeState(storyId);
        // ضغطة جديدة دخلت الطابور أثناء الجلب: حالتها أحدث،
        // وآخر طلب هيعتمد رد السيرفر — ما نكتبش فوقها.
        if (likePendingRef.current > 0) return;
        if (truth) {
          apply(truth.liked, truth.likes);
          return;
        }
      } catch {
        if (likePendingRef.current > 0) return;
        // نكمل للعكس المحلي تحت
      }
      const cur = likeRef.current;
      if (cur.storyId === storyId) {
        apply(!cur.liked, Math.max(0, cur.count + (cur.liked ? -1 : 1)));
      }
    });
  };

  const onSendComment = async () => {
    if (!current || commentSendingRef.current) return;
    if (!commentText.trim()) {
      focusComposerInput(commentInputRef);
      return;
    }
    const body = commentText.trim();
    const storyId = current.id;
    commentSendingRef.current = true;
    let sent = false;
    try {
      sent = await addStoryComment(storyId, body);
    } catch {
      sent = false;
    } finally {
      commentSendingRef.current = false;
    }
    if (!sent) {
      // النص يفضل في الصندوق زي ما هو — كان بيتمسح قبل الإرسال
      // والفشل صامت، فالتعليق يضيع من غير ما المستخدم يعرف.
      appAlert(t('common.error'), t('misc.commentSendFailed'));
      return;
    }
    // امسح بس لو النص ما اتغيرش أثناء الإرسال (كتابة جديدة تفضل)
    setCommentText((prev) => (prev.trim() === body ? '' : prev));
    // المعلّق نفسه ما بيشوفش تعليقات الستوري — صاحبها بس.
    if (mine) {
      try {
        setComments(await getStoryComments(storyId));
        const s = await getStoryStats(storyId);
        if (s) setStats(s);
      } catch {
        // التعليقات/الإحصائيات المعروضة تفضل عند فشل إعادة الجلب
      }
    }
  };

  /** رد خاص على القصة: نفس النص بيتبعت رسالة خاصة لصاحب القصة
   *  (زي رد الستوري في إنستجرام) — التعليق العام بيفضل زي ما هو.
   *  حارس busy فوري يمنع الإرسال المزدوج، والتأكيد هادي بيظهر
   *  فوق الشريط ويختفي لوحده بدل تنبيه بيقطع المشاهدة. */
  const onReplyDM = async () => {
    if (!current || !me || dmSendingRef.current) return;
    // ضغطة «رد» من غير نص: الكيبورد يطلع فورًا للكتابة (كانت
    // ضغطة صامتة بلا أي أثر) — اقفل أي ورقة الأول وبعدين ركّز
    // بنفس تركيز رد الشات القوي.
    if (!commentText.trim()) {
      setSheet('none');
      focusComposerInput(commentInputRef);
      return;
    }
    const body = commentText.trim();
    const storyId = current.id;
    const authorId = current.user_id;
    dmSendingRef.current = true;
    setDmSending(true);
    let sent = false;
    try {
      const convId = await getOrCreateConversation(authorId);
      if (convId) {
        sent = !!(await sendTextMessage(
          convId,
          activeIdentityId,
          t('misc.storyReplyPrefix', { body }),
          null,
          storyId,
        ));
      }
    } catch {
      sent = false;
    } finally {
      dmSendingRef.current = false;
      setDmSending(false);
    }
    if (sent) {
      // امسح بس لو النص ما اتغيرش أثناء الإرسال (كتابة جديدة تفضل)
      setCommentText((prev) => (prev.trim() === body ? '' : prev));
      showDmNotice('success', t('misc.storyReplySent'));
    } else {
      // النص يفضل في الصندوق زي ما هو لإعادة المحاولة
      showDmNotice('error', t('misc.storyReplyFailed'));
    }
  };

  return (
    <GestureDetector gesture={dismissPan}>
      <Reanimated.View style={[styles.root, dismissStyle]}>
      {/* الهيدر فوق الوسائط — أشرطة التقدم + الاسم/الوقت/الأزرار عايمة فوق
          الستوري نفسها (مش واخدة مكان من التخطيط)، مع تدرّج معتم من فوق
          عشان تتقري على أي صورة. الطبقة دي فوق مناطق اللمس (zIndex). */}
      <View style={[styles.headerOverlay, { paddingTop: insets.top }]}>
        <LinearGradient
          colors={['rgba(0,0,0,0.6)', 'rgba(0,0,0,0)']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {/* أشرطة التقدم — الحالية بتمتلئ مع الوقت، اللي فاتت ممتلئة، واللي جاية فاضية */}
        <View style={styles.bars}>
        {stories.map((s, i) => (
          <View key={s.id} style={styles.barTrack}>
            {i < idx ? (
              <View style={[styles.barFill, { width: '100%' }]} />
            ) : i === idx ? (
              <Animated.View
                style={[
                  styles.barFill,
                  {
                    width: barAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['0%', '100%'],
                    }),
                  },
                ]}
              />
            ) : (
              <View style={[styles.barFill, { width: '0%' }]} />
            )}
          </View>
        ))}
      </View>
      <View style={styles.header}>
        <IntentionalPressable
          hitSlop={6}
          style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
          onPress={() =>
            mine
              ? router.navigate('/(tabs)/profile')
              : router.push({ pathname: '/user/[id]', params: { id: userId } })
          }>
          <Avatar uri={avatar} name={name} size={34} />
          <Text style={styles.name}>{name}</Text>
        </IntentionalPressable>
        <Text style={styles.time}>
          {formatTimeAr(current.created_at, 'relative')}
        </Text>
        <View style={{ flex: 1 }} />
        {mine ? (
          <GlassIconButton name="trash-outline" size={18} inverse danger onPress={onDelete} accessibilityLabel={t('common.delete')} />
        ) : null}
        <GlassIconButton name="close" size={20} inverse onPress={() => router.back()} accessibilityLabel={t('common.close')} />
      </View>
      </View>

      {current.type === 'video' ? (
        <StoryVideo />
      ) : current.type === 'image' ? (
        mediaUrl && mediaFailedId !== current.id ? (
          <View style={styles.imageWrap}>
            {/* خلفية مموهة من نفس الصورة تملا الشاشة، والصورة نفسها
                كاملة فوقها من غير أي قص — مفيش فراغ ومفيش جزء ضايع */}
            <ExpoImage
              source={{ uri: mediaUrl }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              blurRadius={40}
            />
            <View style={styles.imageBackdropDim} />
            <ExpoImage
              source={{ uri: mediaUrl }}
              style={styles.image}
              contentFit="contain"
              onLoad={() => markImageLoaded(current.id)}
              onError={() => setMediaFailedId(current.id)}
            />
          </View>
        ) : mediaFailedId === current.id ? (
          <View style={styles.mediaFailed}>
            <Ionicons name="image-outline" size={44} color="rgba(255,255,255,0.55)" />
            <Text style={styles.mediaFailedText}>{t('common.mediaLoadFailed')}</Text>
          </View>
        ) : (
          <Text style={styles.loading}>…</Text>
        )
      ) : (
        <View style={[styles.textBox, { backgroundColor: colors.primary }]}>
          <Text style={styles.storyText}>{current.body}</Text>
        </View>
      )}

      {/* تعليق قصة الصورة — فوق الصورة وتحت شريط التفاعل، واللمس بيعدّي
          من تحته (pointerEvents none) عشان التنقل بالضغطة يفضل شغال */}
      {(current.type === 'image' || current.type === 'video') && caption ? (
        <View style={styles.captionWrap} pointerEvents="none">
          <Text style={styles.captionText}>{caption}</Text>
        </View>
      ) : null}

      {/* كارت منشور في الستوري: دوسة تفتح المنشور نفسه */}
      {sharedPostId ? (
        <View style={[styles.captionWrap, styles.viewPostWrap]}>
          <TouchableOpacity
            style={styles.viewPostBtn}
            activeOpacity={0.8}
            accessibilityLabel={t('stories.viewPost')}
            onPress={() =>
              router.push({ pathname: '/post/[id]', params: { id: sharedPostId } })
            }>
            <Ionicons name="open-outline" size={17} color={colors.white} />
            <Text style={styles.viewPostText}>{t('stories.viewPost')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* مناطق اللمس للتنقل — ضغطة سريعة يمين/شمال بتنقّل، وضغطة مطولة
          في أي حتة بتوقف الستوري والشريط لحد ما تسيب إيدك (زي واتساب).
          responder مباشر (مش TouchableOpacity) عشان المتصفح على موبايل
          الويب بيسرق الضغطة المطولة بعد ~ثانية ويفصل الإيقاف: الزرار
          بيرفض يسلّم اللمسة (onResponderTerminationRequest false) فالإيقاف
          بيفضل شغال طول ما الإصبع على الشاشة — نفس إصلاح المايك. */}
      <View
        style={[styles.tapStart, { top: insets.top + 80 }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={() => holdGrant('start')}
        onResponderRelease={holdRelease}
        onResponderTerminate={holdTerminate}
      />
      <View
        style={[styles.tapCenter, { top: insets.top + 80 }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={() => holdGrant('center')}
        onResponderRelease={holdRelease}
        onResponderTerminate={holdTerminate}
      />
      <View
        style={[styles.tapEnd, { top: insets.top + 80 }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={() => holdGrant('end')}
        onResponderRelease={holdRelease}
        onResponderTerminate={holdTerminate}
      />

      {/* شريط التفاعل: قلب + تعليق (مشاهد) أو إحصائيات (مالك) */}
      <KeyboardAvoidingView automaticOffset
        behavior="padding"
        style={styles.bottomBarWrap}
        onLayout={(e) => {
          bottomBarTopRef.current = e.nativeEvent.layout.y;
        }}>
        {/* تدرّج سفلي بدل الشريط الغامق الثابت — الأزرار تتقري
            فوق الصورة من غير ما تقطعها */}
        <LinearGradient
          colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.6)']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {/* تأكيد هادي لرد القصة — بيظهر فوق الشريط ويختفي لوحده،
            واللمس بيعدي من تحته فالمشاهدة ما تتقطعش */}
        {dmNotice ? (
          <View style={styles.dmNoticeWrap} pointerEvents="none">
            <View style={styles.dmNotice}>
              <Ionicons
                name={dmNotice.kind === 'success' ? 'checkmark-circle' : 'cloud-offline-outline'}
                size={16}
                color={colors.white}
              />
              <Text style={styles.dmNoticeText}>{dmNotice.text}</Text>
            </View>
          </View>
        ) : null}
        <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
          {mine ? (
            <>
              <TouchableOpacity style={styles.barBtn} onPress={() => setSheet('views')}>
                <Ionicons name="eye-outline" size={22} color={colors.white} />
                <Text style={styles.barBtnText}>{stats?.views ?? 0}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.barBtn} onPress={() => setSheet('comments')}>
                <Ionicons name="chatbubble-outline" size={22} color={colors.white} />
                <Text style={styles.barBtnText}>
                  {stats?.comments ?? comments.length}
                </Text>
              </TouchableOpacity>
              <View style={styles.barBtn}>
                <Ionicons name="heart" size={22} color={colors.pink} />
                <TouchableOpacity onPress={openLikers} hitSlop={6} style={styles.likeBtn}>
                  <Text style={styles.barBtnText}>{stats?.likes ?? 0}</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <View style={styles.commentBox}>
                <TextInput
                  ref={commentInputRef}
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder={t('stories.addComment')}
                  placeholderTextColor="rgba(255,255,255,0.6)"
                  style={styles.commentInput}
                  onFocus={() => setCommentFocused(true)}
                  onBlur={() => setCommentFocused(false)}
                  maxLength={500}
                />
                <TouchableOpacity onPress={() => void onSendComment()} hitSlop={6}>
                  <Ionicons name="send" size={20} color={colors.white} style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }} />
                </TouchableOpacity>
              </View>
              <View style={styles.barBtn}>
                <TouchableOpacity onPress={onToggleLike} hitSlop={6} style={styles.likeBtn}>
                  <Ionicons
                    name={liked ? 'heart' : 'heart-outline'}
                    size={24}
                    color={liked ? colors.pink : colors.white}
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={openLikers} hitSlop={6} style={styles.likeBtn}>
                  <Text style={styles.barBtnText}>{likesCount}</Text>
                </TouchableOpacity>
              </View>
              {/* لا زر تعليقات للمشاهد: تعليقات الستوري لصاحبها بس */}
              {/* رد خاص لصاحب القصة (رسالة خاصة مش تعليق عام) */}
              <TouchableOpacity
                style={[styles.barBtn, { opacity: dmSending ? 0.45 : 1 }]}
                onPress={() => void onReplyDM()}
                disabled={dmSending}
                hitSlop={6}>
                <Ionicons name="chatbubble-ellipses-outline" size={22} color={colors.white} />
                <Text style={styles.barBtnText}>{t('misc.reply')}</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </KeyboardAvoidingView>

      {/* ورقة المشاهدات / التعليقات */}
      <SmoothSheet
        visible={sheet !== 'none' && mine}
        onClose={() => setSheet('none')}
        dragHandleOnly
        sheetStyle={styles.sheet}>
            <Text style={styles.sheetTitle}>
              {sheet === 'views' ? t('stories.viewers') : t('stories.comments')}
            </Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {sheet === 'views' ? (
                stats?.viewers.length ? (
                  stats.viewers.map((v) => (
                    <IntentionalPressable
                      key={v.user_id}
                      style={styles.personRow}
                      onPress={() => {
                        setSheet('none');
                        setTimeout(() => {
                          router.push({ pathname: '/user/[id]', params: { id: v.user_id } });
                        }, 300);
                      }}>
                      <PersonAvatar
                        key={v.avatar_url ?? 'none'}
                        path={v.avatar_url}
                        name={v.shown_name}
                        size={36}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.personName}>
                          {v.shown_name}
                        </Text>
                        <Text style={styles.personTime}>{formatTimeAr(v.viewed_at, 'relative')}</Text>
                      </View>
                    </IntentionalPressable>
                  ))
                ) : (
                  <Text style={styles.emptyText}>{t('stories.noViews')}</Text>
                )
              ) : mine && comments.length ? (
                comments.map((c) => (
                  <IntentionalPressable
                    key={c.id}
                    style={styles.personRow}
                    onPress={() => {
                      setSheet('none');
                      router.push({ pathname: '/user/[id]', params: { id: c.user_id } });
                    }}>
                    <PersonAvatar
                      key={c.avatar_url ?? 'none'}
                      path={c.avatar_url}
                      name={c.shown_name}
                      size={36}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName}>
                        {c.shown_name}
                      </Text>
                      <Text style={styles.personBody}>{c.body}</Text>
                      <Text style={styles.personTime}>{formatTimeAr(c.created_at, 'relative')}</Text>
                    </View>
                  </IntentionalPressable>
                ))
              ) : (
                <Text style={styles.emptyText}>{t('stories.noComments')}</Text>
              )}
            </ScrollView>
      </SmoothSheet>
      </Reanimated.View>
    </GestureDetector>
  );
}

/** صورة شخص في ورقة المشاهدات/التعليقات — مسار التخزين بيتحول لرابط موقّع */
function PersonAvatar({
  path,
  name,
  size,
}: {
  path: string | null;
  name: string;
  size: number;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!path) return;
    avatarSignedUrl(path).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [path]);
  return <Avatar uri={url} name={name} size={size} />;
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  bars: { flexDirection: 'row', gap: 4, paddingHorizontal: spacing.sm, marginTop: spacing.xs },
  barTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: colors.white },
  /** الهيدر فوق الوسائط — عايم فوق الستوري (مش واخد مكان من التخطيط) */
  headerOverlay: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    zIndex: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  avatar: { width: 34, height: 34, borderRadius: 17 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.white, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  time: { color: 'rgba(255,255,255,0.7)', fontSize: fonts.sizes.xs },
  imageWrap: { flex: 1, width: '100%', backgroundColor: '#000' },
  imageBackdropDim: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  image: { flex: 1, width: '100%' },
  loading: { flex: 1, color: colors.white, textAlign: 'center', textAlignVertical: 'center' },
  /** حالة خطأ/انتهاء بملء الشاشة — أيقونة + نص + رجوع/إعادة محاولة */
  stateCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  stateTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  stateBody: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  stateBtn: { marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  stateBtnText: {
    color: colors.primary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  mediaFailed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  mediaFailedText: { color: 'rgba(255,255,255,0.7)', fontSize: fonts.sizes.md },
  /** قصة نصية بملء الشاشة — نفس التدرج، من غير هوامش أو حواف مدورة */
  textBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  storyText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    lineHeight: 34,
  },
  /** تعليق قصة الصورة — فوق الصورة وفوق شريط التفاعل السفلي */
  captionWrap: {
    position: 'absolute',
    start: spacing.md,
    end: spacing.md,
    bottom: 96,
    alignItems: 'center',
  },
  captionText: {
    color: colors.white,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    lineHeight: 24,
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  // فوق مناطق لمس التنقل عشان الدوسة توصل للزرار مش للتنقل
  viewPostWrap: { zIndex: 5, elevation: 5 },
  viewPostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  viewPostText: {
    color: colors.white,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  // userSelect: none عشان المتصفح ما يبدأش تحديد نص / قائمة ضغطة مطولة
  // ويسرق اللمسة من الـ responder
  tapStart: { position: 'absolute', start: 0, top: 0, bottom: 0, width: '35%', userSelect: 'none' },
  tapCenter: { position: 'absolute', left: '35%', right: '35%', top: 0, bottom: 0, userSelect: 'none' },
  tapEnd: { position: 'absolute', end: 0, top: 0, bottom: 0, width: '35%', userSelect: 'none' },
  /** شريط التفاعل السفلي — فوق مناطق اللمس (بيترسم بعدها) */
  bottomBarWrap: { position: 'absolute', start: 0, end: 0, bottom: 0, zIndex: 10 },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  barBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: 4,
    minHeight: 44,
    minWidth: 44,
  },
  // هدف لمس القلب (والعدد جنبه) 44×44 كاملة، مش 32 + hitSlop
  likeBtn: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  dmNoticeWrap: { alignItems: 'center', paddingHorizontal: spacing.md, marginBottom: spacing.xs },
  dmNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  dmNoticeText: { color: colors.white, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
  barBtnText: {
    color: colors.white,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  commentBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  commentInput: {
    flex: 1,
    color: colors.white,
    fontSize: fonts.sizes.md,
    textAlign: isAppRTL() ? 'right' : 'left',
  },
  sheet: {
    backgroundColor: colors.sheet,
    borderTopStartRadius: 26,
    borderTopEndRadius: 26,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  sheetTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.sm,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  personName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  personBody: { color: colors.text, fontSize: fonts.sizes.md, marginTop: 2 },
  personTime: { color: colors.muted, fontSize: fonts.sizes.xs, marginTop: 2 },
  emptyText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
});
