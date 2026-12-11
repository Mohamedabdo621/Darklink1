import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  I18nManager,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { LinearGradient } from 'expo-linear-gradient';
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
import { GlassIconButton } from '../components/GlassIconButton';
import { formatTimeAr } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import type { Story } from '../lib/types';
import {
  addStoryComment,
  deleteStory,
  fetchStories,
  getStoryComments,
  getStoryLikeState,
  getStoryStats,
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

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

/** مدة القصة الواحدة — شريط التقدم بيمتلئ خلالها */
const STORY_MS = 5000;

/** فيديو الستوري (بند 50): صوت شغال، والضغطة في النص بتكتم/تفك
 *  الكتم. المدة الحقيقية (لحد 60 ثانية) بتتبلّغ للأب عشان شريط
 *  التقدم يمشي على مدة الفيديو مش 5 ثواني. */
function StoryVideo({
  url,
  active,
  muted,
  onDuration,
}: {
  url: string;
  active: boolean;
  muted: boolean;
  onDuration: (ms: number) => void;
}) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = false;
  });
  React.useEffect(() => {
    // expo-video بتوثّق الكتم بالكتابة المباشرة على player.muted؛
    // مفيش setter بديل، والـ player نفسه بيتعمل من useVideoPlayer.
    // eslint-disable-next-line react-hooks/immutability -- documented expo-video API: muting is a writable player property, no setter exists
    player.muted = muted;
  }, [muted, player]);
  React.useEffect(() => {
    if (active) player.play();
    else player.pause();
    return () => player.pause();
  }, [active, player]);
  React.useEffect(() => {
    const sub = player.addListener('statusChange', (e) => {
      if (e.status === 'readyToPlay' && player.duration > 0) {
        onDuration(Math.min(60000, Math.round(player.duration * 1000)));
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);
  return <VideoView player={player} style={{ flex: 1, width: '100%' }} contentFit="cover" />;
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
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  // أبعاد الصورة الفعلية — مربوطة بمعرّف القصة عشان أبعاد قصة قديمة
  // متتسربش للجديدة (من غير setState متزامن جوه الـ effect).
  const [imgSize, setImgSize] = useState<{ id: string; width: number; height: number } | null>(null);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  // تفاعلات الستوري: قلب + تعليقات + إحصائيات المالك
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(0);
  const [comments, setComments] = useState<StoryComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentFocused, setCommentFocused] = useState(false);
  const [stats, setStats] = useState<StoryStats | null>(null);
  // بند 50: مدة الفيديو الحالي (مللي ثانية) + حالة الكتم
  const [videoMs, setVideoMs] = useState<number | null>(null);
  const [videoMuted, setVideoMuted] = useState(false);
  /** البند 88: إشعار عابر للكتم/إلغاء الكتم (الكتم من زر الهيدر
   *  بس — الدوسة الوسطى مبقتش بتكتم بصمت) */
  const [muteNote, setMuteNote] = useState<string | null>(null);
  const muteNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleMute = useCallback(() => {
    setVideoMuted((m) => {
      const next = !m;
      setMuteNote(next ? 'muted' : 'unmuted');
      if (muteNoteTimerRef.current) clearTimeout(muteNoteTimerRef.current);
      muteNoteTimerRef.current = setTimeout(() => setMuteNote(null), 1500);
      return next;
    });
  }, []);
  useEffect(
    () => () => {
      if (muteNoteTimerRef.current) clearTimeout(muteNoteTimerRef.current);
    },
    [],
  );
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
  const { width: winW, height: winH } = useWindowDimensions();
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
    if (!userId) return;
    const all = await fetchStories();
    const mine = all.filter((s) => s.user_id === userId);
    setStories(mine);
    // فتح على قصة معينة (من إشعار مثلًا) بدل أول قصة
    if (storyId) {
      const i = mine.findIndex((s) => s.id === storyId);
      if (i >= 0) setIdx(i);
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
  }, [userId, storyId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const current = stories[idx];

  useEffect(() => {
    let live = true;
    if (current && (current.type === 'image' || (current.type as string) === 'video')) {
      storySignedUrl(current.media_path).then((u) => {
        if (!live) return;
        setMediaUrl(u);
        // أبعاد الصورة الفعلية — لو معرفناهاش، الافتراضي الآمن هو
        // العرض الكامل جوه الشاشة (من غير أي جزء يعدي برّه).
        if (u) {
          Image.getSize(
            u,
            (w, h) => {
              if (live) setImgSize({ id: current.id, width: w, height: h });
            },
            () => {
              if (live) setImgSize(null);
            },
          );
        }
      });
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMediaUrl(null);
    }
    return () => {
      live = false;
    };
  }, [current]);

  // تفاعلات القصة الحالية: سجّل المشاهدة مرة واحدة، وحمّل القلب/التعليقات/الإحصائيات
  useEffect(() => {
    if (!current || !me) return;
    const isMine = isMyIdentityId(current.user_id);
    if (!isMine && !viewedRef.current.has(current.id)) {
      viewedRef.current.add(current.id);
      void recordStoryView(current.id);
    }
    let live = true;
    if (isMine) {
      void getStoryStats(current.id).then((s) => {
        if (live) setStats(s);
      });
    } else {
      void getStoryLikeState(current.id).then((s) => {
        if (live && s) {
          setLiked(s.liked);
          setLikesCount(s.likes);
        }
      });
    }
    void getStoryComments(current.id).then((list) => {
      if (live) setComments(list);
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCommentText('');
    return () => {
      live = false;
    };
  }, [current, me, isMyIdentityId]);

  // شريط التقدم بيمتلئ 0→100% خلال مدة القصة، والانتقال للقصة اللي بعدها
  // بيحصل لما الأنيميشن يخلص — فالإيقاف المؤقت (تعليق/ورقة/ضغطة مطولة)
  // بيوقف الشريط والمؤقت مع بعض، والإفلات بيكمل من نفس النقطة
  const paused = commentFocused || sheet !== 'none' || holding;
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
      // البند 88: الدوسة الوسطى السريعة مبقتش بتكتم الفيديو —
      // الكتم بس من زر الصوت في الهيدر (مع إشعار)، عشان الدوسة
      // اللي قصدها إيقاف مؤقت مكانتش بتكتم بصمت.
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
  // قصة جديدة = مدة الفيديو والكتم بيتصفّروا أثناء العرض (مش في effect)
  // عشان القصة الجديدة متورثش مدة/كتم القصة اللي قبلها.
  const [prevStoryIdx, setPrevStoryIdx] = useState(idx);
  if (idx !== prevStoryIdx) {
    setPrevStoryIdx(idx);
    setVideoMs(null);
    setVideoMuted(false);
  }
  useEffect(() => {
    // قصة جديدة = شريط من الصفر
    barValueRef.current = 0;
    barAnim.setValue(0);
  }, [idx, barAnim]);
  useEffect(() => {
    if (!stories.length || !current) return;
    if (paused) {
      barAnim.stopAnimation((v) => {
        barValueRef.current = v;
      });
      return;
    }
    // البند 100: الفيديو بيستنى مدته الحقيقية — الشريط واقف عند 0
    // لحد ما onDuration ييجي، بدل ما يزحف بوتيرة 60 ثانية وهمية
    // ويقفز. والصورة اللي ليها تعليق بتاخد 10 ثواني بدل 5 عشان
    // التسمية تتقري.
    const isVideo = (current.type as string) === 'video';
    if (isVideo && videoMs == null) return;
    const captionLen =
      (current as Story & { caption?: string | null }).caption?.length ?? 0;
    const totalMs = isVideo
      ? (videoMs ?? STORY_MS)
      : captionLen > 0
        ? STORY_MS * 2
        : STORY_MS;
    const remaining = Math.max(200, (1 - barValueRef.current) * totalMs);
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
  }, [idx, paused, stories.length, current, barAnim, videoMs]);

  if (!current) {
    return (
      <Screen>
        {/* ع4: مؤشر تحميل بدل «…» العارية */}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primaryBright} size="large" />
        </View>
      </Screen>
    );
  }

  const mine = isMyIdentityId(current.user_id);

  /** تعليق القصة — عمود stories.caption (مش في نوع Story لسه) */
  const caption = (current as Story & { caption?: string | null }).caption ?? null;

  /** هل الصورة مقصوصة على مقاس الشاشة بالظبط؟ الجديدة كده فبتملا
   *  الشاشة من الحافة للحافة من غير أي جزء يعدي برّه؛ والقديمة
   *  (نسبة مختلفة) بتتعرض كاملة جوه الشاشة (contain) من غير قص. */
  const screenAspect = winW / winH;
  const imgAspect =
    imgSize && imgSize.id === current.id ? imgSize.width / imgSize.height : null;
  const exactFit = imgAspect !== null && Math.abs(imgAspect - screenAspect) <= 0.01;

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

  /** قلب / إلغاء قلب — تحديث متفائل وتراجع لو فشل */
  const onToggleLike = async () => {
    if (!current) return;
    const prevLiked = liked;
    const prevCount = likesCount;
    setLiked(!prevLiked);
    setLikesCount(prevCount + (prevLiked ? -1 : 1));
    const res = await toggleStoryLike(current.id);
    if (!res) {
      setLiked(prevLiked);
      setLikesCount(prevCount);
    } else {
      setLiked(res.liked);
      setLikesCount(res.likes);
    }
  };

  const onSendComment = async () => {
    if (!current || !commentText.trim()) return;
    const body = commentText.trim();
    setCommentText('');
    if (await addStoryComment(current.id, body)) {
      setComments(await getStoryComments(current.id));
      if (mine) {
        const s = await getStoryStats(current.id);
        if (s) setStats(s);
      }
    }
  };

  /** رد خاص على القصة: نفس النص بيتبعت رسالة خاصة لصاحب القصة
   *  (زي رد الستوري في إنستجرام) — التعليق العام بيفضل زي ما هو.
   *  البند 85: الرد الخاص لازم يتسمّى بلا لبس (قفل + «رد خاص»)
   *  ويعدّي على خطوة تأكيد، عشان مفيش حد يبعت خاص وهو قاصد عام. */
  const onReplyDM = async () => {
    if (!current || !me || !commentText.trim()) return;
    const body = commentText.trim();
    appAlert(t('stories.privateReply'), t('stories.privateReplyConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.send'),
        onPress: async () => {
          const convId = await getOrCreateConversation(current.user_id);
          if (!convId) {
            appAlert(t('common.error'), t('common.error'));
            return;
          }
          const sent = await sendTextMessage(convId, activeIdentityId, `📩 رد على قصتك: ${body}`, null, current.id);
          if (sent) {
            setCommentText('');
            appAlert('✓', t('stories.privateReplySent'));
          } else {
            appAlert(t('common.error'), t('common.error'));
          }
        },
      },
    ]);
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
        <Avatar uri={avatar} name={name} size={34} />
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.time}>
          {formatTimeAr(current.created_at)}
        </Text>
        <View style={{ flex: 1 }} />
        {(current.type as string) === 'video' ? (
          <GlassIconButton
            name={videoMuted ? 'volume-mute' : 'volume-high'}
            size={18}
            inverse
            onPress={toggleMute}
          />
        ) : null}
        {mine ? (
          <GlassIconButton name="trash-outline" size={18} inverse danger onPress={onDelete} />
        ) : null}
        <GlassIconButton name="close" size={20} inverse onPress={() => router.back()} />
      </View>
      </View>

      {(current.type as string) === 'video' ? (
        mediaUrl ? (
          <StoryVideo
            url={mediaUrl}
            active
            muted={videoMuted}
            onDuration={(ms) => setVideoMs(ms)}
          />
        ) : (
          <Text style={styles.loading}>…</Text>
        )
      ) : current.type === 'image' ? (
        mediaUrl ? (
          <Image source={{ uri: mediaUrl }} style={styles.image} resizeMode={exactFit ? 'cover' : 'contain'} />
        ) : (
          <Text style={styles.loading}>…</Text>
        )
      ) : (
        <View style={[styles.textBox, { backgroundColor: colors.primaryCalm }]}>
          <Text style={styles.storyText}>{current.body}</Text>
        </View>
      )}

      {/* البند 100: مؤشر تحميل لحد ما مدة الفيديو تتعرف — الشريط
          واقف عند 0 لحد ساعتها */}
      {(current.type as string) === 'video' && mediaUrl && videoMs == null ? (
        <View style={styles.videoLoading} pointerEvents="none">
          <ActivityIndicator color={colors.white} />
        </View>
      ) : null}

      {/* البند 88: إشعار عابر للكتم/إلغاء الكتم */}
      {muteNote ? (
        <View style={styles.muteNote} pointerEvents="none">
          <Text style={styles.muteNoteText}>
            {muteNote === 'muted' ? t('stories.muted') : t('stories.unmuted')}
          </Text>
        </View>
      ) : null}

      {/* تعليق قصة الصورة — فوق الصورة وتحت شريط التفاعل، واللمس بيعدّي
          من تحته (pointerEvents none) عشان التنقل بالضغطة يفضل شغال */}
      {current.type === 'image' && caption ? (
        <View style={styles.captionWrap} pointerEvents="none">
          <Text style={styles.captionText}>{caption}</Text>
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
      <KeyboardAvoidingView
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
                <Ionicons name="heart" size={22} color={colors.danger} />
                <TouchableOpacity onPress={openLikers} hitSlop={6}>
                  <Text style={styles.barBtnText}>{stats?.likes ?? 0}</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <View style={styles.barBtn}>
                <TouchableOpacity onPress={() => void onToggleLike()} hitSlop={6}>
                  <Ionicons
                    name={liked ? 'heart' : 'heart-outline'}
                    size={24}
                    color={liked ? colors.danger : colors.white}
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={openLikers} hitSlop={6}>
                  <Text style={styles.barBtnText}>{likesCount}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity style={styles.barBtn} onPress={() => setSheet('comments')}>
                <Ionicons name="chatbubble-outline" size={22} color={colors.white} />
                <Text style={styles.barBtnText}>{comments.length}</Text>
              </TouchableOpacity>
              <View style={styles.commentBox}>
                <TextInput
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder={t('stories.addComment')}
                  placeholderTextColor="rgba(255,255,255,0.6)"
                  style={styles.commentInput}
                  onFocus={() => setCommentFocused(true)}
                  onBlur={() => setCommentFocused(false)}
                  maxLength={500}
                />
                {/* البند 100: زر الإرسال باهت ومعطّل والإدخال فاضي */}
                <TouchableOpacity
                  onPress={() => void onSendComment()}
                  hitSlop={6}
                  disabled={!commentText.trim()}
                  style={{ opacity: commentText.trim() ? 1 : 0.4 }}>
                  <Ionicons name="send" size={20} color={colors.white} />
                </TouchableOpacity>
              </View>
              {/* البند 85: الرد الخاص زر مكتوب بقفل — مش أيقونة شبه
                  زر التعليق — وبيعدّي على تأكيد قبل الإرسال */}
              <TouchableOpacity
                style={[
                  styles.privateReplyBtn,
                  !commentText.trim() && { opacity: 0.4 },
                ]}
                onPress={() => void onReplyDM()}
                disabled={!commentText.trim()}
                hitSlop={6}>
                <Ionicons
                  name="lock-closed-outline"
                  size={15}
                  color={colors.white}
                />
                <Text style={styles.privateReplyText}>
                  {t('stories.privateReply')}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </KeyboardAvoidingView>

      {/* ورقة المشاهدات / التعليقات */}
      <Modal
        transparent
        visible={sheet !== 'none'}
        animationType="fade"
        onRequestClose={() => setSheet('none')}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet('none')}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>
              {sheet === 'views' ? t('stories.viewers') : t('stories.comments')}
            </Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {sheet === 'views' ? (
                stats?.viewers.length ? (
                  stats.viewers.map((v) => (
                    <View key={v.user_id} style={styles.personRow}>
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
                        <Text style={styles.personTime}>{formatTimeAr(v.viewed_at)}</Text>
                      </View>
                    </View>
                  ))
                ) : (
                  <Text style={styles.emptyText}>{t('stories.noViews')}</Text>
                )
              ) : comments.length ? (
                comments.map((c) => (
                  <View key={c.id} style={styles.personRow}>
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
                      <Text style={styles.personTime}>{formatTimeAr(c.created_at)}</Text>
                    </View>
                  </View>
                ))
              ) : (
                <Text style={styles.emptyText}>{t('stories.noComments')}</Text>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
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
  image: { flex: 1, width: '100%' },
  loading: { flex: 1, color: colors.white, textAlign: 'center', textAlignVertical: 'center' },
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
  barBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 4 },
  /** البند 85: زر الرد الخاص — حبّة مكتوبة بقفل، مش أيقونة عارية */
  privateReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  privateReplyText: { color: colors.white, fontSize: fonts.sizes.sm, fontWeight: fonts.weights.bold },
  /** البند 100: مؤشر تحميل الفيديو في نص الشاشة لحد ما مدته تتعرف */
  videoLoading: {
    position: 'absolute',
    top: '45%',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  /** البند 88: إشعار عابر للكتم فوق شريط التفاعل */
  muteNote: {
    position: 'absolute',
    bottom: 110,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  muteNoteText: { color: colors.white, fontSize: fonts.sizes.sm },
  barBtnText: {
    color: colors.white,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  /** ع6: صندوق التعليق بلا حد — التعبئة الشفافة بس (عشان يتقري
   *  فوق الصورة)، من غير borderWidth/borderColor */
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
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,0,8,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopStartRadius: 22,
    borderTopEndRadius: 22,
    borderWidth: 1,
    borderColor: colors.stroke,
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
