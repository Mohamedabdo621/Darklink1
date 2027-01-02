import React, { useCallback, useEffect, useRef, useState, useMemo, type ComponentRef } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Easing, FlatList, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import { appAlert, appPrompt } from '../../lib/dialog';
import {
  AudioModule,
  createAudioPlayer,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as ScreenCapture from 'expo-screen-capture';
import { File, Paths } from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurTargetView, BlurView } from 'expo-blur';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import VoiceBubble, { VoiceWaveform } from '../../components/VoiceBubble';
import { EnrichedMessageText } from '../../components/EnrichedMessageText';
import { decodeWaveform } from '../../lib/voice/waveformDecode';
import { SharedPostCard } from '../../components/SharedPostCard';
import {
  registerExternalVoiceStopper,
  registerVoiceChain,
  registerVoiceSource,
  stopSharedVoice,
} from '../../lib/voice/voicePlayback';
import { markVoiceListened } from '../../lib/voice/voiceListened';
import { SmoothSheet } from '../../components/SmoothSheet';
import { OnceIcon } from '../../components/OnceIcon';
import { VideoPlaceholder } from '../../components/VideoPlaceholder';
import { Avatar } from '../../components/Avatar';
import { formatTimeAr, lastSeenLabelText } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import type { Message, PublicProfile, ReplyPreview, Story } from '../../lib/types';
import { shownNameOf } from '../../lib/types';
import {
  VIEW_ONCE_CACHE_PREFIX,
  pruneCacheFiles,
} from '../../lib/media/cacheFiles';
import {
  enqueueOutbox,
  flushOutbox,
  loadOutboxFor,
  onOutboxFailed,
  onOutboxSent,
  onOutboxProgress,
  outboxProgressOf,
  retryOutboxItem,
  type OutboxItem,
} from '../../lib/chat/outbox';
import { clearDraft, loadDraft, saveDraft } from '../../lib/chat/drafts';
import {
  messageStatus,
  reactedByMe,
  reactionSummaryText,
} from '../../lib/chat/messageStatus';
import { peekChatCache,
  readChatCache, writeChatCache } from '../../lib/chat/chatMessageCache';
import { loadDataSaver } from '../../lib/media/dataSaver';
import { onSignalDecrypted, peerHasSignal } from '../../lib/signal/signal';
import { useComposerBottomMargin } from '../../lib/composer/composerKeyboardMargin';
import { focusComposerInput } from '../../lib/composer/focusComposer';
import {
  chatSendErrorMessage,
  editMessage,
  EDIT_WINDOW_MS,
  fetchHiddenMessageIds,
  fetchMessages,
  fetchMessagesAround,
  fetchMessagesBefore,
  fetchReactions,
  fetchReplyPreview,
  fetchStoryPreviews,
  getLastChatSendError,
  hideMessageForMe,
  markConversationRead,
  markMessagesDelivered,
  deleteViewOnceStorage,
  markViewOnceViewed,
  markVoicePlayed,
  mediaSignedUrl,
  rateLimitMessage,
  REACTION_EMOJIS,
  sendChatMediaFile,
  deleteMessageForEveryone,
  setMyReaction,
  toggleConversationFlag,
  resolveEncryptedMediaUri,
  searchMessagesInConversation,
} from '../../services/chat';
import { dismissNotificationsForConversation } from '../../services/push';
import {
  registerMountedChat,
  setActiveConversation,
} from '../../lib/chat/activeChat';
import { clearConversationMessageNotifications } from '../../services/notifications';
import { releaseChatOpenLock } from '../../lib/guards/navGuard';
import { avatarSignedUrl } from '../../services/profile';
import { storySignedUrl } from '../../services/stories';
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
/** عتبات السحب المرنة للتسجيل الصوتي (واتساب: أي سحب واضح + إفلات = إلغاء/قفل،
 *  مش لازم توصل لمكان معين) — قيمة موجبة (مقدار السحب) والاتجاه بيتحدد
 *  من isRTL تحت: في العربي المايك على الشمال فالإلغاء سحب لليمين */
const REC_CANCEL_DX = 60;
const REC_LOCK_DY = -60;
/** ضغطة أقصر من كده بتفتح واجهة التسجيل بالنقرة (مش إرسال ولا إلغاء — زي واتساب) */
const REC_TAP_MS = 200;
/** سفر دائرة الفويس: مقاومة خفيفة (الميك يتبع الإصبع عن قرب زي واتساب)
 *  وحدود صارمة جوه الشاشة */
const REC_TRAVEL_RATIO = 0.7;
const REC_TRAVEL_MAX = 110;
/** المحور بيثبت بعد سحب واضح، وبيتفك بالرجوع قرب البداية (أقل من حد
 *  التثبيت — هيستيريسيس) فيقدر يغير الاتجاه في نفس الضغطة. قبل التثبيت
 *  الميك بيتحرك على المحور الغالب من أول بكسل، فمفيش قفزة. */
const REC_AXIS_LOCK_PX = 10;
const REC_AXIS_RELEASE_PX = 8;
/** مصفوفة تفاعلات فارغة ثابتة — عشان الـ prop ما يتغيرش مع كل ريندر */
const EMPTY_REACTIONS: { emoji: string; count: number; mine: boolean }[] = [];
/** مطابقة بحث الشات: رسالة نصية/تعليق منشور غير محذوفة فيها النص */
function messageMatchesQuery(m: Message, qLower: string): boolean {
  return (
    (m.type === 'text' || m.type === 'post') &&
    !m.is_deleted &&
    (m.body ?? '').toLowerCase().includes(qLower)
  );
}
type ReactionSummary = { emoji: string; count: number; mine: boolean };
/**
 * ملخص التفاعلات بعد تثبيت تفاعلي أنا على قيمة مطلقة (null = إزالة):
 * مساهمتي القديمة بتتشال من أي مكان ظهرت فيه (واحد لكل شخص حتى لو
 * الحالة فيها بقايا)، والجديد بيتحط مكانه — بترتيب REACTION_EMOJIS
 * الثابت نفسه اللي fetchReactions بترجع بيه، فالكبسولة ما تقلبش.
 */
function withMyReaction(
  current: ReactionSummary[],
  target: string | null,
): ReactionSummary[] {
  const next: ReactionSummary[] = [];
  for (const r of current) {
    const count = r.count - (r.mine ? 1 : 0);
    if (count > 0) next.push({ emoji: r.emoji, count, mine: false });
  }
  if (target !== null) {
    const ex = next.find((r) => r.emoji === target);
    if (ex) {
      ex.count += 1;
      ex.mine = true;
    } else {
      next.push({ emoji: target, count: 1, mine: true });
    }
  }
  return next.sort(
    (a, b) =>
      REACTION_EMOJIS.indexOf(a.emoji as (typeof REACTION_EMOJIS)[number]) -
      REACTION_EMOJIS.indexOf(b.emoji as (typeof REACTION_EMOJIS)[number]),
  );
}

/** كلامنا (نص رسائلنا) أبيض واضح صريح — بلا شفافية ولا لون ثيم */
const MINE_TEXT = '#ffffff';
/** قياس الفقاعة الحقيقي على الشاشة لحظة الضغطة المطولة — منه بتترسم
 *  النسخة البارزة في مكانها (زي واتساب) */
type BubbleRect = { x: number; y: number; width: number; height: number };
/** سياق عرض الفقاعة — عشان النسخة البارزة تبقى مطابقة للأصلية */
type BubbleExtras = {
  mine: boolean;
  story?: Story | null;
  replyName?: string;
  replySnippet?: string;
  replyIcon?: 'mic-outline' | 'image-outline' | 'videocam-outline' | 'albums-outline' | null;
};

/** معاينة رابط بلا أي جلب تلقائي: جلب عنوان الرابط من الجهاز كان
 *  بيكشف IP/وقت الفتح للمرسل وينزّل صفحات بلا سقف. بنعرض النطاق
 *  والرابط بس، والفتح بيحصل بضغطة المستخدم الصريحة. */
const URL_RE = /(https?:\/\/[^\s]+)/i;
function extractUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = URL_RE.exec(text);
  return m ? m[1].replace(/[),.;!?]+$/, '') : null;
}
function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function LinkPreview({
  url,
  mine,
  onLongPress,
}: {
  url: string;
  mine: boolean;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onLongPress={onLongPress}
      onPress={() => Linking.openURL(url).catch(() => {})}
      style={{
        marginTop: 6,
        borderRadius: 12,
        backgroundColor: mine ? 'rgba(255,255,255,0.16)' : colors.surfaceLight,
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 2,
      }}>
      <Text
        style={{
          color: mine ? MINE_TEXT : colors.primaryBright,
          fontSize: fonts.sizes.sm,
          fontWeight: '700',
        }}
        numberOfLines={1}>
        {domainOf(url)}
      </Text>
      <Text
        style={{
          color: mine ? MINE_TEXT : colors.text,
          fontSize: fonts.sizes.sm,
        }}
        numberOfLines={2}>
        {url}
      </Text>
    </TouchableOpacity>
  );
}

/** رسالة إيموجي بس (1–3 إيموجي، من غير كلام) — بتتعرض من غير فقاعة زي واتساب */
function isEmojiOnly(text: string): boolean {
  const stripped = text.trim().replace(/[\uFE0F\u200D]/g, '');
  if (!stripped) return false;
  const chars = Array.from(stripped);
  if (chars.length < 1 || chars.length > 3) return false;
  return chars.every(
    (ch) => /\p{Extended_Pictographic}/u.test(ch) || /[\u{1F3FB}-\u{1F3FF}]/u.test(ch),
  );
}

/** فيديو مرة واحدة قديم: عنصر نائب هادئ، بلا مشغّل. */
function ViewOnceVideo() {
  return <VideoPlaceholder style={{ flex: 1, width: '100%' }} />;
}

const MAX_LOADED_MESSAGES = 800;
/** سقف ذاكرة القائمة في الجلسات الطويلة: أحدث ٤٠٠ + أقدم ٤٠٠
 *  محمّلة (هدف نطّ/بحث قديم ما يختفيش) والوسط بيخرج. */
function pruneLoadedMessages(list: Message[]): Message[] {
  if (list.length <= MAX_LOADED_MESSAGES) return list;
  const head = list.slice(0, MAX_LOADED_MESSAGES / 2);
  const tail = list.slice(-MAX_LOADED_MESSAGES / 2);
  const seen = new Set(head.map((m) => m.id));
  return [...head, ...tail.filter((m) => !seen.has(m.id))];
}

/**
 * شاشة الشات — بتتفتح كمسار /chat/[id] عادي، أو مضمّنة جوه قايمة
 * المحادثات على الويب الديسكتوب (master-detail): في الحالة التانية
 * الـ conversationId بييجي prop، وزرار الرجوع بيقفّل الجزء المضمّن
 * بدل ما يرجّع في الـ Stack. خلفية الشات سادة من الثيم (لا موجة).
 */
export default function ChatScreen({
  conversationId: conversationIdProp,
  onClose,
  onConversationResolved,
}: {
  conversationId?: string;
  onClose?: () => void;
  /** ديسكتوب (مضمّن): الشات اتحلّ لشات تاني — الأب يبدّل المحدد */
  onConversationResolved?: (id: string) => void;
} = {}) {
  const { colors, resolved } = useTheme();
  const insets = useSafeAreaInsets();
  // ارتفاع الشاشة على الويب: الشات ليه سكرول داخلي ثابت فبيحتاج
  // ارتفاع صريح = ارتفاع النافذة — من غيره (بعد ما الصفحة بقت
  // بتسكرول) الرسايل كانت هتكبّر مع المحتوى والكمبوزر هيقع في آخر
  // الصفحة.
  const { height: winH, width: winW } = useWindowDimensions();
  // الهامش السفلي للكمبوزر بيتبع الكيبورد: 6 ثابتة والكيبورد مفتوح
  // (لازق فيه زي واتساب على كل الأجهزة)، وinsets.bottom + 8
  // والكيبورد مقفول (فوق شريط التنقل بتاع الجهاز).
  const composerMarginStyle = useComposerBottomMargin(insets.bottom + 8);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { id: paramId, peerId, peerName, peerAvatar } =
    useLocalSearchParams<{ id: string; peerId?: string; peerName?: string; peerAvatar?: string }>();
  const conversationId = conversationIdProp ?? paramId;
  const { profile: me, activeIdentityId, isMyIdentityId, identityIds } = useAuth();
  // أول إطار بالرسايل المحفوظة من الذاكرة متزامنًا — صفر انتظار،
  // والشبكة بتحدّث في الخلفية من غير ما تفرّغ أو تعطّل المعروض
  const [messages, setMessages] = useState<Message[]>(() =>
    me?.id && conversationId
      ? (peekChatCache(me.id, conversationId)?.messages ?? [])
      : [],
  );
  const messagesRef = useRef<Message[]>([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  // نص مشفر اتفك على الجهاز: املأ body في مكانه فورًا بصمت —
  // الرسالة كانت ظاهرة بحالة انتظار هادية لحد ما الظرف وصل.
  useEffect(() => {
    if (!conversationId) return;
    return onSignalDecrypted((msg) => {
      if (msg.conversationId !== conversationId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.client_id === msg.clientId
            ? {
                ...m,
                body: msg.body || m.body,
                voice_duration: msg.durationSec ?? m.voice_duration,
                waveform: msg.waveform ?? m.waveform,
              }
            : m,
        ),
      );
    });
  }, [conversationId]);
  /** زر النزول لآخر المحادثة: بيظهر بس لما المستخدم طالع فوق */
  const [showLatest, setShowLatest] = useState(false);
  const olderLoadingRef = useRef(false);
  const olderEndedRef = useRef(false);
  /** فشل تحميل الرسائل: الشات ما يبانش فاضي كأنه اختفى — بانر إعادة */
  const [messagesLoadFailed, setMessagesLoadFailed] = useState(false);
  /** محادثة أكّد الخادم قائمتها في الجلسة دي — تلميح «ابدأ
   *  المحادثة» بيظهر لو القائمة فاضية بعد التأكيد ده بس، مش
   *  أثناء التحميل ولا مع فشل شبكة (فراغ كاذب) */
  const [serverConfirmedConv, setServerConfirmedConv] = useState<string | null>(null);
  /** فاصل «رسائل غير مقروءة» زي واتساب: أول رسالة ما اتقرتش عند
   *  الدخول + عددها — بيتحدد مرة واحدة قبل تعليم القراءة ويفضل
   *  طول الجلسة، والدخول الجاي بعد القراءة من غير فاصل. */
  const [unreadMark, setUnreadMark] = useState<{ firstId: string; count: number } | null>(null);
  const unreadMarkConvRef = useRef<string | null>(null);
  const unreadScrolledRef = useRef<string | null>(null);
  const loadInFlightRef = useRef<Promise<void> | null>(null);
  const loadRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRef = useRef<((attempt?: number) => Promise<void>) | null>(null);
  // بذرة من قائمة الشاتات: الاسم والصورة من أول إطار، من غير
  // حرف أولي (E) وبعدين الصورة توصل
  const [other, setOther] = useState<PublicProfile | null>(() =>
    peerId && peerName
      ? ({
          id: peerId,
          shown_name: peerName,
          username: null,
          avatar_url: null,
          bio: null,
          identity_mode: 'public',
        } as PublicProfile)
      : null,
  );
  const [otherAvatar, setOtherAvatar] = useState<string | null>(peerAvatar || null);
  /** شريط الإرفاق (صورة/كاميرا) — بيتفتح بضغطة مطوّلة على الكاميرا أو من قائمة ⋯ */
  const [attachOpen, setAttachOpen] = useState(false);
  // ---- مرة واحدة: معاينة صورة قبل الإرسال + اختيار ١ للصورة/الفويس
  const [pendingPhoto, setPendingPhoto] = useState<{ uri: string } | null>(null);
  const [photoViewOnce, setPhotoViewOnce] = useState(false);
  const [recViewOnce, setRecViewOnce] = useState(false);
  /** عارض صورة مرة واحدة بملء الشاشة (ملف محلي مؤقت بيتمسح عند الإغلاق) */
  const [viewOnceViewer, setViewOnceViewer] = useState<{
    message: Message;
    uri: string;
    storage: {
      bucket: 'chat-media' | 'voice-notes' | null;
      mediaPath: string | null;
      thumbnailPath: string | null;
    };
  } | null>(null);
  /** جلسة تشغيل فويس مرة واحدة الجارية (بعد الفتح الخادمي) */
  const [voiceOnceSession, setVoiceOnceSession] = useState<{
    messageId: string;
    uri: string;
    storage: {
      bucket: 'chat-media' | 'voice-notes' | null;
      mediaPath: string | null;
      thumbnailPath: string | null;
    };
  } | null>(null);
  const [viewOnceBusyId, setViewOnceBusyId] = useState<string | null>(null);
  /** رسايل اتفتحت خادميًا وتجهيز عرضها فشل — لسه قابلة للمحاولة تاني */
  const [viewOnceRetryIds, setViewOnceRetryIds] = useState<string[]>([]);
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  /** ساعة الشاشة لحساب انتهاء مرة واحدة (بتتحدث كل دقيقة) */
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    let live = true;
    avatarSignedUrl(me?.avatar_url ?? null).then((u) => {
      if (live) setMyAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [me?.avatar_url]);
  // حجب لقطة الشاشة/التسجيل أثناء عرض أو تشغيل مرة واحدة
  const viewOnceActive = !!viewOnceViewer || !!voiceOnceSession;
  useEffect(() => {
    if (!viewOnceActive) return;
    void ScreenCapture.preventScreenCaptureAsync('darklink-view-once-chat').catch(
      () => {},
    );
    return () => {
      void ScreenCapture.allowScreenCaptureAsync('darklink-view-once-chat').catch(
        () => {},
      );
    };
  }, [viewOnceActive]);
  const [otherId, setOtherId] = useState<string | null>(peerId || null);
  // الطرف عنده هوية سيجنال؟ null = لسه بنفحص/فشل الفحص (ما نعرضش
  // تحذير كاذب)، false = لازم يحدّث والإرسال واقف بوضوح.
  const [peerSignal, setPeerSignal] = useState<{
    id: string;
    ready: boolean | null;
  } | null>(null);
  // النتيجة مربوطة بصاحبها: تبديل الطرف ما يعرضش نتيجة الطرف
  // اللي قبله لحد ما فحص الجديد يخلص
  const peerSignalReady =
    otherId && peerSignal?.id === otherId ? peerSignal.ready : null;
  useEffect(() => {
    if (!otherId) return;
    let live = true;
    peerHasSignal(otherId)
      .then((ready) => {
        if (live) setPeerSignal({ id: otherId, ready });
      })
      .catch(() => {
        if (live) setPeerSignal({ id: otherId, ready: null });
      });
    return () => {
      live = false;
    };
  }, [otherId]);
  /** الستوريهات الأصلية لردود الستوري — null للّي اتمسحت، وغياب
   *  المفتاح يعني لسه متجابتش (عشان المعاينة متظهرش "انتهت" بالغلط). */
  const [storyMap, setStoryMap] = useState<Record<string, Story | null>>({});
  const [text, setText] = useState('');
  const [blockedByMe, setBlockedByMe] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const inputRef = useRef<any>(null);
  const swipeRefs = useRef(new Map<string, { close: () => void }>());
  const [reactions, setReactions] = useState<Record<string, ReactionSummary[]>>({});
  /**
   * حماية التفاعلات من رجوع القديم فوق الجديد (لايك ثم ضحك كان
   * بيرجع لايك لوحده): كل حدث realtime كان بيجلب ملخص الرسالة
   * ويكتبه فوق الحالة من غير أي ترتيب، فجلبة بدأت قبل التبديل
   * وخلصت بعده كانت بترجّع التفاعل القديم نهائيًا ومفيش حدث
   * بعدها يصلّحه. الحل من الجذر بأربع قطع:
   * ١) نية محلية لكل رسالة (أحدث قيمة اخترتها + رقم تسلسل بيزيد
   *    مع كل ضغطة وكل كتابة تخلص) — أي جلبة بدأت قبل آخر تغيير
   *    نية نتيجتها لقطة قديمة وبتترمي.
   * ٢) رقم تسلسل لكل جلبة رسالة — الأحدث بدءًا بس هي اللي تطبّق،
   *    فجلبتين متداخلتين ما يخلصوش بترتيب معكوس فوق بعض.
   * ٣) كتابات نفس الرسالة متسلسلة بترتيب الضغطات وبقيم مطلقة —
   *    الخادم نفسه ما يستقبلش القديم بعد الجديد.
   * ٤) صدى تفاعلي أنا من realtime بيتم تجاهله (المتفائل معروض
   *    أصلًا) — ومزامنة الحقيقة بتحصل مرة واحدة بعد آخر كتابة.
   */
  const reactionsRef = useRef<Record<string, ReactionSummary[]>>({});
  // خرائط جانبية ما تكبرش بلا حد في جلسة طويلة
  useEffect(() => {
    setReactions((prev) => {
      const keys = Object.keys(prev);
      if (keys.length <= MAX_LOADED_MESSAGES) return prev;
      const keep = new Set(messages.map((m) => m.id));
      const next = Object.fromEntries(
        Object.entries(prev).filter(([id]) => keep.has(id)),
      );
      reactionsRef.current = next;
      return next;
    });
    setStoryMap((prev) => {
      const keys = Object.keys(prev);
      if (keys.length <= 200) return prev;
      return Object.fromEntries(Object.entries(prev).slice(-200));
    });
  }, [messages]);
  /** المحادثة اللي بياناتها معروضة دلوقتي — كاش الشات (cache-first):
   *  كل دخول يعرض الرسائل المحفوظة فورًا بلا فراغ/تحميل، والجديد
   *  بييجي بالخلفية من load/realtime ويندمج فوقها. المفتاح فيه
   *  معرّف حسابي فحساب مختلف ما يشوفش رسائل غيره. */
  const cacheConvRef = useRef<string | null>(null);
  // المحادثة اللي الخادم أكّد قائمتها في الجلسة دي: الفراغ بعدها
  // فراغ مؤكد (الكل اتحذف/اتخفى) فيتكتب فوق الكاش، وقبلها
  // الفراغ ممكن يكون فشل شبكة فما يمسحش المحفوظ أبدًا.
  const serverConfirmedConvRef = useRef<string | null>(null);
  // تبديل الحساب والشاشة مركّبة: ما نعرضش رسائل/حالة الحساب السابق
  const chatAccountRef = useRef<string | null>(null);
  useEffect(() => {
    const id = me?.id ?? null;
    if (chatAccountRef.current === null) { chatAccountRef.current = id; return; }
    if (chatAccountRef.current === id) return;
    chatAccountRef.current = id;
    serverConfirmedConvRef.current = null;
    cacheConvRef.current = null;
    hiddenIdsRef.current = new Set();
    reactionsRef.current = {};
    setMessages([]); setOther(null); setOtherId(null); setReactions({});
  }, [me?.id]);
  const messagesCountRef = useRef(0);
  const conversationIdRef = useRef(conversationId);
  useEffect(() => {
    messagesCountRef.current = messages.length;
    conversationIdRef.current = conversationId;
  }, [messages.length, conversationId]);
  useEffect(() => {
    if (unreadMarkConvRef.current !== conversationId) {
      unreadMarkConvRef.current = null;
      unreadScrolledRef.current = null;
      setUnreadMark(null);
    }
    if (!conversationId || !me?.id) return;
    if (cacheConvRef.current === conversationId) return;
    let live = true;
    void readChatCache(me.id, conversationId).then((cached) => {
      if (!live || conversationIdRef.current !== conversationId) return;
      if (cacheConvRef.current === conversationId) return;
      cacheConvRef.current = conversationId;
      if (cached?.hiddenIds?.length) {
        hiddenIdsRef.current = new Set([
          ...hiddenIdsRef.current,
          ...cached.hiddenIds,
        ]);
      }
      if (cached?.messages.length) {
        // المعروض من الذاكرة أحدث من القرص (تجهيز إشعار لسه بيكتب)
        // — ما نرجعش بالرسايل لورا أبدًا
        const shownLatest = messagesRef.current[0]?.created_at ?? '';
        if (cached.messages[0].created_at >= shownLatest) {
          setMessages(cached.messages);
        }
        if (cached.other) setOther(cached.other);
        if (cached.otherId) setOtherId(cached.otherId);
        if (cached.reactions) {
          reactionsRef.current = cached.reactions;
          setReactions(cached.reactions);
        }
        setMessagesLoadFailed(false);
      } else if (!messagesRef.current.length) {
        // تبديل لشات مالوش كاش: ما نعرضش رسائل الشات اللي قبله —
        // بس لو فيه رسايل معروضة فعلًا ما نفرّغهاش أبدًا (وميض)
        setMessages([]);
        if (!peerName) setOther(null);
        if (!peerId) setOtherId(null);
        reactionsRef.current = {};
        setReactions({});
      }
    });
    return () => {
      live = false;
    };
  }, [conversationId, me?.id, peerId, peerName]);
  // حفظ المعروض على الجهاز (مؤجل ثانية عشان دفعات realtime ما
  // تكتبش كل لحظة) — الدخول الجاي يلاقيه جاهز فورًا
  useEffect(() => {
    if (!conversationId || !me?.id) return;
    if (cacheConvRef.current !== conversationId) return;
    const timer = setTimeout(() => {
      void writeChatCache(
        me.id,
        conversationId,
        {
          messages,
          other,
          otherId,
          reactions,
          hiddenIds: [...hiddenIdsRef.current],
        },
        {
          confirmedEmpty:
            messages.length === 0 &&
            serverConfirmedConvRef.current === conversationId,
        },
      );
    }, 1000);
    return () => clearTimeout(timer);
  }, [conversationId, me?.id, messages, other, otherId, reactions]);
  const reactionIntentRef = useRef(
    new Map<string, { emoji: string | null; seq: number }>(),
  );
  const reactionFetchSeqRef = useRef(new Map<string, number>());
  const reactionWriteChainRef = useRef(new Map<string, Promise<void>>());
  const reactionWritePendingRef = useRef(new Map<string, number>());
  /** تطبيق ملخص رسالة واحدة — المرجع هو المصدر المتزامن والحالة
   *  مراية ليه، فالضغطات المتتالية تقرا أحدث قيمة مش نسخة ريندر */
  const applyReactionSummary = useCallback(
    (messageId: string, summary: ReactionSummary[]) => {
      const next = { ...reactionsRef.current, [messageId]: summary };
      reactionsRef.current = next;
      setReactions(next);
    },
    [],
  );
  /**
   * جلب ملخص رسالة وتطبيقه بحارس التسلسل. بترجع true لو اتطبّق.
   * النتيجة بتترمي لو: بدأت جلبة أحدث لنفس الرسالة، أو النية
   * المحلية اتغيرت أثناء الجلب (ضغطة/كتابة خلصت — اللقطة أقدم من
   * آخر اختيار)، أو الجلب نفسه فشل (المعروض يفضل زي ما هو).
   * اللي رمى النتيجة مش بيضيّع مزامنة: الجلبة الأحدث أو تأكيد
   * آخر كتابة بيجيب الحقيقة كاملة بعدها.
   */
  const refreshReactions = useCallback(
    async (messageId: string): Promise<boolean> => {
      const fetchSeq = (reactionFetchSeqRef.current.get(messageId) ?? 0) + 1;
      reactionFetchSeqRef.current.set(messageId, fetchSeq);
      const intentSeqAtStart = reactionIntentRef.current.get(messageId)?.seq ?? 0;
      let fresh: Awaited<ReturnType<typeof fetchReactions>>;
      try {
        fresh = await fetchReactions([messageId], activeIdentityId);
      } catch {
        // فشل الجلب: كبسولة التفاعل المعروضة تفضل زي ما هي
        return false;
      }
      if (reactionFetchSeqRef.current.get(messageId) !== fetchSeq) return false;
      if ((reactionIntentRef.current.get(messageId)?.seq ?? 0) !== intentSeqAtStart)
        return false;
      const summary = fresh[messageId] ?? [];
      // مفيش كتابة محلية في الطريق: النية تتبع حقيقة الخادم (تغيير
      // من جهاز تاني مثلًا) عشان الضغطة الجاية تحسب التبديل/الإزالة صح
      if (!reactionWritePendingRef.current.get(messageId)) {
        const intent = reactionIntentRef.current.get(messageId);
        if (intent) {
          reactionIntentRef.current.set(messageId, {
            emoji: summary.find((r) => r.mine)?.emoji ?? null,
            seq: intent.seq,
          });
        }
      }
      applyReactionSummary(messageId, summary);
      return true;
    },
    [activeIdentityId, applyReactionSummary],
  );
  const [actionMsg, setActionMsg] = useState<Message | null>(null);
  /** وضع طبقة الرسالة: قائمة كاملة (ضغطة طويلة) أو شريط تفاعل بس
   *  (ضغطتين على الرسالة أو دوس كبسولة التفاعل — زي واتساب) */
  const [actionMode, setActionMode] = useState<'menu' | 'reactions'>('menu');
  /** قياس الفقاعة المضغوطة مطولًا وسياقها — المجموعة البارزة
   *  (تفاعلات فوق + فقاعة كاملة بساعتها + قائمة تحت) بتترسم منه */
  const [actionRect, setActionRect] = useState<BubbleRect | null>(null);
  const [actionExtras, setActionExtras] = useState<BubbleExtras | null>(null);
  /** هدف البلور: محتوى الشات نفسه (BlurTargetView) — طبقة الضغطة
   *  المطولة بتبلوره بـ dimezis على أندرويد */
  const blurTargetRef = useRef<ComponentRef<typeof View> | null>(null);
  /** دخول/خروج ناعم لطبقة الضغطة المطولة (شفافية بس) */
  const [liftAnim] = useState(() => new Animated.Value(0));
  const closeAction = (then?: () => void) => {
    Animated.timing(liftAnim, {
      toValue: 0,
      duration: 280,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setActionMsg(null);
        then?.();
      }
    });
  };
  // زر الرجوع يقفل طبقة الضغطة المطولة الأول (كانت Modal وبتعمل
  // كده لوحدها؛ دلوقتي طبقة فوق المحتوى عشان البلور يشتغل)
  useEffect(() => {
    if (!actionMsg) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeAction();
      return true;
    });
    return () => sub.remove();
    // closeAction بتتعرّف كل رندر وبتقرا liftAnim الثابت بس
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionMsg]);
  /** الرسايل المثبتة في المحادثة دي (أحدث 5) — بتتجاب عند الفتح +
   *  بتتحدّث متفائلًا عند التثبيت/إلغاء التثبيت؛ الريلتايم بيحدّث
   *  messages فالبار المشتق بيوصله التغيير من الطرف التاني برضه */
  const [pinnedList, setPinnedList] = useState<Message[]>([]);
  /** بحث داخل الشات: مطابقات محلية فورية من المحمّل + بحث خادمي
   *  في كل التاريخ (الأقدم من النافذة) بيندمج فوقها */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [serverMatches, setServerMatches] = useState<{
    query: string;
    matches: Message[];
  } | null>(null);
  const [searchingServer, setSearchingServer] = useState(false);
  /** تسلسل بحث الخادم: آخر طلب بس بيطبّق نتيجته */
  const searchSeqRef = useRef(0);
  /** ملء فجوة التاريخ بعد النطّ لنافذة قديمة شغال؟ */
  const gapFillRef = useRef(false);
  /** رسالة بانتظار اختيار نوع الحذف (لدي / للجميع) */
  const [deleteMsg, setDeleteMsg] = useState<Message | null>(null);
  /** IDs الرسايل اللي خفيتها لنفسي ("الحذف لدي") — بتتستبعد من العرض */
  const hiddenIdsRef = useRef<Set<string>>(new Set());
  const [typing, setTyping] = useState(false);
  const [otherOnline, setOtherOnline] = useState(false);
  // v1.6.0 — قائمة انتظار أوفلاين + مسودات + تحرير + قائمة الـ 3 نقط
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState<OutboxItem[]>([]);
  const [muted, setMuted] = useState(false);
  /** خصوصية: حالة طلب الرسائل + الطالب + منع تحميل الوسائط في الشات */
  const [requestStatus, setRequestStatus] = useState<
    'pending' | 'accepted' | 'declined' | null
  >(null);
  const [requesterId, setRequesterId] = useState<string | null>(null);
  const [mediaDlBlocked, setMediaDlBlocked] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // اشتقاقات الخصوصية: الطالب في pending نص بس، والمستقبِل مبيبعتش
  // لحد ما يقبل، والمرفوض مبيبعتش خالص
  const isPending = requestStatus === 'pending';
  const iAmRequester = !!requesterId && isMyIdentityId(requesterId);
  const incomingRequest = isPending && !!requesterId && !iAmRequester;
  const textOnly = isPending && iAmRequester;
  const canSendText = textOnly || (!isPending && requestStatus !== 'declined');
  /** علامات القراءة ملوّنة بس لو الطرفين مفعّلينها والمحادثة مقبولة */
  const receiptsOn =
    (me as { read_receipts?: boolean } | null)?.read_receipts !== false &&
    (other as { read_receipts?: boolean } | null)?.read_receipts !== false &&
    !isPending &&
    requestStatus !== 'declined';
  const [editing, setEditing] = useState<Message | null>(null);
  const [editText, setEditText] = useState('');
  const editSavingRef = useRef(false);
  /** نبضة عند انتهاء نافذة التعديل (15 دقيقة) عشان زر «تعديل»
   *  يختفي لحظيًا والقائمة مفتوحة أو الشات مفتوح، من غير إعادة فتح */
  const [, setEditWindowTick] = useState(0);
  const canEditMessage = (m: Message) =>
    isMyIdentityId(m.sender_id) &&
    m.type === 'text' &&
    m.enc_version !== 3 &&
    !m.is_deleted &&
    Date.now() - new Date(m.created_at).getTime() <= EDIT_WINDOW_MS;
  useEffect(() => {
    const target =
      editing ??
      (actionMsg && canEditMessage(actionMsg) ? actionMsg : null);
    if (!target) return;
    const remain =
      new Date(target.created_at).getTime() + EDIT_WINDOW_MS - Date.now();
    if (remain <= 0) return;
    const timer = setTimeout(() => {
      setEditWindowTick((x) => x + 1);
      // انتهت النافذة وأنا بعدّل: الخروج صامت، بلا تنبيه
      setEditing((cur) => (cur?.id === target.id ? null : cur));
      setEditText((cur) => (editing?.id === target.id ? '' : cur));
    }, remain + 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, actionMsg]);
  const [dataSaver, setDataSaver] = useState(false);
  const [loadedIds, setLoadedIds] = useState<Record<string, boolean>>({});
  /** الرسالة المتظللة بعد النطّ ليها من اقتباس (وميض ذهبي ~1.6 ثانية) */
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRef = useRef('');
  const draftLoadedRef = useRef(false);
  /** مؤقت تأجيل حفظ المسودة — المسودة بتتحفظ بعد 500ms من التوقف عن
   *  الكتابة مش مع كل حرف (حفظ AsyncStorage مع كل حرف هو اللي بيهنّج
   *  المسح السريع) */
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<any>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** مرآة الطرف الآخر للتحقق من بث «بيكتب» من غير إعادة اشتراك */
  const otherIdRef = useRef<string | null>(null);
  useEffect(() => {
    otherIdRef.current = otherId;
  }, [otherId]);
  const lastTypingSent = useRef(0);

  // ---- التسجيل الصوتي (ستايل واتساب: ضغط مطول، إفلات للإرسال،
  // سحب حر لليسار للإلغاء، سحب حر لأعلى للقفل — من غير هدف معين)
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });
  /** مدة المسجل الأخيرة — مكوّن المؤقت/الموجة المعزول (RecTimerWave) هو
   *  اللي بيسمع حالة المسجل وبيكتبها هنا، فالشاشة كلها ما يعادش رسمها
   *  كل 500ms أثناء التسجيل/السحب */
  const recDurationRef = useRef(0);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'tap'>('idle');
  /** اتجاه الواجهة الحالي — الإلغاء بالسحب بيتعكس معاه (شوف isCancelDx) */
  const isRTL = isAppRTL();
  /** السحب وصل حد الإلغاء؟ يمين في العربي (المايك شمال) وشمال في الإنجليزي */
  const isCancelDx = (dx: number) =>
    isRTL ? dx >= REC_CANCEL_DX : dx <= -REC_CANCEL_DX;
  /** تلميح عابر لما التسجيل يتلغي عشان قصير أوي (أقل من ثانية) */
  const [shortRecHint, setShortRecHint] = useState(false);
  /** موضع الإصبع أثناء سحب التسجيل — SharedValue مش state: كل حركة
   *  إصبع كانت بتعيد رسم الشاشة كلها (سبب التهنيج أثناء السحب).
   *  الـ state بيتحدث بس لما نعبر حد الإلغاء/القفل. */
  const recDragSV = useSharedValue({ dx: 0, dy: 0 });
  const [recZone, setRecZone] = useState<'none' | 'cancel' | 'lock'>('none');
  const recZoneRef = useRef<'none' | 'cancel' | 'lock'>('none');
  const recZoneOf = (dx: number, dy: number): 'none' | 'cancel' | 'lock' =>
    isCancelDx(dx) ? 'cancel' : dy <= REC_LOCK_DY ? 'lock' : 'none';
  const updateRecZone = (dx: number, dy: number) => {
    const z = recZoneOf(dx, dy);
    if (z !== recZoneRef.current) {
      recZoneRef.current = z;
      setRecZone(z);
      if (z !== 'none') Haptics.selectionAsync().catch(() => {});
    }
  };
  // أيقونتا الإلغاء/القفل بيتحدثوا من الـ SharedValue مباشرة من غير
  // إعادة رسم — السحب يمشي على 60 إطار من غير تهنيج
  const trashAnimStyle = useAnimatedStyle(() => {
    const dx = recDragSV.value.dx;
    // مسافة السحب باتجاه الإلغاء (يمين في العربي، شمال في الإنجليزي)
    const adx = isRTL ? dx : -dx;
    return {
      opacity: adx > 10 ? Math.min(1, adx / REC_CANCEL_DX) : 0,
      transform: [{ scale: 1 + Math.min(1, adx / 60) * 0.3 }],
    };
  });
  /** محور حركة الفويس المثبت (0 = حر، 1 = أفقي إلغاء، 2 = عمودي قفل):
   *  يا أفقي يا عمودي، مفيش زاوية قطرية؛ الرجوع قرب البداية بيفكه
   *  فيقدر يغير الاتجاه في نفس الضغطة. SharedValue عشان حسابه يمشي
   *  على خيط الواجهة جوه worklet الإيماءة من غير ما يعدي على JS. */
  const recAxisSV = useSharedValue(0);
  /** منطقة السحب الحالية على خيط الواجهة — runOnJS بيتنادى بس لما
   *  المنطقة تتغير فعلًا (عبور عتبة إلغاء/قفل) */
  const recZoneSV = useSharedValue<'none' | 'cancel' | 'lock'>('none');
  /** دائرة الفويس المفصولة بتسافر مع الإصبع بمقاومة وبحدود صارمة */
  const micTravelStyle = useAnimatedStyle(() => {
    const dx = recDragSV.value.dx;
    const dy = recDragSV.value.dy;
    const tx = Math.max(-REC_TRAVEL_MAX, Math.min(REC_TRAVEL_MAX, dx * REC_TRAVEL_RATIO));
    const ty = Math.max(-REC_TRAVEL_MAX, Math.min(0, dy * REC_TRAVEL_RATIO));
    const dist = Math.max(Math.abs(tx), Math.abs(ty));
    return {
      transform: [
        { translateX: tx },
        { translateY: ty },
        { scale: dist > 0 ? 1.12 + Math.min(0.13, (dist / REC_TRAVEL_MAX) * 0.13) : 1 },
      ],
    };
  });
  /** عمود القفل فوق الدائرة: ارتفاع ثابت وبيتمدد بـ transform بس
   *  (scaleY من تحت لفوق) — تحريك height كان بيفرض حساب layout
   *  كل إطار سحب وبيقطّع الحركة */
  const lockColumnStyle = useAnimatedStyle(() => {
    const up = Math.max(0, -recDragSV.value.dy);
    const progress = Math.min(1, up / -REC_LOCK_DY);
    return {
      opacity: up > 4 ? Math.min(1, 0.35 + progress) : 0.55,
      transform: [{ scaleY: (46 + progress * 58) / 104 }],
    };
  });
  /** تصفير السحب (بعد الإرسال/الإلغاء/القفل/الإفلات) — الميك بيرجع
   *  مكانه بـ spring ناعم مش نترة فورية */
  const resetRecDrag = () => {
    recAxisSV.value = 0;
    recZoneSV.value = 'none';
    recDragSV.value = withSpring(
      { dx: 0, dy: 0 },
      { damping: 18, stiffness: 260, mass: 0.6 },
    );
    recZoneRef.current = 'none';
    setRecZone('none');
  };
  /** جلسة التسجيل الحالية — بتمنع استدعاء record() المتأخر لو الإصبع
   *  اترفع بسرعة قبل ما التجهيز يخلص (فكانت بتسيب التسجيل شغال في الخلفية) */
  const recSessionRef = useRef(0);
  const recPressAtRef = useRef(0);
  /** واجهة النقرة: إيقاف مؤقت / استئناف */
  const [recPaused, setRecPaused] = useState(false);
  /** الإصبع ضاغط على المايك دلوقتي — الزرار بيكبر طول الضغطة */
  const [micPressed, setMicPressed] = useState(false);
  /** ضغطة سريعة (<200ms) والتسجيل لسه بيجهز — لما record() يبدأ يفتح واجهة النقرة */
  const recTapPendingRef = useRef(false);
  /** true من لحظة ما record() ينجح لحد ما التسجيل يتوقف/يتلغي —
   *  بيمنع إيقاف/إرسال ملف قديم من تسجيل سابق */
  const recStartedRef = useRef(false);
  const stopSendRef = useRef(false);
  const pendingPhotoSendRef = useRef(false);
  const decideRef = useRef(false);
  /** المسجل متجهز وجاهز — لو true، startRecording بيتخطى
   *  prepareToRecordAsync (التجهيز اتعمل في الخلفية بعد التسجيل اللي فات) */
  const recPreparedRef = useRef(false);
  /** تجهيز جاري — بيتشارك بين ضغطة المايك والتجهيز الخلفي بعد الإرسال
   *  عشان ما يبقاش فيه تجهيزين متوازيين */
  const recPreparePromiseRef = useRef<Promise<void> | null>(null);
  /** إذن المايك — بيتطلب مرة واحدة عند فتح الشات وبيتخزّن هنا،
   *  فالضغطة مش بتستناه كل مرة (كان جزء من تأخير بدء التسجيل) */
  const recPermRef = useRef<boolean | null>(null);

  /** فشل إرسال: «يوجد حظر» بس لو مؤكد (أنا حاظر الطرف، أو الخادم
   *  رد 'blocked' صراحة) — غير كده السبب الحقيقي بصياغة مفهومة. */
  const failSend = () =>
    appAlert(
      t('common.error'),
      blockedByMe
        ? t('chat.blockedNotice')
        : chatSendErrorMessage(getLastChatSendError()),
    );

  /** فشل إرسال مع رسالة حد السرعة لو هي السبب (20 رسالة/دقيقة أو 300/
   *  يوم — trigger على الخادم) بدل رسالة "خطأ" عامة لا بتقول حاجة. */
  const failSendRateAware = () => {
    const rl = rateLimitMessage(getLastChatSendError());
    if (rl) appAlert('', rl, undefined, 'hourglass-outline');
    else failSend();
  };

  /** يربط معاينة الرد بالرسالة المرسلة محليًا ويصفّي حالة الرد */
  const attachReply = (m: Message): Message => {
    if (!replyTo || m.reply_to_id !== replyTo.id) return m;
    return {
      ...m,
      reply_preview: {
        id: replyTo.id,
        sender_id: replyTo.sender_id,
        type: replyTo.type,
        body: replyTo.body,
        is_deleted: replyTo.is_deleted,
      },
    };
  };

  /** يجهّز المسجل لو مش متجهز — الطلبات المتزامنة بتستنى نفس الوعد
   *  (ضغطة مايك + تجهيز خلفي)، والفشل بيرجع false ضمنيًا عبر الـ throw
   *  وبيسمح بإعادة المحاولة في الضغطة اللي بعدها. */
  const ensureRecPrepared = useCallback(async () => {
    if (recPreparedRef.current) return;
    if (!recPreparePromiseRef.current) {
      recPreparePromiseRef.current = (async () => {
        await recorder.prepareToRecordAsync();
        recPreparedRef.current = true;
      })().finally(() => {
        recPreparePromiseRef.current = null;
      });
    }
    await recPreparePromiseRef.current;
  }, [recorder]);

  const startRecording = async () => {
    // طلب لسه متقبّلش: الطالب نص بس، وغيره مبيبعتش — لا فويس
    if (!canSendText || textOnly) return;
    if (recorder.isRecording) return;
    // جلسة البدء دي — لو الإصبع اترفع قبل ما التجهيز يخلص، الإفلات
    // بيزوّد العداد فالسلسلة دي بتتوقف قبل ما تنادي record()
    const session = recSessionRef.current;
    // إلغاء مبكر (إذن مرفوض / جلسة اتلغت / تجهيز فشل) — رجّع الواجهة
    // للحالة العادية عشان الواجهة المتفائلة ما تفضلش معلقة على التسجيل
    const abort = () => {
      recTapPendingRef.current = false;
      setMicPressed(false);
      setPhase('idle');
    };
    const status = recPermRef.current === true
      ? { granted: true }
      : await AudioModule.requestRecordingPermissionsAsync();
    recPermRef.current = status.granted;
    if (!status.granted) {
      abort();
      appAlert(t('common.error'), t('chat.micDenied'));
      return;
    }
    if (recSessionRef.current !== session) {
      abort();
      return;
    }
    Keyboard.dismiss();
    // التجهيز غالبًا خلص في الخلفية بعد التسجيل اللي فات (متجهز) —
    // فالضغطة دي بتبدأ فورًا من غير انتظار getUserMedia
    try {
      await ensureRecPrepared();
    } catch {
      abort();
      return;
    }
    if (recSessionRef.current !== session) {
      abort();
      return;
    }
    recorder.record();
    // الـ prepared instance اتستهلك — لازم تجهيز جديد بعد الإيقاف
    recPreparedRef.current = false;
    recStartedRef.current = true;
    recWaveRef.current = [];
    setRecPaused(false);
    // ضغطة سريعة كانت مستنية التجهيز → افتح واجهة النقرة بدل شريط الضغط
    setPhase(recTapPendingRef.current ? 'tap' : 'recording');
    recTapPendingRef.current = false;
  };

  /** إرسال فويس — أوفلاين بيتخزن في القائمة ويترفع لما النت يرجع */
  const sendRecording = async (
    uri: string,
    dur: number,
    waveform?: number[] | null,
    viewOnce = false,
  ) => {
    if (!me || !conversationId || !canSendText || textOnly) return;
    const replyId = replyTo?.id ?? null;
    const targetId = await resolveSendTarget();
    // مرة واحدة مبتتخزنش أوفلاين — القائمة كانت هتبعتها عادية بعدين
    if (!online && viewOnce) {
      appAlert(t('common.error'), t('chat.offlineNotice'));
      return;
    }
    if (!viewOnce) {
      // ظهور فوري + إرسال خلفية: الفقاعة المعلّقة بتظهر لحظيًا
      // (بموجتها ومدتها)، والرفع والإدخال بيحصلوا في الخلفية من
      // الطابور — أونلاين أو أوفلاين بنفس المسار، وإعادة الإرسال
      // التلقائية عند رجوع النت من بنية الطابور الحالية.
      const item = await enqueueOutbox({
        conversationId: targetId,
        senderId: activeIdentityId,
        type: 'voice',
        localUri: uri,
        bucket: 'voice-notes',
        durationSec: dur,
        waveform: waveform ?? null,
        replyToId: replyId,
      });
      setPending((prev) => [item, ...prev]);
      setReplyTo(null);
      void flushOutbox();
      return;
    }
    // مرة واحدة بس: مسار مباشر (مبتتخزنش في الطابور) — الرفع في
    // الخلفية أصلًا لأن واجهة التسجيل قفلت قبل النداء ده.
    const m = await sendChatMediaFile({
      conversationId: targetId,
      senderId: activeIdentityId,
      kind: 'voice',
      localUri: uri,
      ext: 'm4a',
      contentType: 'audio/mp4',
      replyToId: replyId,
      viewOnce: true,
      durationSec: dur,
      waveform: waveform ?? null,
    });
    if (m) {
      setMessages((prev) =>
        prev.some((x) => x.id === m.id)
          ? prev.map((x) => (x.id === m.id ? attachReply(m) : x))
          : [attachReply(m), ...prev],
      );
      setReplyTo(null);
      return;
    }
    failSendRateAware();
  };

  /** إيقاف التسجيل وإرسال الفويس فورًا (من غير معاينة) — بيوقف حتى لو
   *  التسجيل متوقف مؤقتًا (isRecording بيبقى false وقت الإيقاف المؤقت) */
  const stopAndSendRecording = async () => {
    if (stopSendRef.current) return;
    stopSendRef.current = true;
    try {
      await stopAndSendRecordingOnce();
    } finally {
      stopSendRef.current = false;
    }
  };
  const stopAndSendRecordingOnce = async () => {
    recSessionRef.current += 1;
    setMicPressed(false);
    setRecPaused(false);
    const viewOnce = recViewOnce;
    setRecViewOnce(false);
    // لو التسجيل لسه مابدأش أصلًا (إرسال قبل ما التجهيز يخلص) مفيش حاجة تتبعت
    if (!recStartedRef.current) {
      setPhase('idle');
      resetRecDrag();
      recTapPendingRef.current = false;
      return;
    }
    try {
      await recorder.stop();
    } catch {
      // المسجل واقف أصلًا
    }
    recStartedRef.current = false;
    // الـ prepared instance اتستهلك — لازم تجهيز جديد بعد الإيقاف
    recPreparedRef.current = false;
    const uri = recorder.uri;
    setPhase('idle');
    resetRecDrag();
    recTapPendingRef.current = false;
    if (!uri) return;
    // جهّز التسجيل اللي جاي في الخلفية دلوقتي (الإذن ممنوح خلاص)
    // فالضغطة اللي بعدها تبدأ فورًا
    void ensureRecPrepared().catch(() => {});
    // تسجيل أقل من ثانية بيتلغي بدل ما يتبعت (كان بيوصل 0:00/0:01) —
    // تلميح خفيف بدل حوار منبثق
    if (recDurationRef.current < 1000) {
      setShortRecHint(true);
      setTimeout(() => setShortRecHint(false), 2500);
      return;
    }
    const dur = Math.max(1, Math.round(recDurationRef.current / 1000));
    // موجة حقيقية من عينات الـ metering (500ms): طبّع dB (-60..0)
    // لـ 0..1 واضغط لـ ≤40 عمود — لو مفيش عينات (مثلًا ويب) null
    // والفقاعة بترجع للموجة الاصطناعية
    const samples = recWaveRef.current;
    let waveform: number[] | null = null;
    if (samples.length > 0) {
      const step = Math.max(1, Math.floor(samples.length / 40));
      waveform = [];
      for (let i = 0; i < samples.length; i += step) {
        const v = (samples[i] + 60) / 60;
        waveform.push(Math.min(1, Math.max(0.05, v)));
      }
    }
    const decoded = await decodeWaveform(uri, 40);
    await sendRecording(uri, dur, decoded ?? waveform, viewOnce);
  };

  const cancelRecording = async () => {
    recSessionRef.current += 1;
    const wasStarted = recStartedRef.current;
    recStartedRef.current = false;
    // الـ prepared instance اتستهلك — لازم تجهيز جديد بعد الإيقاف
    recPreparedRef.current = false;
    recTapPendingRef.current = false;
    setMicPressed(false);
    setRecPaused(false);
    // وقّف حتى لو متوقف مؤقتًا — المسجل المتوقف مؤقتًا لسه ماسك الستريم
    if (wasStarted) {
      try {
        await recorder.stop();
      } catch {
        // المسجل واقف أصلًا
      }
    }
    setPhase('idle');
    setRecViewOnce(false);
    resetRecDrag();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  /** القفل بالسحب لفوق بيفتح واجهة التسجيل بالنقرة (واجهة واحدة موحدة) */
  const lockRecording = () => {
    if (!recorder.isRecording) return;
    resetRecDrag();
    setMicPressed(false);
    setPhase('tap');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  /** إيقاف مؤقت / استئناف من واجهة النقرة — pause مدعوم على الويب
   *  (MediaRecorder.pause) وعلى الموبايل؛ وrecord() من غير بارامترات
   *  بيستأنف نفس التسجيل. لو فشل لأي سبب، التسجيل بيكمل من غير ما يضيع. */
  const toggleRecPause = () => {
    if (!recorder.isRecording && !recPaused) return;
    try {
      if (recPaused) {
        recorder.record();
        setRecPaused(false);
      } else {
        recorder.pause();
        setRecPaused(true);
      }
    } catch {
      setRecPaused(false);
    }
  };

  /** عينات الموجة الصوتية الحقيقية: مكوّن RecTimerWave المعزول بيجمّع
   *  عينات الـ metering هنا في ref، وبتتطبّع وتتضغط لـ ≤40 عند الإرسال */
  const recWaveRef = useRef<number[]>([]);

  /** أيقونة الإرسال (طيارة ورق) بتتعكس في العربي زي واتساب */
  const sendFlip: { transform: [{ scaleX: number }] } = {
    transform: [{ scaleX: i18n.language === 'ar' ? -1 : 1 }],
  };

  /** إيماءة التسجيل: Gesture Handler Pan بـ worklet على خيط الواجهة —
   *  حركة الميك بتتكتب في SharedValues مباشرة من غير ما تعدي على خيط
   *  JS المشغول بالمؤقت/الموجة (ده كان سبب التعليق ورا الإصبع).
   *  runOnJS بيتنادى بس عند البدء/الإفلات/عبور عتبة إلغاء أو قفل.
   *  ضغطة مطولة بتبدأ، والإفلات بعد سحب واضح لجهة الإلغاء بيلغي وبعد
   *  سحب واضح لفوق بيقفل، والإفلات العادي بيبعت. ضغطة سريعة (أقل من
   *  200ms) بتفتح واجهة التسجيل بالنقرة والتسجيل بيكمل فيها. */
  const recGrant = () => {
    // جلسة جديدة: أي سلسلة تجهيز قديمة لسه شغالة بتتوقف
    recSessionRef.current += 1;
    // eslint-disable-next-line react-hooks/purity -- معالج إيماءة (مش ريندر): وقت الضغطة
    recPressAtRef.current = Date.now();
    recDurationRef.current = 0;
    recTapPendingRef.current = false;
    setRecViewOnce(false);
    // الزرار بيكبر من أول لحظة الضغط — قبل ما التجهيز يخلص
    setMicPressed(true);
    // شريط التسجيل بيظهر فورًا مع الضغطة (قبل التجهيز ما يخلص) —
    // التأخير كان سببه استنى الإذن + تجهيز المسجل قبل إظهار الواجهة
    setPhase('recording');
    // ضغطة والمايك بيسجّل أصلًا (التسجيل بدأ والإصبع اترفع بسرعة قبل
    // ما التجهيز يخلص) — وقّف وابعت اللي اتسجّل
    if (phase === 'recording') {
      void stopAndSendRecording();
      return;
    }
    resetRecDrag();
    void startRecording();
  };
  const recRelease = (dx: number, dy: number) => {
    setMicPressed(false);
    // eslint-disable-next-line react-hooks/purity -- معالج إيماءة (مش ريندر): مدة الضغطة
    const pressMs = Date.now() - recPressAtRef.current;
    // ضغطة سريعة (أقل من 200ms): مش إرسال ولا إلغاء — التسجيل بيكمل في
    // واجهة النقرة. من غير ما تلغي جلسة البدء عشان لو التسجيل لسه بيجهز
    // يكمل ويفتح الواجهة لما يبدأ.
    if (pressMs < REC_TAP_MS) {
      recTapPendingRef.current = true;
      resetRecDrag();
      if (recorder.isRecording) setPhase('tap');
      return;
    }
    // الإفلات بيلغي جلسة البدء — أي record() متأخر مش هيتنفذ
    recSessionRef.current += 1;
    // سحب حر: أي سحب واضح باتجاه الإلغاء + إفلات = إلغاء، من غير مكان معين
    if (isCancelDx(dx)) {
      void cancelRecording();
      return;
    }
    // سحب حر: أي سحب واضح لفوق + إفلات = قفل حر
    if (dy <= REC_LOCK_DY) {
      lockRecording();
      return;
    }
    void stopAndSendRecording();
  };
  const recTerminate = () => {
    // النظام قتل اللمسة من برّه (سحب الشاشة/مكالمة/تنبيه) — عاملها زي
    // الإفلات: ضغطة سريعة بتفتح واجهة النقرة، ولو كان بيسحب للإلغاء
    // يلغي، ولو فيه تسجيل حقيقي يتبعت بدل ما يضيع، غير كده يلغي.
    recSessionRef.current += 1;
    setMicPressed(false);
    // eslint-disable-next-line react-hooks/purity -- معالج إيماءة (مش ريندر): مدة الضغطة
    const pressMs = Date.now() - recPressAtRef.current;
    if (pressMs < REC_TAP_MS) {
      recTapPendingRef.current = true;
      resetRecDrag();
      if (recorder.isRecording) setPhase('tap');
      return;
    }
    if (isCancelDx(recDragSV.value.dx)) {
      void cancelRecording();
      return;
    }
    if (recorder.isRecording && recDurationRef.current >= 1000) {
      void stopAndSendRecording();
      return;
    }
    void cancelRecording();
  };
  /** أحدث نسخ من المعالجات — الإيماءة ثابتة (useMemo) وبتندههم من
   *  خلال refs، فتغيّر حالة الشاشة أثناء الضغطة ما يعيدش بناء الإيماءة
   *  ولا يقطع اللمسة الشغالة */
  /* eslint-disable react-hooks/refs -- نمط أحدث-معالج في ref + كتابات
     SharedValue جوه worklets الإيماءة: مش وصول refs أثناء الرندر */
  const recHandlersRef = useRef({ grant: recGrant, release: recRelease, terminate: recTerminate, zone: updateRecZone });
  recHandlersRef.current = { grant: recGrant, release: recRelease, terminate: recTerminate, zone: updateRecZone };
  // دوال JS ثابتة بيناديها الـ worklet بـ runOnJS (مش closures جواه —
  // دي كانت هتتجمّد على نسخة قديمة من الـ ref)
  const callRecGrant = useCallback(() => recHandlersRef.current.grant(), []);
  const callRecRelease = useCallback((dx: number, dy: number) => recHandlersRef.current.release(dx, dy), []);
  const callRecTerminate = useCallback(() => recHandlersRef.current.terminate(), []);
  const callRecZone = useCallback((dx: number, dy: number) => recHandlersRef.current.zone(dx, dy), []);
  const recPan = useMemo(
    () =>
      Gesture.Pan()
        // تبدأ من أول لمسة (ضغطة مطولة/نقرة سريعة) مش بعد حركة،
        // وتكمل حتى لو الإصبع خرج بره حدود الزرار أثناء السحب
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .onBegin(() => {
          recAxisSV.value = 0;
          recZoneSV.value = 'none';
          recDragSV.value = { dx: 0, dy: 0 };
          runOnJS(callRecGrant)();
        })
        .onUpdate((e) => {
          // محور واحد بس: يا جهة الإلغاء يا فوق، مفيش قطر. قبل تثبيت
          // المحور الميك بيتحرك على المحور الغالب من أول بكسل (بلا
          // قفزة)، والرجوع قرب البداية بيفك المحور لتغيير الاتجاه.
          const cancelMag = isRTL ? e.translationX : -e.translationX;
          const upMag = -e.translationY;
          let axis = recAxisSV.value;
          if (axis === 1 && cancelMag < REC_AXIS_RELEASE_PX) axis = 0;
          if (axis === 2 && upMag < REC_AXIS_RELEASE_PX) axis = 0;
          if (axis === 0 && Math.max(cancelMag, upMag) > REC_AXIS_LOCK_PX) {
            axis = cancelMag >= upMag ? 1 : 2;
          }
          recAxisSV.value = axis;
          const maxRaw = REC_TRAVEL_MAX / REC_TRAVEL_RATIO;
          let dx = 0;
          let dy = 0;
          if (axis === 1 || (axis === 0 && cancelMag >= upMag)) {
            const mag = Math.max(0, Math.min(maxRaw, cancelMag));
            dx = isRTL ? mag : -mag;
          } else {
            const mag = Math.max(0, Math.min(maxRaw, upMag));
            dy = -mag;
          }
          recDragSV.value = { dx, dy };
          const zone: 'none' | 'cancel' | 'lock' =
            (isRTL ? dx >= REC_CANCEL_DX : dx <= -REC_CANCEL_DX)
              ? 'cancel'
              : dy <= REC_LOCK_DY
                ? 'lock'
                : 'none';
          if (zone !== recZoneSV.value) {
            recZoneSV.value = zone;
            runOnJS(callRecZone)(dx, dy);
          }
        })
        .onEnd((e, success) => {
          if (!success) {
            runOnJS(callRecTerminate)();
            return;
          }
          // نفس حساب المحور عند الإفلات — من آخر سحب مكتوب فعلًا
          const { dx, dy } = recDragSV.value;
          runOnJS(callRecRelease)(dx, dy);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- إيماءة ثابتة عمدًا: المعالجات من refs والقيم المشتركة SharedValues
    [],
  );
  /* eslint-enable react-hooks/refs */
  const listRef = useRef<FlatList<Message | OutboxItem>>(null);

  /** معاينات الستوريهات الأصلية لردود الستوري:
   *  جلبة واحدة لكل story_id، وبتتخزّن في storyMap (مبتتجابش مع كل render). */
  const loadStoryInfo = useCallback(async (msgs: Message[]) => {
    const ids = msgs.map((m) => m.story_id).filter(Boolean) as string[];
    if (!ids.length) return;
    try {
      const map = await fetchStoryPreviews(ids);
      setStoryMap((prev) => ({ ...prev, ...Object.fromEntries(map) }));
    } catch {
      // فشل الشبكة: معاينات الستوري المعروضة تفضل بدل null فوقها
    }
  }, []);

  /** جلب الرسايل المثبتة (حتى الأقدم من نافذة الـ 100) — فوق الـ load
   *  عشان الـ effect بتاع التحميل بيستدعيها */
  const loadPinned = useCallback(async () => {
    if (!conversationId) return;
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('is_pinned', true)
      .order('created_at', { ascending: false })
      .limit(5);
    if (data) {
      const pinned = data as Message[];
      // حذفتها للجميع وأنا المرسل: ما تظهرش عندي حتى في المثبتة
      setPinnedList(
        pinned.filter((m) => !(m.is_deleted && m.sender_id === activeIdentityId)),
      );
    }
  }, [conversationId, activeIdentityId]);

  const load = useCallback(
    async (attempt = 0): Promise<void> => {
      if (!conversationId || !me) return;
      // تحميل واحد في المرة: التركيز والفتح الأول ما يضربوش بعض
      if (loadInFlightRef.current) return loadInFlightRef.current;
      if (attempt === 0 && loadRetryTimerRef.current) {
        clearTimeout(loadRetryTimerRef.current);
        loadRetryTimerRef.current = null;
      }
      const run = (async () => {
        try {
          let myReadAt: string | null = null;
          // الرسايل تبدأ فورًا بالتوازي مع المحادثة والبروفايل —
          // قبل كده كانت بتستنى ٣-٤ رحلات شبكة ورا بعض، فالرسالة
          // اللي جت من الإشعار بتظهر بعد ثواني من فتح الشات.
          const msgsPromise = fetchMessages(conversationId, activeIdentityId);
          msgsPromise.catch(() => {});
          const { data: conv, error: convError } = await supabase
            .from('conversations')
            .select('*')
            .eq('id', conversationId)
            .single();
          if (convError) throw convError;
    if (conv) {
      const oid = conv.user_a === me.id ? conv.user_b : conv.user_a;
      setOtherId(oid);
      // آخر قراءة ليّ قبل ما الشات يعلّم قراءة — منها فاصل غير المقروء
      myReadAt = (conv.user_a === me.id ? conv.read_a_at : conv.read_b_at) ?? null;
      // البروفايل والصورة في الخلفية — ما يعطّلوش ظهور الرسايل
      void (async () => {
        const pub = await fetchPublicProfile(oid);
        if (pub) {
          setOther(pub);
          setOtherAvatar(await avatarSignedUrl(pub.avatar_url));
        }
        // فشل جلب البروفايل: البذرة/المعروض يفضل زي ما هو،
        // الاسم ما يختفيش ويرجع (وميض)
      })();
      // فحص الحظر صامت تمامًا: بيشتغل في الخلفية من غير ما يعطّل
      // فتح الشات، والمستخدم ما يشوفش أي رسالة أثناء التحقق أو عند
      // فشل عابر — إعادة محاولة صامتة، و«محظور» بتظهر بس لو مؤكدة.
      void (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            setBlockedByMe(await isBlockedByMe(me.id, oid));
            return;
          } catch {
            if (attempt < 2)
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
      })();
      setMuted(((conv.muted_for ?? []) as string[]).some((x) => identityIds.includes(x)));
      const priv = conv as {
        request_state?: 'pending' | 'accepted' | 'declined' | null;
        requested_by?: string | null;
        media_download_blocked?: boolean;
        media_download_blocked_for?: string[];
      };
      setRequestStatus(priv.request_state ?? null);
      setRequesterId(priv.requested_by ?? null);
      setMediaDlBlocked(
        priv.media_download_blocked === true ||
          (priv.media_download_blocked_for ?? []).length > 0,
      );
    }
    const msgs = await msgsPromise;
    // الرسايل وصلت جهازي — علّمها مُسلَّمة حتى لو إيصالات القراءة
    // مقفولة (الوصول غير القراءة، زي واتساب). صامت وبلا انتظار.
    void markMessagesDelivered(conversationId);
    // فتح الشات = قراءة عندي دايمًا — علامة غير المقروء في القائمة
    // والشارة بتتصفّر فورًا حتى لو إيصالات القراءة مقفولة أو
    // المحادثة لسه طلب (الخادم بيبوّب إيصال الطرف التاني بس).
    // بدري هنا قبل جلب التفاعلات: الخروج السريع ما يسيبش العلامة.
    void markConversationRead(conversationId);
    // نجاح الجلب = القائمة مؤكدة من الخادم، فراغها بعد كده حقيقي
    serverConfirmedConvRef.current = conversationId;
    // استبعد الرسايل اللي المستخدم خفاها لنفسه ("الحذف لدي")
    // المحلي المحفوظ + الخادم: فشل جلب hidden_messages ما يرجّعش
    // رسالة «حذف لديّ» للظهور ولا يكتبها في الكاش.
    let hidden = new Set(hiddenIdsRef.current);
    try {
      const serverHidden = await fetchHiddenMessageIds(
        me.id,
        msgs.map((m) => m.id),
      );
      hidden = new Set([...hidden, ...serverHidden]);
    } catch {
      // نكمل بالمخفي المحلي المعروف بدل إظهار الكل
    }
    hiddenIdsRef.current = hidden;
    const visible = msgs.filter((m) => !hidden.has(m.id));
    setServerConfirmedConv(conversationId);
    // فاصل غير المقروء: مرة واحدة لكل دخول، قبل تعليم القراءة تحت
    if (unreadMarkConvRef.current !== conversationId) {
      unreadMarkConvRef.current = conversationId;
      const unread = visible.filter(
        (m) =>
          !isMyIdentityId(m.sender_id) &&
          (myReadAt ? m.created_at > myReadAt : m.read_at === null),
      );
      if (unread.length) {
        setUnreadMark({
          firstId: unread[unread.length - 1].id,
          count: unread.length,
        });
      } else {
        setUnreadMark(null);
      }
    }
    cacheConvRef.current = conversationId;
    // دمج الجديد فوق المحفوظ من غير قفز مكان: الطازج يكسب، والأقدم
    // من نافذته (تاريخ اتحمّل قبل كده) يفضل، واللي اختفى من النافذة
    // (اتحذف/اتخفى) يتشال
    setMessages((prev) => {
      if (!prev.length) return visible;
      const freshIds = new Set(visible.map((m) => m.id));
      const oldestFresh = visible.length
        ? visible[visible.length - 1].created_at
        : null;
      const olderKept = prev.filter(
        (m) =>
          !freshIds.has(m.id) &&
          oldestFresh !== null &&
          m.created_at < oldestFresh,
      );
      return pruneLoadedMessages([...visible, ...olderKept]);
    });
    loadStoryInfo(visible);
    void loadPinned();
    // جلبة التفاعلات الجماعية بحارس التسلسل نفسه: رسالة اتبدّل
    // تفاعلها (أو بدأت لها جلبة أحدث) أثناء الجلب ما تتكتبش فوقها
    // لقطة أقدم من اختيارها — التحميل عند كل رجوع للشات كان يقدر
    // يرجّع التفاعل القديم بنفس طريقة صدى realtime. وفشل الجلب
    // يسيب المعروض زي ما هو بدل تصفيره.
    const intentSeqsAtStart = new Map(
      [...reactionIntentRef.current].map(([id, v]) => [id, v.seq]),
    );
    const fetchSeqsAtStart = new Map(reactionFetchSeqRef.current);
    let freshReactions: Awaited<ReturnType<typeof fetchReactions>> | null =
      null;
    try {
      freshReactions = await fetchReactions(
        visible.map((m) => m.id),
        activeIdentityId,
      );
    } catch {
      // فشل جلب التفاعلات: المعروض يفضل، والتحميل بيكمّل عادي
    }
    if (freshReactions) {
      const next = { ...reactionsRef.current };
      for (const m of visible) {
        if (
          (reactionIntentRef.current.get(m.id)?.seq ?? 0) !==
          (intentSeqsAtStart.get(m.id) ?? 0)
        )
          continue;
        if (
          (reactionFetchSeqRef.current.get(m.id) ?? 0) !==
          (fetchSeqsAtStart.get(m.id) ?? 0)
        )
          continue;
        if (reactionWritePendingRef.current.get(m.id)) continue;
        next[m.id] = freshReactions[m.id] ?? [];
      }
      reactionsRef.current = next;
      setReactions(next);
    }
    // الشات اتفتح واتقرا — اقفل إشعارات المحادثة دي من الستارة
    // (fire-and-forget: الفشل هنا مش لازم يوقف أي حاجة).
          void dismissNotificationsForConversation(conversationId);
          setMessagesLoadFailed(false);
        } catch {
          // ما نمسحش الرسائل المعروضة: فشل التحميل يبان ببانر إعادة
          // ومحاولات تلقائية بتراجع، مش شات فاضي كأنه اختفى — ولو
          // المحفوظ معروض أصلًا، إعادة المحاولة صامتة بلا بانر
          if (!messagesCountRef.current) setMessagesLoadFailed(true);
          if (attempt < 3) {
            const delay = [2000, 5000, 10000][attempt];
            if (loadRetryTimerRef.current) clearTimeout(loadRetryTimerRef.current);
            loadRetryTimerRef.current = setTimeout(() => {
              loadRetryTimerRef.current = null;
              void loadRef.current?.(attempt + 1);
            }, delay);
          }
        }
      })();
      loadInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (loadInFlightRef.current === run) loadInFlightRef.current = null;
      }
    },
    [conversationId, me, activeIdentityId, identityIds, isMyIdentityId, loadStoryInfo, loadPinned],
  );

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // إلغاء إعادة المحاولة المؤجلة عند الخروج/تغيّر المحادثة
  useEffect(
    () => () => {
      if (loadRetryTimerRef.current) clearTimeout(loadRetryTimerRef.current);
      loadRetryTimerRef.current = null;
    },
    [conversationId],
  );

  // v1.6.0 — استرجاع المسودة + الرسائل المعلقة + وضع توفير البيانات
  useEffect(() => {
    if (!conversationId || !me || draftLoadedRef.current) return;
    draftLoadedRef.current = true;
    (async () => {
      const d = await loadDraft(activeIdentityId, conversationId);
      if (d) {
        setText(d);
        textRef.current = d;
      }
      // معلّقة حساب سابق في نفس المحادثة ما تظهرش للحساب الحالي
      // (إرسالها محمي أصلًا في الطابور — ده حارس العرض)
      setPending(
        (await loadOutboxFor(conversationId)).filter(
          (i) => i.senderId === activeIdentityId,
        ),
      );
      setDataSaver(await loadDataSaver());
      // حاول إرسال المعلّق لما تفتح الشات وإنت متصل
      void flushOutbox();
    })();
  }, [conversationId, me, activeIdentityId]);

  // v1.6.0 — حفظ المسودة عند الخروج من الشات
  useEffect(() => {
    const cid = conversationId;
    return () => {
      // لو فيه حفظ مسودة مؤجل لسه ما اتنفذش، احفظها فورًا قبل الخروج
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      if (cid && textRef.current.trim()) {
        void saveDraft(activeIdentityId, cid, textRef.current);
      }
      // لو خرج من الشات والتسجيل شغال (وضع النقرة/القفل مثلًا)، وقّفه
      // (حتى لو متوقف مؤقتًا — isRecording بيبقى false وقتها)
      if (recStartedRef.current) {
        void recorder.stop().catch(() => {});
      }
    };
  }, [conversationId, recorder, activeIdentityId]);

  // v1.6.0 — تتبع الاتصال: لما النت يرجع، ابعت القائمة تلقائيًا
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const isOnline = !!state.isConnected;
      setOnline(isOnline);
      if (isOnline) void flushOutbox();
    });
    return () => unsub();
  }, []);

  // ضبط الصوت مرة واحدة لما الشات يتفتح — مش مع كل ضغطة مايك
  // الإذن بيتطلب مرة واحدة عند فتح الشات + المسجل بيتجهز في الخلفية —
  // أول ضغطة مايك تبدأ فورًا من غير انتظار الإذن/getUserMedia
  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true }).catch(() => {});
    void (async () => {
      try {
        const st = await AudioModule.requestRecordingPermissionsAsync();
        recPermRef.current = st.granted;
        if (st.granted) await ensureRecPrepared();
      } catch {
        // الإذن/التجهيز يفضل للضغطة — هتطلبه عادي وقتها
      }
    })();
  }, [ensureRecPrepared]);

  // تسجيل النسخة المركّبة في الـ Stack طول عمرها (مش بس وهي
  // مركّزة): حارس التنقل بيمنع دفع نسخة تانية لنفس المحادثة
  // فوقها — الرجوع كان بيخرج من نفس الشات مرتين. المضمّن
  // (ديسكتوب) مش مسار فما بيتسجلش.
  useEffect(() => {
    if (conversationIdProp || !conversationId) return;
    const unregister = registerMountedChat(conversationId);
    return () => {
      unregister();
      releaseChatOpenLock();
    };
  }, [conversationId, conversationIdProp]);

  // التجهيز يتجدد كل مرة ترجع للشات — الضغطة متستناش التجهيز أبدًا
  // (الهزة عند دخول منطقة الإلغاء/القفل بقت في updateRecZone)
  useFocusEffect(
    useCallback(() => {
      void ensureRecPrepared().catch(() => {});
      // نظام الإشعارات: وانت جوه الشات رسائله ما تعملش إشعار
      // ولا شارة، وفتحه يمسح إشعارات رسائله القديمة من القائمة
      setActiveConversation(conversationId);
      if (me) void clearConversationMessageNotifications(me.id, conversationId);
      // كل رجوع للشات يعيد تحميل المحادثة وحالتها والرسائل —
      // حالة قديمة/فشل سابق ما يفضلش معلّق على الشاشة
      void load();
      return () => setActiveConversation(null);
    }, [ensureRecPrepared, load, conversationId, me]),
  );

  // v1.6.0 — لما عنصر معلّق يتبعت بنجاح، شيله من العرض
  // (الرسالة الحقيقية بتوصل من الاشتراك الفوري — بيتفادى التكرار بالـ id)
  useEffect(() => {
    const off = onOutboxSent((msg, localId) => {
      setPending((prev) => prev.filter((p) => p.localId !== localId));
      // الرسالة الحقيقية تدخل فورًا مكان المعلّقة — مفيش وميض
      // اختفاء لحد ما الريلتايم يوصل، والتكرار بيتمنع بالـ id
      // (الريلتايم لو وصل بعدها بيستبدل نفس الصف).
      if (msg.conversation_id !== conversationId) return;
      setMessages((prev) =>
        prev.some((x) => x.id === msg.id)
          ? prev.map((x) =>
              x.id === msg.id
                ? { ...x, ...msg, reply_preview: msg.reply_preview ?? x.reply_preview }
                : x,
            )
          : [msg, ...prev],
      );
      if (msg.reply_to_id && !msg.reply_preview) {
        void fetchReplyPreview(msg.reply_to_id, activeIdentityId)
          .then((pv) => {
            if (pv) {
              setMessages((prev) =>
                prev.map((x) => (x.id === msg.id ? { ...x, reply_preview: pv } : x)),
              );
            }
          })
          .catch(() => {
            // معاينة الرد المعروضة تفضل عند فشل الشبكة
          });
      }
    });
    return off;
  }, [conversationId, activeIdentityId]);

  // فشل نهائي: الفقاعة تتحول «فشل الإرسال — إعادة» قابلة للضغط
  useEffect(() => {
    const off = onOutboxFailed((item) => {
      setPending((prev) =>
        prev.map((p) =>
          p.localId === item.localId
            ? { ...p, attempts: item.attempts, lastError: item.lastError }
            : p,
        ),
      );
    });
    return off;
  }, []);

  const retryPending = useCallback((localId: string) => {
    setPending((prev) =>
      prev.map((p) =>
        p.localId === localId ? { ...p, attempts: 0, lastError: null } : p,
      ),
    );
    void retryOutboxItem(localId);
  }, []);

  useEffect(() => {
    // تحميل المحادثة عند الفتح (نمط جلب بيانات قياسي)
    load();
  }, [load]);

  // تحديث دوري لآخر ظهور الطرف الآخر
  useEffect(() => {
    if (!otherId) return;
    const iv = setInterval(async () => {
      try {
        const pub = await fetchPublicProfile(otherId);
        if (pub) setOther(pub);
      } catch {
        // فشل الشبكة: بيانات الطرف التاني المعروضة تفضل
      }
    }, 30000);
    return () => clearInterval(iv);
  }, [otherId]);

  // الحضور من الخادم (online/last_seen_label بيحترموا إعدادات الخصوصية)
  // — والرجوع لحساب آخر ظهور خلال ٩٠ ثانية لو الحقول مش واصلة
  const otherPresence = other as {
    online?: boolean;
    last_seen_label?: string | null;
  } | null;
  // وصف آخر ظهور مترجم بلغة التطبيق — الخام (within_week) ما يظهرش أبدًا
  const otherLastSeenLabel = lastSeenLabelText(otherPresence?.last_seen_label);
  useEffect(() => {
    const calc = () =>
      setOtherOnline(
        typeof otherPresence?.online === 'boolean'
          ? otherPresence.online
          : other?.last_seen_at
            ? Date.now() - new Date(other.last_seen_at).getTime() < 90000
            : false,
      );
    calc();
    const iv = setInterval(calc, 30000);
    return () => clearInterval(iv);
  }, [other?.last_seen_at, otherPresence?.online]);

  useEffect(() => {
    if (!conversationId || !me) return;
    // معرّف فريد لكل اشتراك: supabase.channel() بيرجع نفس القناة لو الاسم
    // متسجّل ولسه مشترك، وإضافة postgres_changes بعد الاشتراك بتضرب خطأ
    // «cannot add postgres_changes callbacks ... after subscribe()».
    // اسم جديد في كل مرة يخلي إعادة التشغيل أو إعادة فتح الشات آمنة.
    const suffix = Math.random().toString(36).slice(2, 8);
    const channel = supabase
      .channel(`chat-${conversationId}-${suffix}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as Message;
          if (!row?.id) return;
          if (payload.eventType === 'DELETE') {
            setMessages((prev) => prev.filter((m) => m.id !== row.id));
            setPinnedList((prev) => prev.filter((m) => m.id !== row.id));
            return;
          }
          {
            const r = row;
            // حذفتها للجميع وأنا المرسل: تختفي من عندي خالص.
            // المستلم بيوصله نفس التحديث وبيشوف «رسالة محذوفة».
            if (r.is_deleted && isMyIdentityId(r.sender_id)) {
              setMessages((prev) => prev.filter((m) => m.id !== r.id));
              setPinnedList((prev) => prev.filter((m) => m.id !== r.id));
              return;
            }
            setMessages((prev) => {
              if (payload.eventType === 'INSERT') {
                // رسالة خفيتها لنفسي ("الحذف لدي") ما ترجعش تظهر من الاشتراك
                if (hiddenIdsRef.current.has(r.id)) return prev;
                // موجودة أصلًا (رجوع الإرسال سبق الريلتايم أو
                // العكس): الاستبدال بالنسخة المفكوكة، مش التجاهل —
                // التجاهل كان بيسيب النسخة الأولى (ظرف خام) معروضة.
                if (prev.some((m) => m.id === r.id)) {
                  return prev.map((m) =>
                    m.id === r.id
                      ? { ...m, ...r, body: r.body ?? m.body, reply_preview: r.reply_preview ?? m.reply_preview }
                      : m,
                  );
                }
                return pruneLoadedMessages([r, ...prev]);
              }
              return prev.map((m) =>
                m.id === r.id
                  ? { ...m, ...r, body: r.body ?? m.body, reply_preview: r.reply_preview ?? m.reply_preview }
                  : m,
              );
            });
            if (payload.eventType === 'INSERT') {
              loadStoryInfo([r]);
              if (!isMyIdentityId(r.sender_id)) {
                void markMessagesDelivered(conversationId);
                // الإشعار اللي اتولد للرسالة دي وانت جوه الشات
                // يتعلم مقروء فورًا فما يظهرش في القائمة ولا الشارة
                if (me) {
                  setTimeout(() => {
                    void clearConversationMessageNotifications(me.id, conversationId);
                  }, 1500);
                }
                // وأنا جوه الشات الرسالة اتقرت عندي دايمًا — الإيصال
                // للطرف التاني الخادم بيبوّبه على إعداداتي
                void markConversationRead(conversationId);
                // ردّ فعلًا: الطرف التاني بطل يكتب
                if (typingTimeout.current) clearTimeout(typingTimeout.current);
                setTyping(false);
              }
              if (r.reply_to_id) {
                fetchReplyPreview(r.reply_to_id, activeIdentityId)
                  .then((p) => {
                    if (p) {
                      setMessages((prev) =>
                        prev.map((x) => (x.id === r.id ? { ...x, reply_preview: p } : x)),
                      );
                    }
                  })
                  .catch(() => {
                    // معاينة الرد المعروضة تفضل عند فشل الشبكة
                  });
              }
            }
          }
        },
      )
      // حالة الطلب/منع التحميل اتغيرت من الطرف التاني — حدّث فورًا
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as {
            request_state?: 'pending' | 'accepted' | 'declined' | null;
            requested_by?: string | null;
            media_download_blocked?: boolean;
            media_download_blocked_for?: string[];
          };
          if ('request_state' in row) setRequestStatus(row.request_state ?? null);
          if ('requested_by' in row) setRequesterId(row.requested_by ?? null);
          if ('media_download_blocked' in row || 'media_download_blocked_for' in row) {
            setMediaDlBlocked(
              row.media_download_blocked === true ||
                (row.media_download_blocked_for ?? []).length > 0,
            );
          }
        },
      )
      .subscribe();
    // قناة «بيكتب» باسم ثابت مشتق من معرّف المحادثة (UUID غير قابل
    // للتخمين) — الاسم العشوائي لكل اشتراك كان بيخلي البث ما يوصلش
    // للطرف التاني أصلًا. بث لحظي بس، من غير أي كتابة في قاعدة البيانات.
    const typingChannel = supabase
      .channel(`typing-${conversationId}`)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const from = payload?.from as string | undefined;
        if (!from || from === activeIdentityId) return;
        // قبول الإشارة من الطرف الآخر بس لما يكون معروفًا
        if (otherIdRef.current && from !== otherIdRef.current) return;
        if (payload?.typing === false) {
          if (typingTimeout.current) clearTimeout(typingTimeout.current);
          setTyping(false);
          return;
        }
        setTyping(true);
        if (typingTimeout.current) clearTimeout(typingTimeout.current);
        // البث بيتجدد كل ٢.٥ ثانية؛ مهلة ٤.٥ تمنع الوميض لو إشارة
        // واحدة ضاعت، وسكوتها بعد كده = بطل يكتب فعلًا
        typingTimeout.current = setTimeout(() => setTyping(false), 4500);
      })
      .subscribe();
    channelRef.current = typingChannel;
    const rChannel = supabase.channel(
      `reactions-${conversationId}-${suffix}`,
    );
    const reactionUserIds = [
      ...new Set([activeIdentityId, otherId].filter(Boolean) as string[]),
    ];
    for (const reactionUserId of reactionUserIds) {
      rChannel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'message_reactions',
          filter: `user_id=eq.${reactionUserId}`,
        },
        async (payload) => {
          const row = (payload.new ?? payload.old) as {
            message_id?: string;
            user_id?: string;
            emoji?: string;
          };
          if (!row?.message_id) return;
          // تفاعل على رسالة مش محمّلة في الشات ده: تجاهل صامت،
          // بلا جلب ولا هدر شبكة/بطارية
          if (!messagesRef.current.some((m) => m.id === row.message_id)) return;
          // صدى تفاعلي أنا: المتفائل معروض أصلًا، وجلبة الصدى هي
          // اللي كانت بترجّع القديم فوق الجديد لو خلصت متأخرة.
          // المطابق للنية = مفيش جديد؛ والمختلف ولسه فيه كتابة
          // أحدث في الطريق = صدى أقدم، وتأكيد آخر كتابة هيزامن.
          // المختلف ومفيش كتابة معلّقة = تغيير من جهاز تاني،
          // فبيتزامن من الخادم بالحارس العادي.
          if (row.user_id === activeIdentityId) {
            const intent = reactionIntentRef.current.get(row.message_id);
            const echoed =
              payload.eventType === 'DELETE' ? null : (row.emoji ?? null);
            if (intent && intent.emoji === echoed) return;
            if (intent && reactionWritePendingRef.current.get(row.message_id))
              return;
          }
          // تفاعل الطرف التاني (أو جهازي التاني): مزامنة محروسة —
          // إزالة آخر تفاعل بترجع ملخص فاضي فالكبسولة تختفي،
          // وأي لقطة أقدم من آخر اختيار محلي بتترمي
          await refreshReactions(row.message_id);
        },
      );
    }
    rChannel.subscribe();
    return () => {
      // مغادرة الشات: إشارة وقوف صريحة قبل فك الاشتراك
      void typingChannel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: activeIdentityId, typing: false },
      });
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      setTyping(false);
      supabase.removeChannel(channel);
      supabase.removeChannel(typingChannel);
      supabase.removeChannel(rChannel);
      channelRef.current = null;
    };
  }, [conversationId, me, activeIdentityId, otherId, isMyIdentityId, loadStoryInfo, refreshReactions, t]);

  // ---------- دوال ثابتة (useCallback/useMemo) قبل الإرجاع المبكر —
  // عشان الكتابة ما تعيدش رسم كل فقاعة: صفوف القائمة memo والـ props
  // بتاعتها لازم تبقى ثابتة الهوية بين الريندرات ----------
  /** حفظ المسودة فورًا — بيلغي أي حفظ مؤجل (إيموجي سريع مثلًا) */
  const flushDraft = useCallback(() => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    if (conversationId && textRef.current.trim()) {
      void saveDraft(activeIdentityId, conversationId, textRef.current);
    }
  }, [conversationId, activeIdentityId]);

  /** نص مختصر لأي رسالة — بيُستخدم في الاقتباس وشريط الرد */
  const snippetFor = useCallback(
    (m: ReplyPreview | Message): string => {
      if (m.is_deleted) return t('chats.deleted');
      switch (m.type) {
        case 'voice':
          return t('chats.voiceNote');
        case 'image':
          return t('chats.photo');
        case 'video':
          return t('chats.video');
        case 'post':
          return t('chats.post');
        default:
          return m.body ?? '';
      }
    },
    [t],
  );

  /** أيقونة الاقتباس المرسومة حسب نوع الرسالة — بديل إيموجي المعاينة */
  const snippetIconFor = useCallback(
    (
      m: ReplyPreview | Message,
    ): 'mic-outline' | 'image-outline' | 'videocam-outline' | 'albums-outline' | null => {
      if (m.is_deleted) return null;
      switch (m.type) {
        case 'voice':
          return 'mic-outline';
        case 'image':
          return 'image-outline';
        case 'video':
          return 'videocam-outline';
        case 'post':
          return 'albums-outline';
        default:
          return null;
      }
    },
    [],
  );

  /** الاسم المعروض للطرف الآخر حسب إعدادات المشاركة. */
  const otherScopedName = useMemo(() => {
    if (!other) return '';
    return shownNameOf({
      share_info: other.display_name != null,
      display_name: other.display_name ?? other.shown_name,
      anonymous_alias: other.anonymous_alias ?? other.shown_name,
    });
  }, [other]);

  const nameFor = useCallback(
    (senderId: string): string =>
      isMyIdentityId(senderId) ? t('chat.youName') : otherScopedName,
    [isMyIdentityId, otherScopedName, t],
  );

  /**
   * ضغطة تفاعل (نص/صورة/فويس — نفس المسار): نفس الإيموجي = إزالة،
   * غيره = تبديل فوري، واحد لكل شخص. القرار بيتحسب من أحدث نية
   * محلية مش من حالة ريندر قديمة، والمتفائل بيظهر في نفس اللحظة،
   * والكتابة بقيمة مطلقة ومتسلسلة ورا كتابات نفس الرسالة بترتيب
   * الضغطات — فلا الخادم ولا العرض يرجعوا لاختيار أقدم.
   */
  const onReact = useCallback(
    (m: Message, emoji: string) => {
      if (!me) return;
      const intent = reactionIntentRef.current.get(m.id);
      const myCurrent = intent
        ? intent.emoji
        : (reactionsRef.current[m.id]?.find((r) => r.mine)?.emoji ?? null);
      const target = myCurrent === emoji ? null : emoji;
      reactionIntentRef.current.set(m.id, {
        emoji: target,
        seq: (intent?.seq ?? 0) + 1,
      });
      // تحديث متفائل فوري من أحدث ملخص معروف
      applyReactionSummary(
        m.id,
        withMyReaction(reactionsRef.current[m.id] ?? [], target),
      );
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      reactionWritePendingRef.current.set(
        m.id,
        (reactionWritePendingRef.current.get(m.id) ?? 0) + 1,
      );
      const prevChain =
        reactionWriteChainRef.current.get(m.id) ?? Promise.resolve();
      const run = prevChain.then(async () => {
        let ok = false;
        try {
          ok = await setMyReaction(m.id, activeIdentityId, target);
        } catch {
          ok = false;
        }
        // الكتابة خلصت: أي لقطة جلب بدأت قبل لحظة التثبيت دي بقت
        // قديمة حتى لو النية ما اتغيرتش — رفع التسلسل بيرميها
        const curIntent = reactionIntentRef.current.get(m.id);
        if (curIntent) {
          reactionIntentRef.current.set(m.id, {
            emoji: curIntent.emoji,
            seq: curIntent.seq + 1,
          });
        }
        const pendingLeft =
          (reactionWritePendingRef.current.get(m.id) ?? 1) - 1;
        if (pendingLeft > 0) {
          reactionWritePendingRef.current.set(m.id, pendingLeft);
          // فيه اختيار أحدث ورا الكتابة دي — تأكيده هو اللي هيزامن،
          // ومزامنة وسيطة هنا كانت ممكن تكتب فوق متفائله
          return;
        }
        reactionWritePendingRef.current.delete(m.id);
        // آخر كتابة: مزامنة واحدة محروسة مع حقيقة الخادم (تأكيد
        // النجاح وعدّ الطرف التاني، أو الرجوع لما في الخادم عند الفشل)
        const applied = await refreshReactions(m.id);
        if (!ok && !applied) {
          // الكتابة فشلت والمزامنة فشلت/اترمّت: رجّع مساهمتي لما
          // كانت عليه قبل الضغطة دي لو النية لسه هي نفس الاختيار —
          // المعروض ما يفضلش واعد بحاجة الخادم ما خدهاش
          const latest = reactionIntentRef.current.get(m.id);
          if (latest && latest.emoji === target) {
            reactionIntentRef.current.set(m.id, {
              emoji: myCurrent,
              seq: latest.seq + 1,
            });
            applyReactionSummary(
              m.id,
              withMyReaction(reactionsRef.current[m.id] ?? [], myCurrent),
            );
          }
        }
      });
      reactionWriteChainRef.current.set(
        m.id,
        run.catch(() => {}),
      );
    },
    [me, activeIdentityId, applyReactionSummary, refreshReactions],
  );

  const startReply = useCallback((m: Message) => {
    if (m.is_deleted) return;
    setReplyTo(m);
    setAttachOpen(false);
    Haptics.selectionAsync().catch(() => {});
    // الكيبورد يطلع فورًا مع الرد (سحب أو قائمة — القائمة بتتقفل
    // الأول عبر closeAction): تركيز قوي مشترك مع باقي أسطح الرد
    focusComposerInput(inputRef);
  }, []);

  /** تثبيت/إلغاء تثبيت رسالة — RPC هو المسار الوحيد لأن تريجر
   *  guard_message_update بيمنع التعديل المباشر على رسايل الغير */
  const togglePin = useCallback(
    async (m: Message) => {
      if (m.view_once) return; // مرة واحدة مبتتثبتش
      const next = !m.is_pinned;
      const { error } = await supabase.rpc('set_message_pinned', {
        p_message: m.id,
        p_pinned: next,
      });
      if (error) {
        appAlert(t('common.error'), t('misc.pinMessageFailed'));
        return;
      }
      // تحديث متفائل — الريلتايم (UPDATE) هيأكّده للطرفين
      setMessages((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, is_pinned: next } : x)),
      );
      setPinnedList((prev) =>
        next
          ? [m, ...prev.filter((x) => x.id !== m.id)].slice(0, 5)
          : prev.filter((x) => x.id !== m.id),
      );
    },
    [t],
  );

  /** مسح ملف مرة واحدة المحلي المؤقت بعد الإغلاق/الانتهاء */
  const deleteViewOnceTemp = useCallback((uri: string) => {
    if (Platform.OS === 'web') {
      if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
      return;
    }
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      // ملف كاش مؤقت — فشل مسحه مش بيوقف حاجة
    }
  }, []);

  const markViewOnceOpenedLocal = useCallback(
    (id: string, expired = false) => {
      const nowIso = new Date().toISOString();
      setMessages((prev) =>
        prev.map((x) =>
          x.id === id
            ? {
                ...x,
                media_path: null,
                viewed_at: expired ? x.viewed_at : (x.viewed_at ?? nowIso),
                view_once_expires_at: expired
                  ? (x.view_once_expires_at ?? nowIso)
                  : x.view_once_expires_at,
              }
            : x,
        ),
      );
    },
    [],
  );

  /** مسار مرة واحدة المرجع من الخادم لو تجهيز العرض فشل بعد الفتح —
   *  بيتحفظ للجلسة دي بس عشان المحاولة تاني من غير RPC جديد
   *  (الخادم هيقول already_viewed)، وبيتمسح من التخزين عند الإغلاق. */
  const viewOnceRetryRef = useRef(
    new Map<
      string,
      {
        status: 'opened';
        bucket: 'chat-media' | 'voice-notes' | null;
        mediaPath: string | null;
        thumbnailPath: string | null;
        type: Message['type'] | null;
      }
    >(),
  );

  /** فتح مرة واحدة (مستلم بس) — العقد الخادمي: RPC أولًا؛ أول فتح
   *  بيرجع المسار قبل المسح خادميًا فالعرض/التشغيل بيجهّز محليًا
   *  منه، وحذف التخزين (والمصغرة) بيحصل عند الإغلاق/الانتهاء.
   *  already_viewed/expired حالة نهائية بلا محتوى. */
  const openViewOnce = useCallback(
    async (m: Message) => {
      // الفيديو متوقف مؤقتًا: لا تفتح فيديو مرة واحدة أصلًا، عشان
      // ما يستهلكش الفتحة الوحيدة ولا يتمسح من غير ما يتشاف.
      if (m.type === 'video') return;
      if (!m.view_once || isMyIdentityId(m.sender_id)) return;
      if (viewOnceBusyId) return;
      const retry = viewOnceRetryRef.current.get(m.id);
      if (m.viewed_at && !retry) return;
      setViewOnceBusyId(m.id);
      let localUri: string | null = null;
      try {
        const opened = retry ?? (await markViewOnceViewed(m.id));
        if (opened.status === 'already_viewed') {
          markViewOnceOpenedLocal(m.id);
          return;
        }
        if (opened.status === 'expired') {
          markViewOnceOpenedLocal(m.id, true);
          return;
        }
        if (opened.status !== 'opened' || !opened.mediaPath) {
          throw new Error('rpc failed');
        }
        const storage = {
          bucket: opened.bucket,
          mediaPath: opened.mediaPath,
          thumbnailPath: opened.thumbnailPath,
        };
        // من هنا الرسالة اتفتحت خادميًا — احفظ المسار لمحاولة تجهيز
        // تانية لو التنزيل فشل، بدل ما المحتوى يضيع والتخزين يفضل
        viewOnceRetryRef.current.set(m.id, { status: 'opened', ...storage, type: opened.type });
        setViewOnceRetryIds((prev) => (prev.includes(m.id) ? prev : [...prev, m.id]));
        // مشفرة: الفك محليًا بمفتاح الظرف، والملف المقفول عمره
        // ما يتعرض. عادية (جسر): المسار الحالي زي ما هو.
        if (m.enc_version === 3) {
          localUri = await resolveEncryptedMediaUri(activeIdentityId, {
            ...m,
            media_path: opened.mediaPath,
          });
        }
        const signed = localUri
          ? null
          : await mediaSignedUrl(
              opened.bucket ?? (m.type === 'voice' ? 'voice-notes' : 'chat-media'),
              opened.mediaPath,
            );
        if (signed) {
          if (Platform.OS === 'web') {
            const res = await fetch(signed);
            if (res.ok) localUri = URL.createObjectURL(await res.blob());
          } else {
            const ext = m.type === 'voice' ? 'm4a' : 'jpg';
            const dest = new File(
              Paths.cache,
              `${VIEW_ONCE_CACHE_PREFIX}${m.id}.${ext}`,
            );
            const downloaded = await File.downloadFileAsync(signed, dest, {
              idempotent: true,
            });
            localUri = downloaded.uri;
            // سقف/انتهاء عند الإنشاء: ملف مؤقت حساس، فالقديم
            // (فتحة اتقفل التطبيق في نصها مثلًا) ما يتراكمش —
            // أقصى ٤ ملفات/٣٢MB ويوم واحد، والحالي محمي.
            pruneCacheFiles(VIEW_ONCE_CACHE_PREFIX, {
              maxFiles: 4,
              maxBytes: 32 * 1024 * 1024,
              maxAgeMs: 24 * 60 * 60 * 1000,
              keepUri: downloaded.uri,
            });
          }
        }
        if (!localUri) throw new Error('prepare failed');
        if (m.type === 'voice') {
          setVoiceOnceSession({ messageId: m.id, uri: localUri, storage });
        } else {
          setViewOnceViewer({ message: m, uri: localUri, storage });
        }
      } catch {
        if (localUri) deleteViewOnceTemp(localUri);
        appAlert(t('common.error'), t('chat.viewOnceFailed'));
      } finally {
        setViewOnceBusyId(null);
      }
    },
    [
      activeIdentityId,
      deleteViewOnceTemp,
      isMyIdentityId,
      markViewOnceOpenedLocal,
      t,
      viewOnceBusyId,
    ],
  );

  /** إغلاق عارض الصورة: مسح المحلي المؤقت + حذف التخزين والمصغرة
   *  + «تم الفتح» باهتة وما تتفتحش تاني */
  const closeViewOnceViewer = useCallback(() => {
    if (!viewOnceViewer) return;
    deleteViewOnceTemp(viewOnceViewer.uri);
    void deleteViewOnceStorage(viewOnceViewer.storage);
    viewOnceRetryRef.current.delete(viewOnceViewer.message.id);
    setViewOnceRetryIds((prev) => prev.filter((x) => x !== viewOnceViewer.message.id));
    markViewOnceOpenedLocal(viewOnceViewer.message.id);
    setViewOnceViewer(null);
  }, [deleteViewOnceTemp, markViewOnceOpenedLocal, viewOnceViewer]);

  /** انتهاء الفويس: نفس الإغلاق — حذف التخزين والمصغرة و«تم الفتح» */
  const finishVoiceOnce = useCallback(
    (m: Message) => {
      setVoiceOnceSession((cur) => {
        if (cur?.messageId === m.id) {
          deleteViewOnceTemp(cur.uri);
          void deleteViewOnceStorage(cur.storage);
          viewOnceRetryRef.current.delete(m.id);
          setViewOnceRetryIds((prev) => prev.filter((x) => x !== m.id));
          return null;
        }
        return cur;
      });
      markViewOnceOpenedLocal(m.id);
    },
    [deleteViewOnceTemp, markViewOnceOpenedLocal],
  );

  // الخروج من الشات أثناء عرض/تشغيل مرة واحدة = إغلاق: حذف التخزين
  const viewOnceCleanupRef = useRef({ viewer: viewOnceViewer, voice: voiceOnceSession });
  useEffect(() => {
    viewOnceCleanupRef.current = { viewer: viewOnceViewer, voice: voiceOnceSession };
  }, [viewOnceViewer, voiceOnceSession]);
  useEffect(
    () => () => {
      const { viewer, voice } = viewOnceCleanupRef.current;
      // الملف المحلي المؤقت يتمسح مع التخزين — الخروج من الشات
      // أثناء العرض ما يسيبش بايتات مرة-واحدة في الكاش
      if (viewer) {
        deleteViewOnceTemp(viewer.uri);
        void deleteViewOnceStorage(viewer.storage);
      }
      if (voice) {
        deleteViewOnceTemp(voice.uri);
        void deleteViewOnceStorage(voice.storage);
      }
    },
    [deleteViewOnceTemp],
  );

  const openAction = useCallback(
    (m: Message, mode: 'menu' | 'reactions', rect?: BubbleRect, extras?: BubbleExtras) => {
      if (m.is_deleted && mode === 'reactions') return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setActionRect(rect ?? null);
      setActionExtras(extras ?? null);
      setActionMode(mode);
      setActionMsg(m);
      liftAnim.setValue(0);
      Animated.timing(liftAnim, {
        toValue: 1,
        duration: 340,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [liftAnim],
  );
  const onLongPress = useCallback(
    (m: Message, rect?: BubbleRect, extras?: BubbleExtras) =>
      openAction(m, 'menu', rect, extras),
    [openAction],
  );
  /** ضغطتين على الرسالة / دوس كبسولة التفاعل: شريط الرموز بس —
   *  تفاعل واحد لكل شخص، رمز مختلف يبدّله ونفس الرمز يلغيه */
  const onReactionPicker = useCallback(
    (m: Message, rect?: BubbleRect, extras?: BubbleExtras) =>
      openAction(m, 'reactions', rect, extras),
    [openAction],
  );

  /** فاصل التاريخ: "اليوم" أو التاريخ — يظهر فوق أول رسالة في اليوم */
  const dayKey = useCallback((iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }, []);
  const dayLabel = useCallback(
    (iso: string) => {
      if (dayKey(iso) === dayKey(new Date().toISOString())) return t('chat.today');
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      if (dayKey(iso) === dayKey(yesterday.toISOString())) return t('chat.yesterday');
      // تاريخ بأرقام لاتينية وبلا ثوانٍ — مش ar-EG (أرقام عربية مشرقية)
      return formatTimeAr(iso, 'date');
    },
    [dayKey, t],
  );

  const handleMediaPress = useCallback(
    (url: string, kind: 'image' | 'video') => {
      if (kind === 'video') return;
      router.push({
        pathname: '/media-viewer',
        // منع التحميل مفعّل في الشات — العارض يعرض من غير تحميل
        params: { url, type: kind, downloadable: mediaDlBlocked ? '0' : '1' },
      });
    },
    [mediaDlBlocked],
  );
  const handleLoadMedia = useCallback(
    (id: string) => setLoadedIds((prev) => ({ ...prev, [id]: true })),
    [],
  );

  /** القائمة: المعلّقة (الأحدث) أولًا ثم الرسائل — المعلقة باينة
   *  بعلامة ساعة. فلتر الحساب هنا كمان (مش بس عند التحميل): تبديل
   *  حساب والشاشة مركّبة ما يعرضش فقاعة معلّقة بتاعة السابق. */
  const listData = useMemo<(Message | OutboxItem)[]>(
    () => [
      ...pending.filter((i) => i.senderId === activeIdentityId),
      ...messages,
    ],
    [pending, messages, activeIdentityId],
  );

  /** سلاسل الفويس المتصلة بس (بند 14): لكل فويس قابل للتشغيل، اللي
   *  بعده زمنيًا مباشرة لو فويس قابل للتشغيل هو كمان — أي رسالة
   *  بينهما (نص/صورة/كارت/محذوفة/مرة واحدة) تقطع
   *  السلسلة فمفيش تشغيل تلقائي. messages مترتبة الأحدث أولًا،
   *  فاللي بعد الرسالة زمنيًا هو اللي قبلها في المصفوفة. */
  const voiceChainNext = useMemo(() => {
    const playable = (m: Message) =>
      m.type === 'voice' && !m.is_deleted && !m.view_once;
    const map = new Map<string, string | null>();
    messages.forEach((m, i) => {
      if (!playable(m)) return;
      const next = i > 0 ? messages[i - 1] : null;
      map.set(m.id, next && playable(next) ? next.id : null);
    });
    return map;
  }, [messages]);

  /** تسجيل السلاسل ومصادر الفويس في المشغّل المشترك — عشان اللي
   *  بعده في السلسلة يتحمّل ويشتغل حتى لو فقاعته مش معروضة،
   *  ورسالة جديدة توصل أثناء التشغيل تقطع/تكمل السلسلة بمكانها. */
  useEffect(() => {
    registerVoiceChain(voiceChainNext);
    for (const m of messages) {
      if (voiceChainNext.has(m.id)) {
        registerVoiceSource(
          m.id,
          'voice-notes',
          m.media_path,
          m.enc_version === 3 && m.client_id && activeIdentityId
            ? { accountId: activeIdentityId, clientId: m.client_id }
            : null,
        );
      }
    }
  }, [voiceChainNext, messages, activeIdentityId]);

  /** دمج رسائل جديدة في المعروض: بلا تكرار ومرتبة الأحدث أولًا
   *  (نافذة قديمة من بحث الخادم بتندمج في مكانها الزمني الصح) */
  const mergeIntoMessages = useCallback((incoming: Message[]) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const have = new Set(prev.map((m) => m.id));
      const fresh = incoming.filter((m) => !have.has(m.id));
      if (!fresh.length) return prev;
      return pruneLoadedMessages(
        [...prev, ...fresh].sort((a, b) =>
          b.created_at.localeCompare(a.created_at),
        ),
      );
    });
  }, []);

  /** ملء فجوة التاريخ في الخلفية بعد النطّ لنافذة قديمة: دفعات
   *  أقدم من أقدم محمّل قبل النطّ لحد ما نوصل لأعلى النافذة،
   *  فالسكرول بين النافذة وباقي المحادثة ما يعدّيش على فراغ.
   *  صامت تمامًا وبيقف مع تبديل المحادثة. */
  const fillHistoryGap = useCallback(
    async (fromIso: string, untilIso: string) => {
      if (gapFillRef.current || !conversationId) return;
      gapFillRef.current = true;
      const conv = conversationId;
      try {
        let cursor = fromIso;
        for (let batch = 0; batch < 50 && cursor > untilIso; batch++) {
          if (conversationIdRef.current !== conv) return;
          const older = await fetchMessagesBefore(conv, cursor, activeIdentityId);
          if (!older.length) return;
          mergeIntoMessages(
            older.filter((m) => !hiddenIdsRef.current.has(m.id)),
          );
          cursor = older[older.length - 1].created_at;
        }
      } catch {
        // فشل عابر: الفجوة بتفضل لحد الدخول الجاي، بلا أي إزعاج
      } finally {
        gapFillRef.current = false;
      }
    },
    [conversationId, activeIdentityId, mergeIntoMessages],
  );

  /** النطّ لرسالة (اقتباس/مثبتة/مطابقة بحث) + وميض ذهبي. مطابقة
   *  بحث معروفة وأقدم من المحمّل: بنجيب نافذتها من الخادم على
   *  طول ونملأ الفجوة في الخلفية. غير كده دفعات أقدم (١٠ كحد
   *  أقصى) زي ما كان. */
  const jumpToMessage = useCallback(
    async (id: string, known?: Message | null) => {
      // تجمّع محلي بنفس ترتيب listData (معلّقة الحساب الحالي أولًا
      // ثم الرسايل الأحدث أولًا) عشان فهرس النطّ يطابق المعروض
      let pool: (Message | OutboxItem)[] = [
        ...pending.filter((i) => i.senderId === activeIdentityId),
        ...messages,
      ];
      const findIdx = () =>
        pool.findIndex((x) => !('localId' in x) && x.id === id);
      let idx = findIdx();
      let tries = 0;
      if (idx === -1 && known && conversationId) {
        // مطابقة بحث أقدم من النافذة المحمّلة: نافذة حوالينها من
        // الخادم بدل تحميل كل التاريخ اللي بينها وبين المعروض
        let windowMsgs: Message[] | null = null;
        for (let attempt = 0; attempt < 2 && !windowMsgs; attempt++) {
          try {
            windowMsgs = await fetchMessagesAround(
              conversationId,
              known.created_at,
              activeIdentityId,
            );
          } catch {
            // إعادة تلقائية صامتة مرة، بلا تنبيه للمستخدم
          }
        }
        if (!windowMsgs) return;
        const visibleWindow = windowMsgs.filter(
          (m) => !hiddenIdsRef.current.has(m.id),
        );
        const prevOldest = messages[messages.length - 1]?.created_at ?? null;
        mergeIntoMessages(visibleWindow);
        const merged = [...messagesRef.current, ...visibleWindow]
          .filter(
            (m, i, arr) => arr.findIndex((x) => x.id === m.id) === i,
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        pool = [
          ...pending.filter((i) => i.senderId === activeIdentityId),
          ...merged,
        ];
        idx = findIdx();
        tries = 1;
        // فجوة بين أعلى النافذة وأقدم ما كان محمّلًا: تتملأ خلفيًا
        const windowTop = visibleWindow[0]?.created_at ?? null;
        if (prevOldest && windowTop && windowTop < prevOldest) {
          void fillHistoryGap(prevOldest, windowTop);
        }
      }
      while (idx === -1 && tries < 10) {
        const real = pool.filter((x): x is Message => !('localId' in x));
        const oldest = real[real.length - 1];
        if (!oldest || !conversationId) break;
        let older: Message[];
        try {
          older = await fetchMessagesBefore(
            conversationId,
            oldest.created_at,
            activeIdentityId,
          );
        } catch {
          // إعادة تلقائية صامتة مرة، بلا تنبيه للمستخدم
          try {
            older = await fetchMessagesBefore(
              conversationId,
              oldest.created_at,
              activeIdentityId,
            );
          } catch {
            return;
          }
        }
        const visible = older.filter((m) => !hiddenIdsRef.current.has(m.id));
        if (!visible.length) break;
        pool = [...pool, ...visible];
        setMessages((prev) => {
          const have = new Set(prev.map((m) => m.id));
          return pruneLoadedMessages([...prev, ...visible.filter((m) => !have.has(m.id))]);
        });
        idx = findIdx();
        tries += 1;
      }
      // مش موجودة في كل التاريخ المحمّل: خروج صامت بلا تنبيه
      if (idx === -1) return;
      // استنّا رندر واحد لو حمّلنا دفعات أقدم قبل ما ننطّ
      if (tries > 0) await new Promise((r) => setTimeout(r, 150));
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      setHighlightId(id);
      highlightTimerRef.current = setTimeout(() => setHighlightId(null), 1600);
      listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
    },
    [pending, messages, conversationId, activeIdentityId, mergeIntoMessages, fillHistoryGap],
  );

  /** تحميل الأقدم تلقائيًا عند السكرول لفوق: صامت، بلا زر وبلا
   *  تنبيه، وبيقف لوحده عند أول المحادثة. */
  const loadOlder = useCallback(async () => {
    if (olderLoadingRef.current || olderEndedRef.current || !conversationId) return;
    const oldest = messagesRef.current[messagesRef.current.length - 1];
    if (!oldest) return;
    olderLoadingRef.current = true;
    try {
      const older = await fetchMessagesBefore(
        conversationId,
        oldest.created_at,
        activeIdentityId,
      );
      const visible = older.filter((m) => !hiddenIdsRef.current.has(m.id));
      if (!older.length) olderEndedRef.current = true;
      if (visible.length) {
        setMessages((prev) => {
          const have = new Set(prev.map((m) => m.id));
          return pruneLoadedMessages([...prev, ...visible.filter((m) => !have.has(m.id))]);
        });
      }
    } catch {
      // فشل عابر: المحاولة الجاية مع السكرول، بلا أي إزعاج
    } finally {
      olderLoadingRef.current = false;
    }
  }, [conversationId, activeIdentityId]);

  /** شريط الرسايل المثبتة: دمج المثبتات المجلبة عند الفتح مع المثبتات
   *  في النافذة المحمّلة — إلغاء التثبيت (من أي طرف) بيشيل من البار
   *  لأن messages بتتحدّث بالريلتايم */
  const pinnedBar = useMemo(() => {
    const map = new Map<string, Message>();
    for (const m of pinnedList) if (!m.view_once) map.set(m.id, m);
    for (const m of messages) {
      if (m.is_pinned && !m.view_once) map.set(m.id, m);
      else map.delete(m.id);
    }
    return [...map.values()]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 5);
  }, [pinnedList, messages]);

  /** بحث الخادم في كل تاريخ المحادثة — حرفين على الأقل عشان
   *  كل ضغطة ما تضربش استعلام احتواء على التاريخ كله. الفشل
   *  صامت: المطابقات المحلية بتفضل شغالة لوحدها. */
  const runServerSearch = useCallback(
    async (raw: string): Promise<Message[]> => {
      const q = raw.trim();
      if (!conversationId || q.length < 2) return [];
      const seq = ++searchSeqRef.current;
      setSearchingServer(true);
      try {
        const found = await searchMessagesInConversation(
          conversationId,
          q,
          activeIdentityId,
        );
        if (seq === searchSeqRef.current) {
          setServerMatches({
            query: q,
            matches: found.filter((m) => !hiddenIdsRef.current.has(m.id)),
          });
        }
        return found;
      } catch {
        if (seq === searchSeqRef.current) {
          setServerMatches({ query: q, matches: [] });
        }
        return [];
      } finally {
        if (seq === searchSeqRef.current) setSearchingServer(false);
      }
    },
    [conversationId, activeIdentityId],
  );

  // بحث الخادم مؤجل ٣٥٠ms بعد آخر حرف — المحلي بيظهر فورًا
  // أثناء الكتابة والقديم بييجي فوقه أول ما يوصل
  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    // أقل من حرفين: محلي بس — نتيجة خادم قديمة بتتجاهل في الدمج
    // عشان استعلامها ما بيطابقش النص الحالي
    if (q.length < 2) return;
    const timer = setTimeout(() => void runServerSearch(q), 350);
    return () => clearTimeout(timer);
  }, [searchOpen, searchQuery, runServerSearch]);

  /** نتائج البحث: محلية (من المحمّل، شاملة المفكوك محليًا) +
   *  خادمية (كل التاريخ) مدموجة بلا تكرار — الأقدم أولًا. */
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const byId = new Map<string, Message>();
    if (serverMatches && serverMatches.query.toLowerCase() === q) {
      for (const m of serverMatches.matches) {
        if (messageMatchesQuery(m, q)) byId.set(m.id, m);
      }
    }
    for (const m of messages) {
      if (!byId.has(m.id) && messageMatchesQuery(m, q)) byId.set(m.id, m);
    }
    return [...byId.values()].sort((a, b) =>
      a.created_at.localeCompare(b.created_at),
    );
  }, [searchQuery, messages, serverMatches]);

  const goToSearchMatch = useCallback(
    (idx: number) => {
      if (!searchMatches.length) return;
      const n = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setSearchIdx(n);
      void jumpToMessage(searchMatches[n].id, searchMatches[n]);
    },
    [searchMatches, jumpToMessage],
  );

  /** مسح بحث الشات فوري: النص والنتائج الخادمية والعدّاد */
  const clearChatSearch = useCallback(() => {
    searchSeqRef.current++;
    setSearchQuery('');
    setSearchIdx(0);
    setServerMatches(null);
    setSearchingServer(false);
  }, []);

  /** زر بحث الكيبورد: بحث خادمي فوري (بلا انتظار التأجيل) وبعدين
   *  نطّ للمطابقة الحالية — الزر بيشتغل حتى قبل ما النتائج توصل */
  const submitChatSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q) return;
    Keyboard.dismiss();
    let matches = searchMatches;
    if (q.length >= 2 && serverMatches?.query !== q) {
      const found = await runServerSearch(q);
      const qLower = q.toLowerCase();
      const byId = new Map<string, Message>();
      for (const m of found) {
        if (!hiddenIdsRef.current.has(m.id) && messageMatchesQuery(m, qLower)) {
          byId.set(m.id, m);
        }
      }
      for (const m of messagesRef.current) {
        if (!byId.has(m.id) && messageMatchesQuery(m, qLower)) byId.set(m.id, m);
      }
      matches = [...byId.values()].sort((a, b) =>
        a.created_at.localeCompare(b.created_at),
      );
    }
    if (!matches.length) return;
    const n = Math.min(searchIdx, matches.length - 1);
    setSearchIdx(n);
    void jumpToMessage(matches[n].id, matches[n]);
  }, [searchQuery, searchMatches, searchIdx, serverMatches, runServerSearch, jumpToMessage]);

  // الوقوف عند فاصل غير المقروء عند الدخول (زي واتساب) — مرة
  // واحدة، وبس لو الرسايل الجديدة أكتر من اللي الشاشة تشيله
  useEffect(() => {
    if (!unreadMark || !conversationId) return;
    if (unreadScrolledRef.current === conversationId) return;
    const idx = listData.findIndex(
      (m) => !('localId' in m) && m.id === unreadMark.firstId,
    );
    if (idx < 8) return;
    unreadScrolledRef.current = conversationId;
    const timer = setTimeout(() => {
      listRef.current?.scrollToIndex({
        index: idx,
        animated: false,
        viewPosition: 0.85,
      });
    }, 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- مرة واحدة عند ظهور الفاصل
  }, [unreadMark, conversationId]);

  /** صف القائمة — ثابت الهوية إلا لما تتغير بياناته (عشان memo الفقاعات
   *  يشتغل: الكتابة بتغيّر النص بس فالفقاعات ما بتترسمش من تاني) */
  const renderItem = useCallback(
    ({ item, index }: { item: Message | OutboxItem; index: number }) => {
      // رسالة معلّقة (أوفلاين) — فقاعة شفافة بعلامة ساعة
      if ('localId' in item) {
        // معلّقة أول رسالة في يومها (مثلًا بعد نص الليل أوفلاين):
        // فاصل اليوم فوقها زي أي رسالة — بعدها في JSX عشان inverted
        const nextItem = listData[index + 1];
        const nextIso = !nextItem
          ? null
          : 'localId' in nextItem
            ? new Date(nextItem.createdAt).toISOString()
            : nextItem.created_at;
        const itemIso = new Date(item.createdAt).toISOString();
        const showPendingDay = !nextIso || dayKey(nextIso) !== dayKey(itemIso);
        // نفس مسافات الرسايل العادية: المعلّقة دايمًا مني، فلو اللي
        // قبلها مني (أو معلّقة زيها) مسافة مجموعة، وغير كده مسافة كاملة
        const pendingSame =
          !!nextItem && ('localId' in nextItem || isMyIdentityId(nextItem.sender_id));
        // الصورة محتاجة هوا أكتر حواليها من النص (Alex): جنب صورة
        // المسافة أكبر سنة حتى لو نفس الشخص، وثابتة في كل الحالات
        const pendingMedia =
          item.type === 'image' ||
          item.type === 'video' ||
          item.type === 'voice' ||
          (!!nextItem &&
            (nextItem.type === 'image' || nextItem.type === 'video' || nextItem.type === 'voice'));
        const pendingGap = pendingMedia ? (pendingSame ? 6 : 12) : pendingSame ? 3 : 10;
        return (
          <>
            <PendingBubble item={item} onRetry={retryPending} gap={pendingGap} />
            {showPendingDay ? (
              <View style={styles.datePill}>
                <Text style={styles.datePillText}>{dayLabel(itemIso)}</Text>
              </View>
            ) : null}
          </>
        );
      }
      const mine = isMyIdentityId(item.sender_id);
      // فاصل التاريخ فوق أول رسالة في اليوم (الأقدم في المجموعة)
      const next = listData[index + 1];
      const showDay =
        !next || 'localId' in next || 'uploadId' in next || dayKey(next.created_at) !== dayKey(item.created_at);
      // مسافة أصغر بين رسائل نفس الشخص المتتالية
      const nextMine =
        !!next && !('localId' in next) && !('uploadId' in next) && next.sender_id === item.sender_id;
      // مقاسات مريحة (Alex 2027-01-02): مجموعة نفس الشخص 2،
      // وتبديل الشخص 9 — وجنب صورة/فيديو هوا أكتر سنة: 8 لنفس
      // الشخص و12 لتبديله، عشان الصورة ما تلزقش في الفقاعة اللي جنبها
      const mediaAdjacent =
        item.type === 'image' ||
        item.type === 'video' ||
        item.type === 'voice' ||
        (!!next && !('localId' in next) && !('uploadId' in next) &&
          (next.type === 'image' || next.type === 'video' || next.type === 'voice'));
      const gap = mediaAdjacent ? (nextMine ? 6 : 12) : nextMine ? 3 : 10;
      // لا صورة جنب الرسائل (قرار Alex 2026-12-15) — الفقاعات بهامش
      // ثابت من حافة القائمة زي واتساب، بلا عمود محجوز فاضي.
      const bubble = (
        <MessageBubble
          m={item}
          mine={mine}
          myId={activeIdentityId}
          story={item.story_id ? storyMap[item.story_id] : undefined}
          replyName={item.reply_preview ? nameFor(item.reply_preview.sender_id) : undefined}
          replySnippet={item.reply_preview ? snippetFor(item.reply_preview) : undefined}
          replyIcon={item.reply_preview ? snippetIconFor(item.reply_preview) : null}
          reactions={reactions[item.id] ?? EMPTY_REACTIONS}
          onMediaPress={handleMediaPress}
          onLongPress={onLongPress}
          onReactionPicker={onReactionPicker}
          onQuotePress={jumpToMessage}
          highlighted={highlightId === item.id}
          dataSaver={dataSaver}
          receiptsOn={receiptsOn}
          forceLoad={!!loadedIds[item.id]}
          onLoadMedia={handleLoadMedia}
          nextVoiceId={voiceChainNext.get(item.id) ?? null}
          senderAvatarUri={mine ? myAvatar : otherAvatar}
          senderName={
            mine
              ? me
                ? shownNameOf(me)
                : undefined
              : otherScopedName || undefined
          }
          nowMs={nowMs}
          onViewOncePress={openViewOnce}
          viewOnceUri={
            voiceOnceSession?.messageId === item.id ? voiceOnceSession.uri : null
          }
          viewOnceBusy={viewOnceBusyId === item.id}
          viewOnceCanRetry={viewOnceRetryIds.includes(item.id)}
          onViewOnceVoiceFinished={finishVoiceOnce}
        />
      );
      const pill = showDay ? (
        <View style={styles.datePill}>
          <Text style={styles.datePillText}>{dayLabel(item.created_at)}</Text>
        </View>
      ) : null;
      // فاصل غير المقروء فوق أول رسالة ما اتقرتش — بعد الفقاعة في
      // JSX عشان inverted، وقبل كبسولة اليوم عشان اليوم يفضل فوقه
      const unreadPill =
        unreadMark && item.id === unreadMark.firstId ? (
          <View style={styles.unreadPill}>
            <Text style={styles.unreadPillText}>
              {unreadMark.count > 1
                ? t('chat.unreadMessages', { count: unreadMark.count })
                : t('chat.unreadMessage')}
            </Text>
          </View>
        ) : null;
      // القائمة inverted: ترتيب الإخوات جوه الخلية بيبان معكوس
      // بصريًا، فالفاصل بيترسم بعد الفقاعة عشان يظهر فوقها
      // (قبل أول رسالة في اليوم) — إصلاح لقطة Alex 2027-01-01
      if (item.is_deleted) {
        return (
          <>
            <View
              style={{
                alignSelf: mine ? 'flex-end' : 'flex-start',
                maxWidth: '80%',
                marginBottom: gap,
              }}>
              {bubble}
            </View>
            {unreadPill}
            {pill}
          </>
        );
      }
      return (
        <>
          <Swipeable
            ref={(r) => {
              if (r) swipeRefs.current.set(item.id, r);
              else swipeRefs.current.delete(item.id);
            }}
            friction={2}
            leftThreshold={36}
            rightThreshold={36}
            overshootLeft={false}
            overshootRight={false}
            containerStyle={{
              alignSelf: mine ? 'flex-end' : 'flex-start',
              maxWidth: '80%',
              marginBottom: gap,
            }}
            renderLeftActions={(progress) => (
              <SwipeReplyArrow progress={progress} icon={isRTL ? 'arrow-redo-outline' : 'arrow-undo-outline'} style={styles.replyAction} />
            )}
            renderRightActions={(progress) => (
              <SwipeReplyArrow progress={progress} icon={isRTL ? 'arrow-undo-outline' : 'arrow-redo-outline'} style={styles.replyAction} />
            )}
            onSwipeableOpen={() => {
              startReply(item);
              swipeRefs.current.get(item.id)?.close();
            }}>
            {bubble}
          </Swipeable>
          {unreadPill}
          {pill}
        </>
      );
    },
    [
      listData,
      unreadMark,
      t,
      reactions,
      storyMap,
      dataSaver,
      receiptsOn,
      loadedIds,
      isMyIdentityId,
      activeIdentityId,
      voiceChainNext,
      nameFor,
      snippetFor,
      snippetIconFor,
      retryPending,
      onLongPress,
      onReactionPicker,
      handleMediaPress,
      handleLoadMedia,
      startReply,
      jumpToMessage,
      highlightId,
      dayKey,
      dayLabel,
      styles,
      isRTL,
      myAvatar,
      otherAvatar,
      otherScopedName,
      me,
      nowMs,
      openViewOnce,
      voiceOnceSession,
      viewOnceBusyId,
      viewOnceRetryIds,
      finishVoiceOnce,
    ],
  );

  /** الشات اللي الإرسال يروح له — الشات المفتوح نفسه. */
  const resolveSendTarget = useCallback(async (): Promise<string> => {
    return conversationId;
  }, [conversationId]);

  if (!me || !conversationId) return <View style={styles.root} />;

  /** كتابة: تحديث النص + حفظ مسودة مؤجل + بث «بيكتب» مثبّتًا كل ٢.٥ ثانية */
  const onType = (v: string) => {
    setText(v);
    textRef.current = v;
    // مسودة: بتتحفظ بعد 500ms من التوقف عن الكتابة مش مع كل حرف
    // (حفظ AsyncStorage مع كل حرف هو اللي بيهنّج المسح السريع)
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      if (conversationId) void saveDraft(activeIdentityId, conversationId, textRef.current);
    }, 500);
    if (!v.trim()) {
      // مسح النص كله = وقوف فوري عند الطرف التاني
      if (lastTypingSent.current) {
        lastTypingSent.current = 0;
        channelRef.current?.send({
          type: 'broadcast',
          event: 'typing',
          payload: { from: activeIdentityId, typing: false },
        });
      }
    } else if (Date.now() - lastTypingSent.current > 2000) {
      lastTypingSent.current = Date.now();
      channelRef.current?.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: activeIdentityId, typing: true },
      });
    }
  };

  /** تحرير رسالة: النص يروح للمسودة والتحرير يتلغي */
  const onTypeEdit = (v: string) => {
    setEditText(v);
  };

  /** إرسال نص — clearComposer بيمسح صندوق الكتابة والمسودة (إرسال عادي)،
   *  ولو false بيسيب اللي مكتوب زي ما هو (إيموجي سريع) */
  const sendTextBody = async (body: string, clearComposer: boolean) => {
    if (!body.trim() || !canSendText) return;
    const replyId = replyTo?.id ?? null;
    if (clearComposer) {
      // النص بيتبعت — مفيش مسودة تحفظها: ألغي أي حفظ مؤجل
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      setText('');
      textRef.current = '';
      // الإرسال = وقوف الكتابة عند الطرف التاني فورًا
      lastTypingSent.current = 0;
      channelRef.current?.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: activeIdentityId, typing: false },
      });
    } else {
      // إيموجي سريع — اللي مكتوب بيفضل: احفظ المسودة فورًا
      flushDraft();
    }
    const targetId = await resolveSendTarget();
    // ظهور فوري + إرسال خلفية: الرسالة تدخل الطابور وتظهر
    // كفقاعة معلّقة لحظيًا، والإرسال الفعلي في الخلفية —
    // أونلاين أو أوفلاين بنفس المسار، فمفيش انتظار خادم قبل
    // الظهور ومفيش حظر لرسالة تانية وراها، وإعادة الإرسال عند
    // رجوع النت/حد السرعة من بنية الطابور الحالية.
    const item = await enqueueOutbox({
      conversationId: targetId,
      senderId: activeIdentityId,
      type: 'text',
      body,
      replyToId: replyId,
    });
    setPending((prev) => [item, ...prev]);
    setReplyTo(null);
    if (clearComposer) await clearDraft(activeIdentityId, conversationId);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    void flushOutbox();
  };

  const onSendText = () => {
    setAttachOpen(false);
    void sendTextBody(text, true);
  };

  /** بدء تحرير رسالة نصية خاصة بي (خلال 15 دقيقة من الإرسال) */
  const startEdit = (m: Message) => {
    // الرسائل المشفرة ما بتتعدلش — التعديل كان هيكتب النص عادي
    if (m.type !== 'text' || m.is_deleted || m.enc_version === 3)
      return;
    // بعد 15 دقيقة الزر مختفي أصلًا — الرفض هنا صامت احتياطيًا
    if (Date.now() - new Date(m.created_at).getTime() > EDIT_WINDOW_MS)
      return;
    setEditing(m);
    setEditText(m.body ?? '');
    focusComposerInput(inputRef);
  };

  const saveEdit = async () => {
    if (!editing || !editText.trim() || editSavingRef.current) return;
    const target = editing;
    const body = editText.trim();
    editSavingRef.current = true;
    let ok = false;
    try {
      ok = await editMessage(target.id, body, target.created_at);
    } catch {
      ok = false;
    } finally {
      editSavingRef.current = false;
    }
    if (!ok) {
      // وضع التعديل والنص يفضلوا زي ما هم — كانوا بيتمسحوا قبل
      // الحفظ فالنص المعدّل يضيع لو فشل.
      appAlert(t('common.error'), t('misc.editMessageFailed'));
      return;
    }
    setEditing(null);
    setEditText('');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMessages((prev) =>
      prev.map((x) =>
        x.id === target.id
          ? { ...x, body, edited_at: new Date().toISOString() }
          : x,
      ),
    );
  };

  /** إرسال وسائط: أوفلاين بيتخزن في القائمة، ومتصل بيرفع على طول */
  const sendPickedMedia = async (
    asset: { uri: string },
    isVideo: boolean,
    viewOnce = false,
  ): Promise<boolean> => {
    if (isVideo) return false;
    if (!canSendText || textOnly) return false;
    const replyId = replyTo?.id ?? null;
    const targetId = await resolveSendTarget();
    // مرة واحدة مبتتخزنش أوفلاين — المعاينة بتفضل مفتوحة للمحاولة تاني
    if (!online && viewOnce) {
      appAlert(t('common.error'), t('chat.offlineNotice'));
      return false;
    }
    if (!viewOnce) {
      // ظهور فوري + رفع خلفية: الصورة نفسها بتظهر لحظيًا من
      // الملف المحلي كفقاعة معلّقة، والرفع/الإرسال في الخلفية
      // من الطابور — أونلاين أو أوفلاين، وبإعادة إرسال تلقائية
      // عند رجوع النت (قبل كده فشل الرفع أونلاين كان بيضيعها).
      const item = await enqueueOutbox({
        conversationId: targetId,
        senderId: activeIdentityId,
        type: 'image',
        localUri: asset.uri,
        ext: 'jpg',
        contentType: 'image/jpeg',
        bucket: 'chat-media',
        replyToId: replyId,
      });
      setPending((prev) => [item, ...prev]);
      setReplyTo(null);
      void flushOutbox();
      return true;
    }
    setSending(true);
    {
      const m = await sendChatMediaFile({
        conversationId: targetId,
        senderId: activeIdentityId,
        kind: 'image',
        localUri: asset.uri,
        ext: 'jpg',
        contentType: 'image/jpeg',
        replyToId: replyId,
        viewOnce,
      });
      if (m) {
        setMessages((prev) =>
        prev.some((x) => x.id === m.id)
          ? prev.map((x) => (x.id === m.id ? attachReply(m) : x))
          : [attachReply(m), ...prev],
      );
        setReplyTo(null);
        setSending(false);
        return true;
      }
      failSendRateAware();
    }
    setSending(false);
    return false;
  };

  const onAttach = async () => {
    setAttachOpen(false);
    if (!canSendText || textOnly) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    if (asset.type === 'video') return;
    // صورة: معاينة قبل الإرسال فيها أيقونة ١ جنب إرسال
    setPhotoViewOnce(false);
    setPendingPhoto({ uri: asset.uri });
  };

  const sendPendingPhoto = async () => {
    if (!pendingPhoto || sending || pendingPhotoSendRef.current) return;
    pendingPhotoSendRef.current = true;
    try {
      const ok = await sendPickedMedia({ uri: pendingPhoto.uri }, false, photoViewOnce);
      if (ok) {
        setPendingPhoto(null);
        setPhotoViewOnce(false);
      }
    } finally {
      pendingPhotoSendRef.current = false;
    }
  };

  /** الكاميرا — شاشة كاميرا جوّه التطبيق (كاميرا الهاتف نفسها، مش
   *  معرض الصور — على الويب launchCameraAsync كان بيفتح المعرض).
   *  الصورة بتتاخد لملف مؤقت وبتتمسح بعد الإرسال، مبتتحفظش على الهاتف. */
  const onCamera = async () => {
    setAttachOpen(false);
    if (!me || !conversationId || !canSendText || textOnly) return;
    const targetId = await resolveSendTarget();
    router.push({
      pathname: '/camera',
      params: {
        conversationId: targetId,
        senderId: activeIdentityId,
        replyToId: replyTo?.id ?? '',
      },
    });
  };

  const sheetDelete = async (m: Message) => {
    setDeleteMsg(null);
    if (await deleteMessageForEveryone(m)) {
      // حذف للجميع: الطرف التاني يشوف «رسالة محذوفة» (الصف
      // بيبقى is_deleted)، وأنا المرسل ما أشوفهاش عندي خالص —
      // بتتشال من القائمة والمثبتة فورًا، وبتتخفى عني دائمًا
      // (hidden_messages) فمترجعش مع أي تحميل جاي.
      hiddenIdsRef.current.add(m.id);
      void hideMessageForMe(m.id, me.id);
      setMessages((prev) => prev.filter((x) => x.id !== m.id));
      setPinnedList((prev) => prev.filter((x) => x.id !== m.id));
    }
  };

  /** "الحذف لدي" — الرسالة بتختفي عندي بس (الطرف التاني بيشوفها عادي).
   *  سجل في hidden_messages + شيلها من العرض متفائلًا. */
  const deleteForMe = async (m: Message) => {
    setDeleteMsg(null);
    if (await hideMessageForMe(m.id, me.id)) {
      hiddenIdsRef.current.add(m.id);
      setMessages((prev) => prev.filter((x) => x.id !== m.id));
    }
  };

  const sheetReport = (m: Message) => {
    closeAction();
    setTimeout(() => appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason'),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        // بلا رسالة تأكيد بعد الإجراء (قرار Alex) — الإجراء بيبان من نفسه
        await reportUser(me.id, m.sender_id, reason.trim(), m.id, null);
      },
    ), 300);
  };

  // ---------- قائمة الـ 3 نقط في الهيدر (5 عناصر — من غير عرض البروفايل:
  // الضغط على الصورة/الاسم بيفتح البروفايل أصلًا) ----------
  const onToggleMute = async () => {
    setMenuOpen(false);
    const next = !muted;
    setMuted(next);
    Haptics.selectionAsync().catch(() => {});
    const ok = await toggleConversationFlag(conversationId, 'muted_for');
    if (!ok) setMuted(!next);
  };

  /** قبول/رفض طلب الرسائل الوارد — متفائل، وبيتراجع لو الـ RPC فشل */
  const decideRequest = async (accept: boolean) => {
    if (decideRef.current) return;
    decideRef.current = true;
    try {
    const prev = requestStatus;
    setRequestStatus(accept ? 'accepted' : 'declined');
    Haptics.selectionAsync().catch(() => {});
    const { error } = await supabase.rpc('decide_message_request', {
      p_conversation: conversationId,
      p_accept: accept,
    });
    if (error) {
      setRequestStatus(prev);
      appAlert(t('common.error'), t('misc.messageRequestFailed'));
    }
    } finally {
      decideRef.current = false;
    }
  };

  /** منع تحميل الوسائط في الشات — متفائل، وبيتراجع لو الـ RPC فشل */
  const onToggleMediaDlBlock = async () => {
    setMenuOpen(false);
    const next = !mediaDlBlocked;
    setMediaDlBlocked(next);
    Haptics.selectionAsync().catch(() => {});
    const { error } = await supabase.rpc('set_media_download_block', {
      p_conversation: conversationId,
      p_blocked: next,
    });
    if (error) {
      setMediaDlBlocked(!next);
      appAlert(t('common.error'), t('misc.mediaDownloadBlockFailed'));
    }
  };

  const onBlockToggle = async () => {
    if (!otherId) return;
    // الحالة لسه مش مؤكدة: إعادة فحص صامتة بدل أي تنبيه، ولو فضلت
    // مجهولة نكمل مسار الحظر العادي والخادم هو الحكم.
    let known = blockedByMe;
    if (known === null) {
      try {
        known = await isBlockedByMe(me.id, otherId);
        setBlockedByMe(known);
      } catch {
        known = null;
      }
    }
    setMenuOpen(false);
    // فك الحظر فوري بلا تأكيد — التأكيد قبل الحظر بس (ضغطة مقصودة).
    if (known) {
      if (await unblockUser(me.id, otherId)) {
        setBlockedByMe(false);
      }
      return;
    }
    setTimeout(() => appAlert(t('chat.menuBlock'), t('chat.blockedNotice'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.menuBlock'),
        style: 'destructive',
        onPress: async () => {
          if (await blockUser(me.id, otherId)) {
            setBlockedByMe(true);
          } else {
            try {
              setBlockedByMe(await isBlockedByMe(me.id, otherId));
            } catch {
              // صامت — الحالة هتتأكد في الفتحة الجاية
            }
          }
        },
      },
    ]), 300);
  };

  const onReportUser = () => {
    if (!otherId) return;
    setMenuOpen(false);
    setTimeout(() => appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason'),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        await reportUser(me.id, otherId, reason.trim());
      },
    ), 300);
  };

  return (
    <View style={[styles.root, Platform.OS === 'web' && { height: winH }]}>
      {/* محتوى الشات كله هدف بلور الضغطة المطولة — الطبقة برّه
          الهدف وفوقه، فالبلور بياخد الشات الحقيقي وراها */}
      <BlurTargetView ref={blurTargetRef} style={{ flex: 1 }}>
      {/* زجاجي ناعم (شكل ٣): تدرج هادي من لوني الثيم فوق قاعدة
          الخلفية — بنفسجي في العائلة البنفسجية وبيتبع أي ثيم/وضع */}
      <LinearGradient
        colors={[`${colors.primary}38`, colors.bg, `${colors.accent}24`]}
        locations={[0, 0.45, 1]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* KAV بملء الشاشة من أولها (هيدر + رسايل + بوكس الكتابة):
          automaticOffset بيقيس موضعه الحقيقي، والدفع = ارتفاع
          الكيبورد الفعلي من النظام — فالبوكس بيقعد فوق الكيبورد
          على أي جهاز/كيبورد، بلا أي رقم ثابت لجهاز معين. */}
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      {/* الترويسة — هيدر خفيف: رجوع + صورة واسم وحالة + ⋯ واحدة هادية
          (البحث والإرفاق جوه قائمة ⋯؛ لا اتصال ولا فيديو — الميزة
          مش موجودة في DARKLINK)؛ مسافة الأمان الحقيقية بتاعة الجهاز */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <TouchableOpacity
          onPress={() => {
            if (onClose) onClose();
            else router.back();
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('misc.a11yBack')}
          style={styles.backBtn}>
          <Ionicons
            name={isRTL ? 'chevron-forward' : 'chevron-back'}
            size={24}
            color={colors.text}
          />
        </TouchableOpacity>
        <TouchableOpacity
          style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}
          onPress={() =>
            otherId &&
            router.push({
              pathname: '/user/[id]',
              params: { id: other?.public_code ?? otherId },
            })
          }>
          <View>
            <Avatar uri={otherAvatar} name={otherScopedName || undefined} size={44} />
            {otherOnline ? <View style={styles.onlineDot} /> : null}
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.headerName} numberOfLines={1} ellipsizeMode="tail">
              {otherScopedName || '...'}
            </Text>
            {typing ? (
              <View
                style={styles.statusTypingRow}
                accessible
                accessibilityLiveRegion="polite"
                accessibilityLabel={
                  otherScopedName
                    ? t('chat.typingNamed', { name: otherScopedName })
                    : t('chat.typing')
                }>
                <Text style={styles.statusTyping}>{t('chat.typing')}</Text>
                <TypingDots color={colors.success} />
              </View>
            ) : otherOnline ? (
              <Text style={styles.statusOnline}>{t('chat.online')}</Text>
            ) : otherLastSeenLabel ? (
              <Text style={styles.statusSeen}>{otherLastSeenLabel}</Text>
            ) : other?.last_seen_at ? (
              <Text style={styles.statusSeen}>
                {`${t('chat.lastSeen')} ${formatTimeAr(other.last_seen_at)}`}
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          hitSlop={10}
          style={styles.headerIconBtn}
          accessibilityLabel={t('misc.a11ySearch')}
          onPress={() => setSearchOpen((v) => !v)}>
          <Ionicons name="search-outline" size={22} color={colors.muted} />
        </TouchableOpacity>
        <TouchableOpacity hitSlop={10} style={styles.headerIconBtn} onPress={() => setMenuOpen(true)}>
          <Ionicons name="ellipsis-vertical" size={22} color={colors.muted} />
        </TouchableOpacity>
      </View>

      {/* بحث داخل الشات + شريط الرسايل المثبتة */}
      {searchOpen ? (
        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={(q) => {
              setSearchQuery(q);
              setSearchIdx(0);
            }}
            placeholder={t('chat.searchPlaceholder')}
            placeholderTextColor={colors.faint}
            returnKeyType="search"
            onSubmitEditing={() => void submitChatSearch()}
            autoFocus
          />
          {searchQuery ? (
            <TouchableOpacity
              onPress={clearChatSearch}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('common.cancel')}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </TouchableOpacity>
          ) : null}
          {searchQuery.trim() ? (
            <Text style={styles.searchCount}>
              {searchMatches.length
                ? `${Math.min(searchIdx + 1, searchMatches.length)}/${searchMatches.length}`
                : searchingServer
                  ? t('chat.searching')
                  : t('chat.noResults')}
            </Text>
          ) : null}
          <TouchableOpacity
            onPress={() => goToSearchMatch(searchIdx - 1)}
            disabled={!searchMatches.length}
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yPrevResult')}
            hitSlop={8}>
            <Ionicons name="chevron-up" size={22} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => goToSearchMatch(searchIdx + 1)}
            disabled={!searchMatches.length}
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yNextResult')}
            hitSlop={8}>
            <Ionicons name="chevron-down" size={22} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setSearchOpen(false);
              clearChatSearch();
            }}
            hitSlop={8}
            accessibilityLabel={t('misc.a11yCloseSearch')}>
            <Ionicons name="close" size={20} color={colors.muted} />
          </TouchableOpacity>
        </View>
      ) : null}
      {pinnedBar.length > 0 ? (
        <View style={styles.pinnedBar}>
          <Ionicons name="pin" size={16} color={colors.accent} />
          <Text style={styles.pinnedBarTitle}>
            {t('chat.pinnedMessages')} ({pinnedBar.length})
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
            {pinnedBar.map((m) => (
              <TouchableOpacity
                key={m.id}
                onPress={() => void jumpToMessage(m.id)}
                style={styles.pinnedChip}>
                <Text numberOfLines={1} style={styles.pinnedChipText}>
                  {m.type === 'text' && m.body
                    ? m.body
                    : m.type === 'post'
                      ? t('chats.post')
                      : m.type === 'voice'
                        ? t('chats.voiceNote')
                        : m.type === 'image'
                          ? t('chats.photo')
                          : m.type === 'video'
                            ? t('chats.video')
                            : m.type}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {messagesLoadFailed ? (
        <TouchableOpacity
          style={styles.loadFailedBar}
          onPress={() => void load()}
          accessibilityRole="button">
          <Ionicons name="refresh" size={16} color={colors.primaryBright} />
          <Text style={styles.loadFailedText}>{t('chat.loadMessagesFailed')}</Text>
        </TouchableOpacity>
      ) : null}

      {/* الرسائل */}
      <FlatList
        style={{ flex: 1 }}
        ref={listRef}
        data={listData}
        inverted
        // القايمة بتتجمد طول الضغطة على المايك — الرسايل ما تتسحبش
        // مع صبعك وأنت بتسجل (زي واتساب)؛ بترجع أول ما ترفع إصبعك
        scrollEnabled={phase !== 'recording'}
        keyExtractor={(m) => ('localId' in m ? m.localId : m.id)}
        contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: spacing.md }}
        ListHeaderComponent={<TypingBubble visible={typing} />}
        renderItem={renderItem}
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.4}
        scrollEventThrottle={64}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          setShowLatest((prev) => (y > 600 ? true : y < 200 ? false : prev));
        }}
        onScrollToIndexFailed={({ index }) => {
          // من غير getItemLayout النطّ ممكن يفشل للرسايل البعيدة —
          // نقدّر مكانها الأول وبعدين نعيد النطّ
          listRef.current?.scrollToOffset({
            offset: Math.max(0, index * 120),
            animated: false,
          });
          setTimeout(
            () =>
              listRef.current?.scrollToIndex({
                index,
                animated: true,
                viewPosition: 0.5,
              }),
            150,
          );
        }}
      />

      {/* شات جديد فاضي مؤكد من الخادم: تلميح هادي في النص بدل
          فراغ صامت — طبقة فوق القائمة (المقلوبة) عشان ما تتقلبش،
          وبلا لمس فالكتابة تحتها شغالة عادي */}
      {listData.length === 0 &&
      serverConfirmedConv === conversationId &&
      !messagesLoadFailed &&
      !blockedByMe &&
      requestStatus !== 'declined' &&
      !incomingRequest ? (
        <View style={styles.emptyChatHint} pointerEvents="none">
          <Ionicons
            name="chatbubble-ellipses-outline"
            size={40}
            color={colors.faint}
          />
          <Text style={styles.emptyChatTitle}>{t('chat.emptyTitle')}</Text>
          <Text style={styles.emptyChatText}>
            {otherScopedName
              ? t('chat.emptyHintNamed', { name: otherScopedName })
              : t('chat.emptyHint')}
          </Text>
        </View>
      ) : null}

      {showLatest ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() =>
            listRef.current?.scrollToOffset({ offset: 0, animated: true })
          }
          style={{
            position: 'absolute',
            bottom: 96,
            alignSelf: 'center',
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.stroke,
          }}>
          <Ionicons name="chevron-down" size={20} color={colors.text} />
        </TouchableOpacity>
      ) : null}

      {/* شريط الرد (اقتباس) */}
      {replyTo && phase === 'idle' && !blockedByMe ? (
        <View style={styles.replyBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.replyBarName}>
              {t('chat.replyingTo')} {nameFor(replyTo.sender_id)}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {snippetIconFor(replyTo) ? (
                <Ionicons name={snippetIconFor(replyTo)!} size={14} color={colors.muted} />
              ) : null}
              <Text style={[styles.replyBarText, { flexShrink: 1 }]} numberOfLines={1}>
                {snippetFor(replyTo)}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.barCloseBtn}
            onPress={() => setReplyTo(null)}
            hitSlop={6}>
            <Ionicons name="close" size={17} color={colors.muted} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* منطقة الإدخال */}
      {blockedByMe ? (
        <View style={styles.blockedBar}>
          <Text style={{ color: colors.muted }}>{t('chat.blockedNotice')}</Text>
        </View>
      ) : incomingRequest ? (
        /* بانر طلب الرسائل الوارد: قبول يفتح الشات، رفض يقفله */
        <View style={styles.requestBanner}>
          <Text style={styles.requestBannerText}>
            {L(
              'privacy.requestBanner',
              'طلب مراسلة — تقبل تبدأ المحادثة؟',
              'Message request — accept to start chatting?',
            )}
          </Text>
          <View style={styles.requestBannerBtns}>
            <TouchableOpacity
              style={[styles.requestBtn, styles.requestAcceptBtn]}
              onPress={() => void decideRequest(true)}>
              <Text style={styles.requestAcceptText}>
                {L('privacy.accept', 'قبول', 'Accept')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.requestBtn}
              onPress={() => void decideRequest(false)}>
              <Text style={styles.requestRejectText}>
                {L('privacy.reject', 'رفض', 'Decline')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : !canSendText ? (
        <View style={styles.blockedBar}>
          <Text style={{ color: colors.muted }}>
            {requestStatus === 'declined'
              ? L('privacy.requestRejected', 'طلب المراسلة اترفض', 'Message request declined')
              : L('privacy.requestWaiting', 'طلب المراسلة لسه مستني القبول', 'Message request pending')}
          </Text>
        </View>
      ) : phase === 'tap' ? (
        <View style={[styles.tapRecorder, { marginBottom: insets.bottom }]}>
          <View style={styles.tapWaveRow}>
            {recPaused ? <View style={styles.recDotPaused} /> : <PulseDot />}
            <RecTimerWave
              recorder={recorder}
              paused={recPaused}
              pressAtRef={recPressAtRef}
              durationRef={recDurationRef}
              waveRef={recWaveRef}
              timerStyle={styles.lockTimer}
              bigWave
            />
            <TouchableOpacity
              onPress={() => setRecViewOnce((v) => !v)}
              style={{ transform: [{ translateX: 10 }] }}
              hitSlop={6}
              accessibilityLabel={t('chat.viewOnce')}
              accessibilityState={{ selected: recViewOnce }}>
              <OnceIcon size={34} active={recViewOnce} />
            </TouchableOpacity>
          </View>
          <View style={styles.tapControls}>
            <TouchableOpacity
              onPress={() => void cancelRecording()}
              style={styles.tapTrashBtn}
              accessibilityLabel={t('misc.a11yDeleteRecording')}>
              <Ionicons name="trash-outline" size={25} color={colors.danger} />
            </TouchableOpacity>
            <TouchableOpacity onPress={toggleRecPause} style={styles.tapPausePill}>
              <Ionicons
                name={recPaused ? 'play' : 'pause'}
                size={17}
                color={colors.text}
              />
              <Text style={styles.tapPauseText}>
                {recPaused ? t('chat.recResume') : t('chat.recPause')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void stopAndSendRecording()}
              style={styles.tapSendBtn}
              accessibilityLabel={t('misc.a11ySendRecording')}>
              <Ionicons name="send" size={22} color={colors.onPrimary} style={sendFlip} />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          {editing ? (
            <View style={styles.editBar}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <Ionicons name="pencil-outline" size={16} color={colors.primaryBright} />
                <Text style={styles.editBarText}>
                  {t('chat.editMessage')}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.barCloseBtn}
                onPress={() => {
                  setEditing(null);
                  setEditText('');
                }}
                hitSlop={6}>
                <Ionicons name="close" size={17} color={colors.muted} />
              </TouchableOpacity>
            </View>
          ) : null}
          {!online ? (
            <View style={styles.offlineBar}>
              <Ionicons name="cloud-offline-outline" size={15} color={colors.muted} />
              <Text style={styles.offlineBarText}>{t('chat.offlineNotice')}</Text>
            </View>
          ) : null}
          {shortRecHint ? (
            <Text style={styles.tooShortHint}>{t('chat.recTooShort')}</Text>
          ) : null}
          {textOnly ? (
            <Text style={styles.requestHint}>
              {L(
                'privacy.requestTextOnly',
                'طلبك لسه مستني القبول — رسايل نصية بس',
                'Request pending — text messages only',
              )}
            </Text>
          ) : null}
          {/* شريط الكتابة كبسولة واحدة: كاميرا بنفسجية دائرية ← حقل
              بلا إطار ← ميك خط رفيع بيتبدل إرسال عند الكتابة.
              الضغط على الكاميرا بيفتح قائمة المرفقات فوق الكبسولة
              (معرض/كاميرا/فيديو)، والضغط بره أو عليها تاني بيقفلها. */}
          {pendingPhoto && phase === 'idle' && !editing ? (
            <Modal
              visible
              transparent={false}
              animationType="fade"
              onRequestClose={() => {
                setPendingPhoto(null);
                setPhotoViewOnce(false);
              }}>
              <View
                style={[
                  styles.photoPreview,
                  {
                    paddingTop: insets.top + spacing.md,
                    paddingBottom: insets.bottom + spacing.md,
                  },
                ]}>
                <View style={styles.photoPreviewTop}>
                  <TouchableOpacity
                    onPress={() => {
                      setPendingPhoto(null);
                      setPhotoViewOnce(false);
                    }}
                    style={styles.photoPreviewClose}
                    hitSlop={8}
                    accessibilityLabel={t('chat.viewOnceClose')}>
                    <Ionicons name="close" size={22} color={colors.text} />
                  </TouchableOpacity>
                </View>
                <Image
                  source={{ uri: pendingPhoto.uri }}
                  style={styles.photoPreviewImg}
                  resizeMode="contain"
                />
                <View style={styles.photoPreviewBar}>
                  <TouchableOpacity
                    onPress={() => setPhotoViewOnce((v) => !v)}
                    hitSlop={6}
                    style={[
                      styles.photoPreviewOnce,
                      photoViewOnce && styles.photoPreviewOnceOn,
                    ]}
                    accessibilityLabel={t('chat.viewOnce')}
                    accessibilityState={{ selected: photoViewOnce }}>
                    <OnceIcon size={26} active={photoViewOnce} />
                    <Text
                      style={[
                        styles.photoPreviewOnceText,
                        photoViewOnce && styles.photoPreviewOnceTextOn,
                      ]}>
                      {t('chat.viewOnce')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => void sendPendingPhoto()}
                    style={styles.photoPreviewSend}
                    accessibilityLabel={t('misc.a11ySend')}>
                    <Ionicons
                      name="paper-plane"
                      size={17}
                      color="#ffffff"
                      style={{ transform: [{ scaleX: isRTL ? -1 : 1 }] }}
                    />
                    <Text style={styles.photoPreviewSendText}>{t('common.send')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>
          ) : null}
          {peerSignalReady === false ? (
            <View
              style={{
                marginHorizontal: 16,
                marginBottom: 8,
                borderRadius: 12,
                backgroundColor: colors.surfaceLight,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.sm, textAlign: 'center' }}>
                {t('chat.peerUpdateRequired')}
              </Text>
            </View>
          ) : null}
          <Reanimated.View style={[styles.composer, composerMarginStyle]}>
            {phase === 'recording' ? (
              <Reanimated.View
                pointerEvents="none"
                style={[
                  styles.recCancelIcon,
                  recZone === 'cancel' && styles.recCancelIconArmed,
                  trashAnimStyle,
                ]}>
                <Ionicons name="trash-outline" size={24} color={colors.danger} />
              </Reanimated.View>
            ) : null}
            <View style={styles.capsule}>
              {phase === 'recording' ? (
                <View style={styles.recIndicator}>
                  <PulseDot />
                  <RecTimerWave
                    recorder={recorder}
                    paused={false}
                    pressAtRef={recPressAtRef}
                    durationRef={recDurationRef}
                    waveRef={recWaveRef}
                    timerStyle={styles.recTimer}
                  />
                  <Text
                    style={[
                      styles.recHint,
                      recZone === 'cancel' && { color: colors.danger },
                      recZone === 'lock' && { color: colors.primaryBright },
                    ]}
                    numberOfLines={1}>
                    {recZone === 'cancel'
                      ? t('chat.releaseToCancel')
                      : recZone === 'lock'
                        ? t('chat.releaseToLock')
                        : t(isRTL ? 'chat.recHintRtl' : 'chat.recHint')}
                  </Text>
                </View>
              ) : (
                <>
                  {!textOnly ? (
                    <TouchableOpacity
                      onPress={() => {
                        if (!attachOpen) Keyboard.dismiss();
                        setAttachOpen((v) => !v);
                      }}
                      style={styles.camBtn}
                      hitSlop={6}
                      accessibilityLabel={t('misc.a11yAttach')}>
                      <Ionicons name="camera-outline" size={20} color={colors.muted} />
                    </TouchableOpacity>
                  ) : null}
                  <TextInput
                    ref={inputRef}
                    value={editing ? editText : text}
                    onChangeText={editing ? onTypeEdit : onType}
                    placeholder={editing ? t('chat.editHint') : t('chat.typeMessage')}
                    placeholderTextColor={colors.muted}
                    cursorColor={colors.primaryBright}
                    selectionColor={colors.primaryBright}
                    style={styles.input}
                    multiline
                  />
                </>
              )}
            </View>
            {/* الدائرة المفصولة بره الكبسولة: ميك عادي والحقل فاضي،
                وتتبدل زر إرسال في نفس المكان أول ما فيه كلام (زي واتساب) */}
            {editing ? (
              <TouchableOpacity onPress={saveEdit} style={styles.separatedCircle} accessibilityLabel={t('misc.a11ySaveEdit')}>
                <Ionicons name="checkmark" size={22} color={colors.onPrimary} />
              </TouchableOpacity>
            ) : text.trim() ? (
              <TouchableOpacity onPress={onSendText} style={styles.separatedCircle} accessibilityLabel={t('misc.a11ySend')}>
                <Ionicons name="send" size={20} color={colors.onPrimary} style={sendFlip} />
              </TouchableOpacity>
            ) : textOnly ? (
              /* طلب لسه متقبّلش: لا فويس — دائرة إرسال خاملة لحد ما يكتب */
              <View style={[styles.separatedCircle, { opacity: 0.45 }]}>
                <Ionicons name="send" size={20} color={colors.onPrimary} style={sendFlip} />
              </View>
            ) : (
              <GestureDetector gesture={recPan}>
              <View style={styles.separatedHit}>
                {phase === 'recording' ? (
                  <Reanimated.View pointerEvents="none" style={[styles.recLockColumn, lockColumnStyle]}>
                    <Ionicons
                      name={recZone === 'lock' ? 'lock-closed-outline' : 'lock-open-outline'}
                      size={24}
                      color={colors.primaryBright}
                    />
                    <Ionicons name="chevron-up" size={15} color={colors.muted} />
                  </Reanimated.View>
                ) : null}
                <Reanimated.View
                  style={[
                    styles.separatedCircle,
                    micPressed && styles.separatedCircleHeld,
                    micTravelStyle,
                  ]}>
                  <Ionicons name="mic-outline" size={22} color={colors.onPrimary} />
                </Reanimated.View>
              </View>
              </GestureDetector>
            )}
          </Reanimated.View>
        </>
      )}
      </KeyboardAvoidingView>
      </BlurTargetView>

      {/* قائمة المرفقات فوق الشات (زي واتساب): بتتفتح بالضغط على
          الكاميرا في الكبسولة، وبتتقفل بالضغط بره أو على الكاميرا تاني.
          الخيارات بالوظائف الموجودة فعلاً: معرض/كاميرا/فيديو من المعرض. */}
      <SmoothSheet
        visible={attachOpen && phase === 'idle' && !editing}
        onClose={() => setAttachOpen(false)}
        sheetStyle={styles.attachSheet}>
            <View style={styles.attachOptions}>
              <TouchableOpacity
                style={styles.attachOption}
                onPress={() => void onAttach()}
                accessibilityLabel={t('misc.a11yGallery')}>
                <View style={styles.attachOptionIcon}>
                  <Ionicons name="images-outline" size={26} color={colors.primaryBright} />
                </View>
                <Text style={styles.attachOptionLabel}>{t('chat.attachGallery')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.attachOption}
                onPress={() => void onCamera()}
                accessibilityLabel={t('misc.a11yCamera')}>
                <View style={styles.attachOptionIcon}>
                  <Ionicons name="camera-outline" size={26} color={colors.primaryBright} />
                </View>
                <Text style={styles.attachOptionLabel}>{t('chat.attachCamera')}</Text>
              </TouchableOpacity>
            </View>
      </SmoothSheet>


      {/* الضغطة المطولة: بلور خفيف سلس فوق الشات الحقيقي
          (BlurTargetView + dimezis على أندرويد — طبقة فوق
          المحتوى مش Modal، لأن بلور نافذة منفصلة ما بيشوفش
          اللي وراه)، الفقاعة بارزة بساعتها، التفاعلات فوقها
          وقائمة أصغر تحتها محاذاة يمين. دخول/خروج شفافية
          ناعمة، وبلا أي رسالة تأكيد بعد أي إجراء. */}
      {actionMsg ? (
        <Animated.View
          style={[styles.liftBackdrop, { opacity: liftAnim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => closeAction()}>
          <BlurView
            intensity={20}
            blurReductionFactor={6}
            blurMethod="dimezisBlurView"
            blurTarget={blurTargetRef}
            tint={resolved === 'light' ? 'light' : 'dark'}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.liftDim]} />
          {actionMsg ? (() => {
            const mine = actionExtras?.mine ?? isMyIdentityId(actionMsg.sender_id);
            const showPicker = !actionMsg.is_deleted;
            const showMenu = actionMode === 'menu';
            const rowCount =
              // رد + تثبيت (مرة واحدة: رد بس — لا تثبيت ولا حفظ ولا نسخ ولا إعادة توجيه)
              (actionMsg.is_deleted ? 0 : actionMsg.view_once ? 1 : 2) +
              (!actionMsg.is_deleted &&
              !actionMsg.view_once &&
              actionMsg.type === 'text' &&
              !!actionMsg.body
                ? 1
                : 0) + // نسخ (رسائل مكتوبة بس)
              (canEditMessage(actionMsg) ? 1 : 0) + // تعديل (15 دقيقة بس)
              (actionMsg.is_deleted ? 0 : 1) + // حذف
              (!isMyIdentityId(actionMsg.sender_id) ? 1 : 0) + // إبلاغ
              1; // إلغاء
            const pickerH = showPicker ? 54 : 0;
            const menuH = showMenu ? rowCount * 44 + 10 : 0;
            // سطر حالة هادي تحت رسالتي: مين شافها وإمتى / وصلت / اتبعتت،
            // وملخص التفاعلات — من غير ما يزحم الفقاعة في القائمة نفسها
            const actionReactions = reactions[actionMsg.id] ?? EMPTY_REACTIONS;
            const actionStatus =
              mine && !actionMsg.is_deleted ? messageStatus(actionMsg, receiptsOn) : null;
            const statusText =
              actionStatus === 'seen' && actionMsg.read_at
                ? `${t('chat.seenBy', { name: otherScopedName || '' })} • ${formatTimeAr(actionMsg.read_at)}`
                : actionStatus === 'delivered'
                  ? t('chat.statusDelivered')
                  : actionStatus === 'sent'
                    ? t('chat.statusSent')
                    : null;
            const reactionText = actionReactions.length
              ? `${t('chat.reactionsSummary')}: ${reactionSummaryText(actionReactions)}${reactedByMe(actionReactions) ? ` • ${t('chat.youReacted')}` : ''}`
              : null;
            const statusLine = [statusText, reactionText].filter(Boolean).join('  •  ');
            const showStatus = showMenu && !!statusLine;
            const statusH = showStatus ? 36 : 0;
            const gap = 10;
            const margin = 16;
            const bubbleW = Math.min(actionRect?.width ?? 280, winW - margin * 2);
            const bubbleH = actionRect?.height ?? 64;
            const availH = winH - insets.top - insets.bottom - margin * 2;
            const maxBubbleH = Math.max(
              80,
              availH -
                (showPicker ? pickerH + gap : 0) -
                (showStatus ? gap + statusH : 0) -
                (showMenu ? gap + menuH : 0),
            );
            // تكبير بسيط 1.04 زي المعاينة، ولو الفقاعة طويلة أوي
            // بتتصغّر على قد المساحة عشان المجموعة تفضل كاملة جوه الشاشة
            const scaleF = Math.min(1.04, maxBubbleH / Math.max(1, bubbleH));
            const effW = bubbleW * scaleF;
            const effH = bubbleH * scaleF;
            const groupH =
              (showPicker ? pickerH + gap : 0) +
              effH +
              (showStatus ? gap + statusH : 0) +
              (showMenu ? gap + menuH : 0);
            const groupW = Math.min(
              winW - margin * 2,
              Math.max(showPicker ? 244 : 0, showMenu ? 208 : 0, effW),
            );
            const anchorLeft = actionRect
              ? mine
                ? actionRect.x + actionRect.width - groupW
                : actionRect.x
              : (winW - groupW) / 2;
            const left = Math.max(margin, Math.min(anchorLeft, winW - margin - groupW));
            const desiredTop = actionRect
              ? actionRect.y - (showPicker ? pickerH + gap : 0)
              : (winH - groupH) / 2;
            const top = Math.max(
              insets.top + margin,
              Math.min(desiredTop, winH - insets.bottom - margin - groupH),
            );
            const bubbleAlign = mine ? 'flex-end' : 'flex-start';
            // القائمة والتفاعلات محاذاة يمين الشاشة دايمًا تحت
            // الرسالة (في العربي flex-start هي اليمين)
            const menuAlign = isRTL ? 'flex-start' : 'flex-end';
            // حركة ناعمة: المجموعة بتكبر سنة وتطلع، الشريط والقائمة
            // بيظهروا ورا بعض — والقفل بيعكسها كلها بسلاسة
            const groupScale = liftAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [0.96, 1],
            });
            const groupY = liftAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [12, 0],
            });
            const pickerOpacity = liftAnim.interpolate({
              inputRange: [0.1, 1],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            });
            const pickerY = liftAnim.interpolate({
              inputRange: [0.1, 1],
              outputRange: [8, 0],
              extrapolate: 'clamp',
            });
            const menuOpacity = liftAnim.interpolate({
              inputRange: [0.3, 1],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            });
            const menuY = liftAnim.interpolate({
              inputRange: [0.3, 1],
              outputRange: [12, 0],
              extrapolate: 'clamp',
            });
            return (
              <Animated.View
                style={[
                  styles.liftGroup,
                  {
                    top,
                    left,
                    width: groupW,
                    transform: [{ scale: groupScale }, { translateY: groupY }],
                  },
                ]}>
              <Pressable onPress={() => {}} style={{ gap: 10 }}>
                {showPicker ? (
                  <Animated.View
                    style={[
                      styles.reactionPicker,
                      {
                        alignSelf: menuAlign,
                        opacity: pickerOpacity,
                        transform: [{ translateY: pickerY }],
                      },
                    ]}>
                    {REACTION_EMOJIS.map((e) => {
                      const active =
                        reactions[actionMsg.id]?.find((r) => r.mine)?.emoji === e;
                      return (
                        <TouchableOpacity
                          key={e}
                          style={[styles.emojiBtn, active && styles.emojiBtnActive]}
                          onPress={() => {
                            // onReact بيقرا refs النية/التسلسل — معالج
                            // ضغطة (مش ريندر) فالقراءة آمنة ومقصودة
                            // eslint-disable-next-line react-hooks/refs
                            onReact(actionMsg, e);
                            closeAction();
                          }}>
                          <Text style={{ fontSize: 22 }}>{e}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </Animated.View>
                ) : null}
                <View
                  pointerEvents="none"
                  style={[
                    styles.liftBubbleWrap,
                    { width: effW, height: effH, alignSelf: bubbleAlign },
                  ]}>
                  <View style={{ width: bubbleW, transform: [{ scale: scaleF }] }}>
                    <MessageBubble
                      m={actionMsg}
                      mine={mine}
                      myId={activeIdentityId}
                      story={actionExtras?.story}
                      replyName={actionExtras?.replyName}
                      replySnippet={actionExtras?.replySnippet}
                      replyIcon={actionExtras?.replyIcon ?? null}
                      reactions={reactions[actionMsg.id] ?? EMPTY_REACTIONS}
                      onMediaPress={() => {}}
                      onLongPress={() => {}}
                      onReactionPicker={() => {}}
                      dataSaver={dataSaver}
                      receiptsOn={receiptsOn}
                      forceLoad={!!loadedIds[actionMsg.id]}
                      onLoadMedia={() => {}}
                      senderAvatarUri={mine ? myAvatar : otherAvatar}
                      senderName={
                        mine
                          ? me
                            ? shownNameOf(me)
                            : undefined
                          : otherScopedName || undefined
                      }
                      nowMs={nowMs}
                    />
                  </View>
                </View>
                {showStatus ? (
                  <Animated.View
                    accessible
                    accessibilityLabel={statusLine}
                    style={[
                      styles.messageStatusPill,
                      {
                        alignSelf: menuAlign,
                        opacity: menuOpacity,
                        transform: [{ translateY: menuY }],
                      },
                    ]}>
                    <Ionicons
                      name={actionStatus === 'seen' ? 'eye-outline' : 'checkmark-done-outline'}
                      size={15}
                      color={actionStatus === 'seen' ? '#7DD3FC' : colors.muted}
                    />
                    <Text style={styles.messageStatusText} numberOfLines={2}>
                      {statusLine}
                    </Text>
                  </Animated.View>
                ) : null}
                {showMenu ? (
                <Animated.View
                  style={[
                    styles.actionMenu,
                    {
                      alignSelf: menuAlign,
                      opacity: menuOpacity,
                      transform: [{ translateY: menuY }],
                    },
                  ]}>
                  {!actionMsg.is_deleted ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => {
                        const m = actionMsg;
                        // startReply بيقرا inputRef جوه setTimeout (حدث مش رندر)
                        // eslint-disable-next-line react-hooks/refs
                        closeAction(() => startReply(m));
                      }}>
                      <Ionicons name="return-up-back-outline" size={19} color={colors.primaryBright} />
                      <Text style={styles.actionRowText}>{t('chat.reply')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {!actionMsg.is_deleted &&
                  !actionMsg.view_once &&
                  actionMsg.type === 'text' &&
                  !!actionMsg.body ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => {
                        void Clipboard.setStringAsync(actionMsg.body as string);
                        void Haptics.selectionAsync().catch(() => {});
                        closeAction();
                      }}>
                      <Ionicons name="copy-outline" size={19} color={colors.primaryBright} />
                      <Text style={styles.actionRowText}>{t('common.copy')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {!actionMsg.is_deleted && !actionMsg.view_once ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => {
                        void togglePin(actionMsg);
                        closeAction();
                      }}>
                      <Ionicons name="pin-outline" size={19} color={colors.primaryBright} />
                      <Text style={styles.actionRowText}>
                        {actionMsg.is_pinned ? t('chat.unpinMessage') : t('chat.pinMessage')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {canEditMessage(actionMsg) ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => {
                        const m = actionMsg;
                        closeAction(() => startEdit(m));
                      }}>
                      <Ionicons name="pencil-outline" size={19} color={colors.primaryBright} />
                      <Text style={styles.actionRowText}>{t('chat.editMessage')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {!actionMsg.is_deleted ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => {
                        const m = actionMsg;
                        closeAction(() => setDeleteMsg(m));
                      }}>
                      <Ionicons name="trash-outline" size={19} color={colors.danger} />
                      <Text style={[styles.actionRowText, { color: colors.danger }]}>
                        {t('chat.deleteMessage')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {!isMyIdentityId(actionMsg.sender_id) ? (
                    <TouchableOpacity
                      style={styles.actionRow}
                      onPress={() => sheetReport(actionMsg)}>
                      <Ionicons name="flag-outline" size={19} color={colors.danger} />
                      <Text style={[styles.actionRowText, { color: colors.danger }]}>
                        {t('chat.reportMessage')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={styles.actionRow}
                    onPress={() => closeAction()}>
                    <Text style={[styles.actionRowText, { color: colors.muted }]}>
                      {t('common.cancel')}
                    </Text>
                  </TouchableOpacity>
                </Animated.View>
                ) : null}
              </Pressable>
              </Animated.View>
            );
          })() : null}
        </Pressable>
        </Animated.View>
      ) : null}

      {/* اختيار نوع الحذف: "لدي" (بتختفي عندي بس) أو "لدي الجميع"
          (الطرف التاني يشوف «رسالة محذوفة» وأنا ما أشوفهاش خالص)
          — رسايل غيري ملهاش إلا "لدي" */}
      <SmoothSheet
        visible={!!deleteMsg}
        onClose={() => setDeleteMsg(null)}
        sheetStyle={styles.sheet}>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => deleteMsg && void deleteForMe(deleteMsg)}>
              <Ionicons name="eye-off-outline" size={21} color={colors.primaryBright} />
              <Text style={styles.sheetRowText}>{t('chat.deleteForMe')}</Text>
            </TouchableOpacity>
            {deleteMsg && isMyIdentityId(deleteMsg.sender_id) ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => deleteMsg && void sheetDelete(deleteMsg)}>
                <Ionicons name="trash-outline" size={21} color={colors.danger} />
                <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                  {t('chat.deleteForEveryone')}
                </Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => setDeleteMsg(null)}>
              <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                {t('common.cancel')}
              </Text>
            </TouchableOpacity>
      </SmoothSheet>

      {/* قائمة الـ 3 نقط: الوسائط، الكتم، الحظر، الإبلاغ — البحث أيقونة باينة في الهيدر، والصورة/فيديو في قائمة الكاميرا */}
      <SmoothSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        sheetStyle={styles.sheet}>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setMenuOpen(false);
                setTimeout(() => {
                  router.push({
                    pathname: '/chat-media',
                    params: { conversationId },
                  });
                }, 300);
              }}>
              <Ionicons name="image-outline" size={21} color={colors.primaryBright} />
              <Text style={styles.sheetRowText}>{t('chat.menuMedia')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onToggleMute}>
              <Ionicons name={muted ? 'volume-high-outline' : 'volume-mute-outline'} size={21} color={colors.primaryBright} />
              <Text style={styles.sheetRowText}>
                {muted ? t('chat.menuUnmute') : t('chat.menuMute')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={() => void onToggleMediaDlBlock()}>
              <Ionicons
                name={mediaDlBlocked ? 'download-outline' : 'cloud-download-outline'}
                size={21}
                color={colors.primaryBright}
              />
              <Text style={[styles.sheetRowText, { flex: 1 }]}>
                {L('privacy.blockMediaDownload', 'منع تحميل الوسائط', 'Block media downloads')}
              </Text>
              {mediaDlBlocked ? (
                <Ionicons name="checkmark" size={20} color={colors.primaryBright} />
              ) : null}
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onBlockToggle}>
              <Ionicons
                name={blockedByMe ? 'checkmark-outline' : 'ban-outline'}
                size={21}
                color={blockedByMe ? colors.primaryBright : colors.danger}
              />
              <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                {blockedByMe ? t('chat.menuUnblock') : t('chat.menuBlock')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onReportUser}>
              <Ionicons name="flag-outline" size={21} color={colors.danger} />
              <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                {t('chat.menuReport')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => setMenuOpen(false)}>
              <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                {t('common.cancel')}
              </Text>
            </TouchableOpacity>
      </SmoothSheet>

      {/* عارض صورة مرة واحدة بملء الشاشة — بلا تحميل ولا حفظ،
          والإغلاق بيحذف التخزين وبيعلّم «تم الفتح» */}
      <Modal
        visible={!!viewOnceViewer}
        animationType="fade"
        onRequestClose={closeViewOnceViewer}>
        <View style={styles.viewOnceViewerRoot}>
          {viewOnceViewer ? (
            <>
              {viewOnceViewer.message.type === 'video' ? (
                <ViewOnceVideo />
              ) : (
                <Image
                  source={{ uri: viewOnceViewer.uri }}
                  style={styles.viewOnceViewerImg}
                  resizeMode="contain"
                />
              )}
              <View
                style={[
                  styles.viewOnceViewerHead,
                  { paddingTop: insets.top + spacing.md },
                ]}>
                <TouchableOpacity
                  onPress={closeViewOnceViewer}
                  hitSlop={10}
                  accessibilityLabel={t('chat.viewOnceClose')}>
                  <Ionicons
                    name={isRTL ? 'chevron-forward' : 'chevron-back'}
                    size={26}
                    color="#ffffff"
                  />
                </TouchableOpacity>
                <Text style={styles.viewOnceViewerName} numberOfLines={1}>
                  {otherScopedName}
                </Text>
                <OnceIcon size={34} active />
              </View>
              <View
                style={[
                  styles.viewOnceViewerFoot,
                  { paddingBottom: insets.bottom + 18 },
                ]}>
                <TouchableOpacity
                  onPress={closeViewOnceViewer}
                  style={styles.photoPreviewSend}>
                  <Text style={styles.photoPreviewSendText}>
                    {t('chat.viewOnceClose')}
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          ) : null}
        </View>
      </Modal>

    </View>
  );
}

/** نقطة حمرا بتنبض أثناء التسجيل (ستايل واتساب) */
/** ٣ نقط بتنط في الهيدر جنب «يكتب الآن» — Reanimated على خيط
 *  الواجهة، موجة هادية كل نقطة بعد اللي قبلها، وتقليل الحركة نقط ثابتة. */
function TypingDots({ color }: { color: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduceMotion(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return (
    <View
      style={styles.headerTypingDots}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {[0, 1, 2].map((i) => (
        <TypingDot key={i} index={i} color={color} reduceMotion={reduceMotion} />
      ))}
    </View>
  );
}

function TypingDot({
  index,
  color,
  reduceMotion,
}: {
  index: number;
  color: string;
  reduceMotion: boolean;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const v = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) {
      v.value = 0.5;
      return;
    }
    v.value = withDelay(
      index * 160,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 340 }),
          withTiming(0, { duration: 340 }),
          withDelay(420, withTiming(0, { duration: 0 })),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(v);
  }, [index, reduceMotion, v]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.4 + v.value * 0.6,
    transform: [
      { translateY: -3.5 * v.value },
      { scale: 0.85 + v.value * 0.25 },
    ],
  }));
  return (
    <Reanimated.View
      style={[styles.headerTypingDot, { backgroundColor: color }, style]}
    />
  );
}

/** فقاعة مؤشر الكتابة كما المعاينة المعتمدة: ٣ نقط بموجة ناعمة
 *  (دورة 1.2s، كل نقطة بعد اللي قبلها 150ms) في فقاعة بنفس شكل
 *  فقاعات الطرف، تدخل بحركة خفيفة وتختفي عند وصول الرسالة أو
 *  بعد سكوت الإشارة. تقليل الحركة: نقط ثابتة وظهور/اختفاء فوري. */
function TypingBubble({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  // الظهور بيتركّب فورًا مع تغيّر الإشارة (تعديل حالة أثناء الرندر —
  // النمط المعتمد بدل setState جوه effect)
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) setMounted(true);
    else if (reduceMotion) setMounted(false);
  }
  const [enter] = useState(() => new Animated.Value(visible ? 1 : 0));
  const [dots] = useState(() => [
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduceMotion(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  useEffect(() => {
    if (visible) {
      if (reduceMotion) {
        enter.setValue(1);
      } else {
        Animated.spring(enter, {
          toValue: 1,
          friction: 7,
          tension: 140,
          useNativeDriver: true,
        }).start();
      }
    } else if (mounted) {
      if (reduceMotion) {
        enter.setValue(0);
      } else {
        Animated.timing(enter, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) setMounted(false);
        });
      }
    }
  }, [visible, reduceMotion, mounted, enter]);
  useEffect(() => {
    if (!mounted || reduceMotion) return;
    const loops = dots.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 150),
          Animated.timing(v, { toValue: 1, duration: 360, useNativeDriver: true }),
          Animated.timing(v, { toValue: 0, duration: 360, useNativeDriver: true }),
          Animated.delay(480 - i * 150),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [dots, mounted, reduceMotion]);
  if (!mounted) return null;
  return (
    <View style={styles.typingRow}>
      <Animated.View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={t('chat.typing')}
        style={[
          styles.typingBubble,
          {
            opacity: enter,
            transformOrigin: isAppRTL() ? 'bottom right' : 'bottom left',
            transform: [
              {
                scale: enter.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.7, 1],
                }),
              },
              {
                translateY: enter.interpolate({
                  inputRange: [0, 1],
                  outputRange: [6, 0],
                }),
              },
            ],
          },
        ]}>
        {dots.map((v, i) => (
          <Animated.View
            key={i}
            style={[
              styles.typingDot,
              reduceMotion
                ? { opacity: 0.7 }
                : {
                    opacity: v.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.45, 1],
                    }),
                    transform: [
                      {
                        translateY: v.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0, -4],
                        }),
                      },
                      {
                        scale: v.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.85, 1.08],
                        }),
                      },
                    ],
                  },
            ]}
          />
        ))}
      </Animated.View>
    </View>
  );
}

function PulseDot() {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.25,
          duration: 500,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 500,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={{
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: colors.danger,
        opacity,
      }}
    />
  );
}

/** المؤقت والموجة معزولين في مكوّن صغير: هو اللي بيسمع حالة المسجل
 *  (كل 500ms) وبيعدّ كل 100ms، فالشاشة كلها ما يعادش رسمها أثناء
 *  التسجيل/سحب الفويس — إعادة الرسم المتكررة كانت بتزاحم حركة الميك.
 *  بيكتب مدة المسجل في durationRef (منطق الإرسال بيقراها منه زي ما
 *  كان بيقراها من حالة المسجل) وبيجمّع عينات الموجة في waveRef. */
function RecTimerWave({
  recorder,
  paused,
  pressAtRef,
  durationRef,
  waveRef,
  timerStyle,
  bigWave = false,
}: {
  recorder: ReturnType<typeof useAudioRecorder>;
  paused: boolean;
  pressAtRef: React.RefObject<number>;
  durationRef: React.RefObject<number>;
  waveRef: React.RefObject<number[]>;
  timerStyle: StyleProp<TextStyle>;
  /** شيت القفل: موجة كبيرة فوق (النموذج المعتمد) */
  bigWave?: boolean;
}) {
  const recState = useAudioRecorderState(recorder, 100);
  /** المدة المعروضة — بتبدأ من آخر مدة معروفة عشان الانتقال بين
   *  واجهة السحب وواجهة القفل ما يصفّرش المؤقت لحظة */
  // eslint-disable-next-line react-hooks/refs -- قيمة ابتدائية بس من آخر مدة معروفة
  const [displayMs, setDisplayMs] = useState(() => durationRef.current);
  useEffect(() => {
    durationRef.current = recState.durationMillis;
  }, [durationRef, recState.durationMillis]);
  /** مزامنة المؤقت المعروض: أثناء تجهيز أول ضغطة (مدة المسجل لسه صفر)
   *  بيمشي من لحظة الضغطة، وبعدها بيمشي مع مدة المسجل */
  useEffect(() => {
    if (recState.durationMillis === 0 && pressAtRef.current) {
      setDisplayMs(Date.now() - pressAtRef.current);
    } else if (recState.durationMillis > 0) {
      setDisplayMs((prev) =>
        Math.abs(prev - recState.durationMillis) > 600 ? recState.durationMillis : prev,
      );
    }
  }, [pressAtRef, recState.durationMillis]);
  /** عداد سلس كل 100ms (مدة المسجل بتزامن عند انحراف كبير بس) */
  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => setDisplayMs((prev) => prev + 100), 100);
    return () => clearInterval(id);
  }, [paused]);
  /** عينات الموجة الحقيقية (metering كل 500ms، dB عادة -60..0) في ref */
  useEffect(() => {
    if (paused) return;
    const m = recState.metering;
    if (m === undefined || m === null) return;
    waveRef.current.push(m);
  }, [paused, recState.metering, waveRef]);
  const s = Math.floor(displayMs / 1000);
  return (
    <>
      <Text style={timerStyle}>
        {`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}
      </Text>
      <RecWaveform metering={recState.metering} paused={paused} big={bigWave} />
    </>
  );
}

/** موجة صوتية حية لواجهة التسجيل بالنقرة — من الـ metering بتاع
 *  expo-audio (dBFS) لما يكون متاح، وإلا نبضة متحركة خفيفة (شكل بس).
 *  بتتجمد لما التسجيل يتوقف مؤقتًا. */
const REC_WAVE_BARS = 36;
function RecWaveform({ metering, paused, big = false }: { metering?: number; paused: boolean; big?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [levels, setLevels] = useState<number[]>(() => Array(REC_WAVE_BARS).fill(0.15));
  const meteringRef = useRef(metering);
  useEffect(() => {
    meteringRef.current = metering;
  }, [metering]);
  const tickRef = useRef(0);
  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => {
      tickRef.current += 1;
      const tick = tickRef.current;
      const m = meteringRef.current;
      setLevels((prev) => {
        const next = [...prev.slice(1)];
        if (m !== undefined && m > -160) {
          // dBFS (-160 صمت .. 0 أعلى صوت) → 0..1
          const base = Math.min(1, Math.max(0.08, (m + 55) / 55));
          next.push(base * (0.85 + 0.3 * Math.abs(Math.sin(tick * 1.3))));
        } else {
          next.push(0.3 + 0.18 * Math.sin(tick / 3) + 0.1 * Math.sin(tick / 1.7));
        }
        return next;
      });
    }, 140);
    return () => clearInterval(id);
  }, [paused]);
  return (
    <View style={[styles.waveBars, big && { height: 56, gap: 3, justifyContent: 'center' }]}>
      {levels.map((lv, i) => (
        <View
          key={i}
          style={{
            width: big ? 3.5 : 3,
            height: Math.max(5, Math.round(lv * (big ? 48 : 30))),
            borderRadius: 2,
            // موجة شيت القفل بلون النص (أبيض ليلي/أسود نهاري) بلا بنفسجي
            backgroundColor: big
              ? colors.text
              : i === levels.length - 1
                ? colors.primaryBright
                : colors.accent,
            opacity: big ? 0.9 : 0.45 + lv * 0.55,
          }}
        />
      ))}
    </View>
  );
}

/** سهم الرد بالسحب: مخفي تمامًا والرسالة واقفة (شفافيته = تقدّم السحب،
 *  0 عند الوقوف و1 عند السحب الكامل) — عشان الفقاعة الزجاجية شفافة
 *  والسهم اللي وراها كان باين من خلالها على كل رسالة جديدة.
 *  بيظهر تدريجيًا مع السحب بس، والرد نفسه زي ما هو. */
function SwipeReplyArrow({
  progress,
  icon,
  style,
}: {
  progress: SharedValue<number>;
  icon: 'arrow-undo-outline' | 'arrow-redo-outline';
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const anim = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Reanimated.View style={[style, anim]}>
      <Ionicons name={icon} size={26} color={colors.muted} />
    </Reanimated.View>
  );
}

/** مشغّل فويس مرة واحدة جوه الفقاعة: بيشتغل من الملف المحلي المؤقت
 *  مرة، والإيقاف المؤقت مسموح طول الجلسة دي بس؛ الانتهاء بيقفل
 *  الجلسة وبيعلّم «تم الفتح». صورة الشخص وشارة ميك زي النموذج. */
function ViewOnceVoicePlayer({
  uri,
  durationSec,
  waveform,
  mine,
  avatarUri,
  avatarName,
  onFinished,
  onLongPress,
  footer,
}: {
  uri: string;
  durationSec: number | null;
  waveform?: number[] | null;
  mine: boolean;
  avatarUri?: string | null;
  avatarName?: string;
  onFinished: () => void;
  onLongPress?: () => void;
  footer?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(durationSec ?? 0);
  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const finishedRef = useRef(false);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);
  useEffect(() => {
    // فويس واحد بس في نفس الوقت: مرة واحدة بيوقف المشترك، وأي
    // تشغيل مشترك بعده بيوقّفه هو
    stopSharedVoice();
    const player = createAudioPlayer({ uri }, { updateInterval: 100 });
    playerRef.current = player;
    const unregisterStopper = registerExternalVoiceStopper(() => {
      try {
        player.pause();
      } catch {
        // المشغّل اتشال أصلًا
      }
    });
    const sub = player.addListener('playbackStatusUpdate', (status) => {
      setPlaying(status.playing);
      setCurrent(status.currentTime);
      if (status.duration > 0) setDuration(status.duration);
      if (status.didJustFinish && !finishedRef.current) {
        finishedRef.current = true;
        onFinishedRef.current();
      }
    });
    player.play();
    return () => {
      unregisterStopper();
      sub.remove();
      try {
        player.pause();
        player.remove();
      } catch {
        // المشغّل اتشال أصلًا
      }
      playerRef.current = null;
    };
  }, [uri]);
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;
  const fmt = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  return (
    <View style={styles.viewOnceRow}>
      <View style={{ width: 40, height: 40 }}>
        <Avatar uri={avatarUri} name={avatarName} size={40} />
        <View
          style={{
            position: 'absolute',
            bottom: -2,
            end: -2,
            width: 19,
            height: 19,
            borderRadius: 10,
            backgroundColor: colors.bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Ionicons name="mic-outline" size={12} color="#38BDF8" />
        </View>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <VoiceWaveform
          waveform={waveform}
          durationSec={durationSec}
          progress={progress}
          mine={mine}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 }}>
          <Text
            style={{
              color: mine ? MINE_TEXT : colors.muted,
              fontSize: 12,
              fontVariant: ['tabular-nums'],
            }}>
            {fmt(current)}
          </Text>
          <OnceIcon size={17} active onPurple={mine} />
          <Text
            style={{
              color: mine ? MINE_TEXT : colors.muted,
              fontSize: 11.5,
            }}>
            {t('chat.viewOnce')}
          </Text>
          {footer ? <View style={{ marginStart: 'auto' }}>{footer}</View> : null}
        </View>
      </View>
      <TouchableOpacity
        onLongPress={onLongPress}
        onPress={() => {
          const player = playerRef.current;
          if (!player) return;
          if (playing) player.pause();
          else {
            stopSharedVoice();
            player.play();
          }
        }}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: mine ? 'rgba(255,255,255,0.22)' : colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Ionicons name={playing ? 'pause' : 'play'} size={17} color={colors.onPrimary} />
      </TouchableOpacity>
    </View>
  );
}

const MessageBubble = React.memo(function MessageBubble({
  m,
  mine,
  myId,
  story,
  replyName,
  replySnippet,
  replyIcon,
  reactions,
  onMediaPress,
  onLongPress,
  onReactionPicker,
  onQuotePress,
  highlighted,
  dataSaver,
  receiptsOn,
  forceLoad,
  onLoadMedia,
  nextVoiceId,
  senderAvatarUri,
  senderName,
  nowMs,
  onViewOncePress,
  viewOnceUri,
  viewOnceBusy,
  viewOnceCanRetry,
  onViewOnceVoiceFinished,
}: {
  m: Message;
  mine: boolean;
  /** هويتي الفعّالة — لفك الوسائط المشفرة بالمفتاح المشترك */
  myId: string;
  /** الستوري الأصلية لرد الستوري — undefined لسه متجابتش، null اتمسحت */
  story?: Story | null;
  replyName?: string;
  replySnippet?: string;
  replyIcon?: 'mic-outline' | 'image-outline' | 'videocam-outline' | 'albums-outline' | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  onMediaPress: (url: string, kind: 'image' | 'video') => void;
  onLongPress: (m: Message, rect?: BubbleRect, extras?: BubbleExtras) => void;
  /** ضغطتين على الرسالة أو دوس كبسولة التفاعل: شريط رموز التفاعل بس */
  onReactionPicker: (m: Message, rect?: BubbleRect, extras?: BubbleExtras) => void;
  /** الضغطة على اقتباس الرد — بتنطّ للرسالة الأصلية (زي واتساب) */
  onQuotePress?: (replyToId: string) => void;
  /** متظللة بعد النطّ ليها من اقتباس (وميض ذهبي مؤقت) */
  highlighted?: boolean;
  /** توفير البيانات: الصورة متنزلش تلقائيًا لحد ما المستخدم يدوس عليها */
  dataSaver: boolean;
  /** علامات القراءة ملوّنة — مقفولة عند أي طرف أو طلب لسه متقبّلش = رمادية */
  receiptsOn: boolean;
  /** المستخدم داس "تحميل" على الصورة دي */
  forceLoad: boolean;
  onLoadMedia: (id: string) => void;
  /** الفويس اللي بعده مباشرة في سلسلة متصلة — null = مفيش تشغيل تلقائي */
  nextVoiceId?: string | null;
  /** صورة/اسم صاحب الرسالة — لفقاعات الفويس (صورة + شارة ميك) */
  senderAvatarUri?: string | null;
  senderName?: string;
  /** ساعة الشاشة لحساب انتهاء مرة واحدة */
  nowMs?: number;
  onViewOncePress?: (m: Message) => void;
  /** ملف جلسة تشغيل فويس مرة واحدة الجارية لهذه الرسالة */
  viewOnceUri?: string | null;
  viewOnceBusy?: boolean;
  /** اتفتحت خادميًا وتجهيز العرض فشل — الدوسة بتحاول تاني */
  viewOnceCanRetry?: boolean;
  onViewOnceVoiceFinished?: (m: Message) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  /** مرجع الفقاعة لقياسها الحقيقي لحظة الضغطة المطولة */
  const bubbleRef = useRef<any>(null);
  const measureThen = (
    cb: (m: Message, rect?: BubbleRect, extras?: BubbleExtras) => void,
  ) => {
    const extras: BubbleExtras = { mine, story, replyName, replySnippet, replyIcon };
    const node = bubbleRef.current;
    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow((x: number, y: number, width: number, height: number) =>
        cb(m, { x, y, width, height }, extras),
      );
    } else {
      cb(m, undefined, extras);
    }
  };
  const handleLongPress = () => measureThen(onLongPress);
  const openReactionPicker = () => {
    if (!m.is_deleted) measureThen(onReactionPicker);
  };
  // ضغطتين على الرسالة تفتح شريط رموز التفاعل (قرار Alex زي
  // واتساب في التفاعل الواحد) — والضغطة الواحدة على الصورة/
  // الفيديو بتفتح العارض بعد مهلة الضغطتين عشان ما تفتحش بالغلط
  const lastTapRef = useRef(0);
  const singleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (singleTimerRef.current) clearTimeout(singleTimerRef.current);
    },
    [],
  );
  const handleTap = (singleAction?: () => void) => {
    if (m.is_deleted) {
      singleAction?.();
      return;
    }
    const now = Date.now();
    if (now - lastTapRef.current < 340) {
      lastTapRef.current = 0;
      if (singleTimerRef.current) {
        clearTimeout(singleTimerRef.current);
        singleTimerRef.current = null;
      }
      openReactionPicker();
    } else {
      lastTapRef.current = now;
      if (singleAction) {
        if (singleTimerRef.current) clearTimeout(singleTimerRef.current);
        singleTimerRef.current = setTimeout(() => {
          singleTimerRef.current = null;
          singleAction();
        }, 350);
      }
    }
  };
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  /** رابط صورة غلاف الفيديو — null للفيديوهات القديمة (من غير غلاف) */
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  const isViewOnce =
    !!m.view_once &&
    !m.is_deleted &&
    (m.type === 'image' || m.type === 'video' || m.type === 'voice');
  const viewOnceOpened = !!m.viewed_at && !viewOnceCanRetry;
  const viewOnceExpired =
    isViewOnce &&
    !viewOnceOpened &&
    !!m.view_once_expires_at &&
    new Date(m.view_once_expires_at).getTime() <= (nowMs ?? 0);
  const viewOnceCanOpen =
    isViewOnce && !mine && !viewOnceOpened && !viewOnceExpired && !viewOnceUri;

  // فويس مرة واحدة اتفتح عندي = اشتغل واتسمع (المشغّل بيبدأ فورًا):
  // علّمه محليًا وخادميًا عشان المايك يزرق عند الطرفين، حتى لو
  // الفتح حصل قبل ما played_at يبقى موجود/متزامن.
  useEffect(() => {
    if (
      m.type === 'voice' &&
      m.view_once &&
      !mine &&
      viewOnceOpened &&
      !m.played_at
    ) {
      markVoiceListened(myId, m.id);
      void markVoicePlayed(m.id, myId);
    }
  }, [m.type, m.view_once, m.id, m.played_at, mine, viewOnceOpened, myId]);

  useEffect(() => {
    let live = true;
    // مرة واحدة: مفيش تنزيل ولا عرض قبل دوسة الفتح أبدًا
    if (m.view_once) {
      return () => {
        live = false;
      };
    }
    // وضع توفير البيانات: متنزلش الصورة إلا لما المستخدم يدوس عليها
    if (dataSaver && m.type === 'image' && !forceLoad) {
      return () => {
        live = false;
      };
    }
    if (m.type === 'image' && m.media_path) {
      const resolve =
        m.enc_version === 3
          ? resolveEncryptedMediaUri(myId, m)
          : mediaSignedUrl('chat-media', m.media_path);
      resolve.then((u) => {
        if (live) setMediaUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [m, m.type, m.media_path, m.id, m.view_once, dataSaver, forceLoad, myId]);

  useEffect(() => {
    let live = true;
    if (m.type === 'video' && !m.view_once && m.thumbnail_path) {
      mediaSignedUrl('chat-media', m.thumbnail_path).then((u) => {
        if (live) setThumbUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [m.type, m.thumbnail_path, m.view_once]);

  /** رابط صورة الستوري الأصلية لرد الستوري (صورة بس) */
  const [storyThumbUrl, setStoryThumbUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (story?.type === 'image' && story.media_path) {
      storySignedUrl(story.media_path).then((u) => {
        if (live) setStoryThumbUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [story?.type, story?.media_path]);

  const time = formatTimeAr(m.created_at);

  /** إيموجي بس من غير كلام ولا رد — من غير فقاعة (زي واتساب) */
  const emojiOnly =
    m.type === 'text' && !m.is_deleted && !m.reply_to_id && isEmojiOnly(m.body ?? '');
  const emojiCount = emojiOnly
    ? Array.from((m.body ?? '').trim().replace(/[\uFE0F\u200D]/g, '')).length
    : 0;

  /** وسائط (صورة/فيديو) مش محذوفة — بتترسم من غير فقاعة خالص (زي واتساب):
   *  الوسيط نفسه هو الفقاعة، والوقت فوقه. المحذوفة بتفضل نص في فقاعة. */
  const isMedia = (m.type === 'image' || m.type === 'video') && !m.is_deleted && !m.view_once;
  /** تعليق الوسائط: نص عادي في body لو موجود. */
  const captionText =
    (m.type === 'image' || m.type === 'video') && m.body ? m.body : null;
  const mediaCaption = isMedia ? captionText : null;

  /** شريط اقتباس الرد — نفسه فوق الوسائط وفوق النص (من غير فقاعة للوسائط) */
  const quoteStrip =
    !m.is_deleted && m.reply_to_id ? (
      <TouchableOpacity
        style={[styles.quote, mine ? styles.quoteMine : styles.quoteOther]}
        activeOpacity={0.7}
        onPress={() => m.reply_to_id && onQuotePress?.(m.reply_to_id)}
        onLongPress={handleLongPress}>
        <Text
          style={[styles.quoteName, mine && { color: MINE_TEXT }]}
          numberOfLines={1}>
          {replyName ?? ''}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {replyIcon ? (
            <Ionicons
              name={replyIcon}
              size={13}
              color={mine ? MINE_TEXT : colors.muted}
            />
          ) : null}
          <Text
            style={[styles.quoteText, { flexShrink: 1 }, mine && { color: MINE_TEXT }]}
            numberOfLines={1}>
            {replySnippet ?? ''}
          </Text>
        </View>
      </TouchableOpacity>
    ) : null;
  /** معاينة مصغّرة للستوري الأصلية فوق رد الستوري — الضغطة بتفتح
   *  الستوري؛ المنتهية (24 ساعة) أو الممسوحة بتعرض "القصة دي انتهت".
   *  story === undefined يعني لسه متجابتش (متظهرش حاجة لحد ما توصل). */
  const storyExpired = story?.expired ?? false;
  const onStoryPress = () => {
    if (!story || storyExpired) {
      appAlert(t('misc.storyExpiredTitle'), t('misc.storyExpiredBody'));
      return;
    }
    router.push({
      pathname: '/story-viewer',
      params: { userId: story.user_id, storyId: story.id },
    });
  };
  const storyStrip =
    !m.is_deleted && m.story_id ? (
      story === undefined ? null : story === null || storyExpired ? (
        <TouchableOpacity
          style={[styles.storyStrip, mine ? styles.quoteMine : styles.quoteOther]}
          activeOpacity={0.7}
          onPress={onStoryPress}
          onLongPress={handleLongPress}>
          <Ionicons name="time-outline" size={16} color={colors.muted} />
          <Text style={styles.storyStripExpired}>{t('misc.storyExpiredTitle')}</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={[styles.storyStrip, mine ? styles.quoteMine : styles.quoteOther]}
          activeOpacity={0.7}
          onPress={onStoryPress}
          onLongPress={handleLongPress}>
          {story.type === 'image' ? (
            storyThumbUrl ? (
              <Image source={{ uri: storyThumbUrl }} style={styles.storyThumb} resizeMode="contain" />
            ) : (
              <View style={[styles.storyThumb, styles.storyThumbPlaceholder]}>
                <Ionicons name="image-outline" size={18} color={colors.muted} />
              </View>
            )
          ) : (
            <View style={[styles.storyThumb, styles.storyThumbPlaceholder]}>
              <Ionicons name="document-text-outline" size={18} color={colors.accent} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={[styles.storyStripLabel, mine && { color: MINE_TEXT }]}>
            {t('misc.replyToStory')}
          </Text>
            {story.type === 'text' && story.body ? (
              <Text
              style={[styles.storyStripText, mine && { color: MINE_TEXT }]}
              numberOfLines={1}>
                {story.body}
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>
      )
    ) : null;
  /** التفاعلات: كبسولة صغيرة مضغوطة تحت الرسالة بالكامل (قرار
      Alex — مش راكبة على حرفها)، والفقاعة بتاخد مسافة محجوزة
      تحتها عشان ما تزحمش الرسالة اللي بعدها. تفاعل واحد لكل
      شخص: أقصاها رمزين مختلفين، أو رمز واحد بعدده لو الطرفين
      اختاروا نفس الرمز. دوس الكبسولة يفتح شريط الرموز للتغيير
      أو الإلغاء زي واتساب. */
  const reactionBadgeEl = reactions.length ? (
    <TouchableOpacity
      style={[styles.reactionBadge, reactedByMe(reactions) && styles.reactionBadgeMine]}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`${t('chat.reactionsSummary')}: ${reactionSummaryText(reactions)}${reactedByMe(reactions) ? `، ${t('chat.youReacted')}` : ''}`}
      onLongPress={handleLongPress}
      onPress={openReactionPicker}>
      <Text style={styles.reactionBadgeText}>{reactionSummaryText(reactions)}</Text>
    </TouchableOpacity>
  ) : null;
  /** الوقت + التعديل — وعلامتا القراءة أيقونة خط رفيع صغيرة جنبه
      جوه الفقاعة (وفوق الوسائط في حبّة الوقت) زي المعاينة */
  const metaText = `${time}${m.edited_at ? ` • ${t('chat.edited')}` : ''}`;
  // حالات الصح (طلب Alex): اتبعتت = علامة واحدة هادية، وصلت
  // جهاز المستلم فعلًا (delivered_at خادمي) = علامتين بدون لون،
  // اتقرت = علامتين سماوي مضيء
  const status = messageStatus(m, receiptsOn);
  const delivered = status !== 'sent';
  const read = status === 'seen';
  const ticksEl =
    mine && !m.is_deleted ? (
      <View
        accessible
        accessibilityLabel={t(
          read ? 'chat.seen' : delivered ? 'chat.statusDelivered' : 'chat.statusSent',
        )}>
        <Ionicons
          name={delivered ? 'checkmark-done' : 'checkmark'}
          size={16}
          color={read ? '#7DD3FC' : 'rgba(255,255,255,0.65)'}
          style={{ opacity: read ? 1 : 0.85 }}
        />
      </View>
    ) : null;
  /** الوقت + العلامات في نفس سطر محتوى الفويس/مرة واحدة — من غير
   *  سطر منفصل تحت يطوّل الفقاعة ويسيب فراغ فاضي */
  const metaFooter = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Text style={[styles.time, mine && { color: MINE_TEXT }]}>{metaText}</Text>
      {ticksEl}
    </View>
  );
  /** شريط تعليق مدمج تحت الصورة داخل نفس الفقاعة: التعليق يمين،
   *  والوقت وعلامتا القراءة شمال (زي صورة Alex) */
  const captionBar = mediaCaption ? (
    <View style={[styles.captionBar, mine ? styles.captionBarMine : styles.captionBarOther]}>
      <Text style={[styles.captionText, mine && { color: MINE_TEXT }]}>{mediaCaption}</Text>
      <View style={styles.captionMeta}>
        <Text style={[styles.time, mine && { color: MINE_TEXT }]}>{metaText}</Text>
        {ticksEl}
      </View>
    </View>
  ) : null;

  const bubbleStyle: StyleProp<ViewStyle> = [
    styles.bubble,
    mine ? styles.bubbleMine : styles.bubbleOther,
    highlighted ? styles.bubbleHighlight : null,
    // الريأكشن متداخل مع حافة الفقاعة السفلية — مسافة تحتها عشان
    // ميغطيش الرسالة اللي بعدها (زي المعاينة)
    reactions.length ? { marginBottom: 31 } : null,
    // فقاعة الفويس مضغوطة الارتفاع: حشو أقل من فقاعة النص
    m.type === 'voice' || isViewOnce ? { paddingTop: 6, paddingBottom: 5, paddingHorizontal: 10 } : null,
  ];
  const bubbleInner = (
    <>
        {quoteStrip}
        {storyStrip}
        {m.is_deleted ? (
          <Text style={styles.deleted}>{t('chats.deleted')}</Text>
        ) : m.type === 'text' ? (
          <>
            <>
                <EnrichedMessageText text={m.body ?? ''} style={{ ...styles.msgText, ...(mine ? { color: MINE_TEXT } : null) }} linkColor={mine ? MINE_TEXT : colors.primaryBright} />
                {(() => {
                  const url = extractUrl(m.body);
                  return url ? (
                    <LinkPreview url={url} mine={mine} onLongPress={handleLongPress} />
                  ) : null;
                })()}
            </>
          </>
        ) : isViewOnce && (m.type === 'image' || m.type === 'video') ? (
          <TouchableOpacity
            disabled={!viewOnceCanOpen || viewOnceBusy}
            onPress={() => onViewOncePress?.(m)}
            onLongPress={handleLongPress}
            activeOpacity={0.85}
            style={[
              styles.viewOnceRow,
              (viewOnceOpened || viewOnceExpired) && styles.viewOnceFaded,
            ]}>
            <OnceIcon
              size={32}
              active={!viewOnceOpened && !viewOnceExpired}
              dashed={viewOnceOpened || viewOnceExpired}
              onPurple={mine}
            />
            <View>
              <Text
                style={[
                  styles.viewOnceTitle,
                  { color: mine ? MINE_TEXT : colors.text },
                ]}>
                {m.type === 'video' ? t('chat.viewOnceVideo') : t('chat.viewOncePhoto')}
              </Text>
              <Text
                style={[
                  styles.viewOnceSub,
                  { color: mine ? MINE_TEXT : colors.muted },
                ]}>
                {viewOnceOpened
                  ? t('chat.viewOnceOpened')
                  : viewOnceExpired
                    ? t('chat.viewOnceExpired')
                    : t('chat.viewOnce')}
              </Text>
              {captionText ? (
                <Text
                  style={[
                    styles.viewOnceSub,
                    { color: mine ? MINE_TEXT : colors.text },
                  ]}>
                  {captionText}
                </Text>
              ) : null}
            </View>
            <View style={{ marginStart: 'auto', alignSelf: 'flex-end' }}>{metaFooter}</View>
          </TouchableOpacity>
        ) : isViewOnce && m.type === 'voice' ? (
          viewOnceUri ? (
            <ViewOnceVoicePlayer
              uri={viewOnceUri}
              durationSec={m.voice_duration}
              waveform={m.waveform}
              mine={mine}
              avatarUri={senderAvatarUri}
              avatarName={senderName}
              onFinished={() => onViewOnceVoiceFinished?.(m)}
              onLongPress={handleLongPress}
              footer={metaFooter}
            />
          ) : (
            <View
              style={[
                styles.viewOnceRow,
                (viewOnceOpened || viewOnceExpired) && styles.viewOnceFaded,
              ]}>
              <View style={{ width: 40, height: 40 }}>
                <Avatar uri={senderAvatarUri} name={senderName} size={40} />
                <View
                  style={{
                    position: 'absolute',
                    bottom: -2,
                    end: -2,
                    width: 19,
                    height: 19,
                    borderRadius: 10,
                    backgroundColor: colors.bg,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Ionicons name="mic-outline" size={12} color={m.played_at || viewOnceOpened ? '#38BDF8' : colors.muted} />
                </View>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <VoiceWaveform
                  waveform={m.waveform}
                  durationSec={m.voice_duration}
                  progress={0}
                  mine={mine}
                />
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    marginTop: 1,
                  }}>
                  <Text
                    style={{
                      color: mine ? MINE_TEXT : colors.muted,
                      fontSize: 12,
                      fontVariant: ['tabular-nums'],
                    }}>
                    {`${Math.floor((m.voice_duration ?? 0) / 60)}:${String(Math.floor((m.voice_duration ?? 0) % 60)).padStart(2, '0')}`}
                  </Text>
                  <OnceIcon size={17} active onPurple={mine} />
                  <Text
                    style={{
                      color: mine ? MINE_TEXT : colors.muted,
                      fontSize: 11.5,
                    }}>
                    {viewOnceOpened
                      ? t('chat.viewOnceOpened')
                      : viewOnceExpired
                        ? t('chat.viewOnceExpired')
                        : t('chat.viewOnce')}
                  </Text>
                  <View style={{ marginStart: 'auto' }}>{metaFooter}</View>
                </View>
              </View>
              <TouchableOpacity
                disabled={!viewOnceCanOpen || viewOnceBusy}
                onPress={() => onViewOncePress?.(m)}
                onLongPress={handleLongPress}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: mine ? 'rgba(255,255,255,0.22)' : colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: viewOnceCanOpen ? 1 : 0.45,
                }}>
                <Ionicons name="play" size={17} color={colors.onPrimary} />
              </TouchableOpacity>
            </View>
          )
        ) : m.type === 'post' ? (
          <>
            <SharedPostCard
              postId={m.shared_post_id ?? null}
              mine={mine}
              onLongPress={handleLongPress}
            />
            {m.body ? (
              <Text
                style={[styles.msgText, mine && { color: MINE_TEXT }, { marginTop: 6 }]}>
                {m.body}
              </Text>
            ) : null}
          </>
        ) : m.type === 'voice' ? (
          <VoiceBubble
            messageId={m.id}
            mediaPath={m.media_path}
            encryptedClientId={m.enc_version === 3 ? m.client_id : null}
            durationSec={m.voice_duration}
            waveform={m.waveform}
            mine={mine}
            nextVoiceId={nextVoiceId}
            avatarUri={senderAvatarUri}
            avatarName={senderName}
            subLabel={m.view_once ? t('chat.viewOnce') : undefined}
            listened={!!m.played_at}
            onLongPress={handleLongPress}
            footer={metaFooter}
          />
        ) : null}
        {m.type === 'voice' || isViewOnce ? null : (
          <View style={styles.metaRow}>
            <Text style={[styles.time, mine && { color: MINE_TEXT }]}>
              {metaText}
            </Text>
            {ticksEl}
          </View>
        )}
        {reactionBadgeEl}
    </>
  );
  if (emojiOnly) {
    return (
      <TouchableOpacity
        onLongPress={handleLongPress}
        onPress={() => handleTap()}
        activeOpacity={0.85}>
        <View ref={bubbleRef}>
          <View style={[styles.emojiOnlyWrap, mine ? styles.emojiOnlyMine : styles.emojiOnlyOther]}>
          <Text
            style={{
              fontSize: emojiCount === 1 ? 56 : 44,
              lineHeight: emojiCount === 1 ? 64 : 52,
            }}>
            {m.body}
          </Text>
          <View style={styles.emojiOnlyMeta}>
            <Text style={styles.emojiOnlyTime}>{metaText}</Text>
            {ticksEl}
            {reactions.length ? (
              <TouchableOpacity
                style={[styles.emojiOnlyBadge, reactedByMe(reactions) && styles.reactionBadgeMine]}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${t('chat.reactionsSummary')}: ${reactionSummaryText(reactions)}${reactedByMe(reactions) ? `، ${t('chat.youReacted')}` : ''}`}
                onLongPress={handleLongPress}
                onPress={openReactionPicker}>
                <Text style={styles.reactionBadgeText}>{reactionSummaryText(reactions)}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  }
  /** وسائط من غير فقاعة خالص (زي واتساب): لا تدرج للمرسلة ولا زجاج
   *  للمستلمة، لا حدود ولا padding — الصورة/الفيديو نفسه هو الفقاعة،
   *  والوقت حبّة فوقه. شريط الاقتباس فوق الوسيط زي ما هو. */
  if (isMedia) {
    return (
      <TouchableOpacity
        onLongPress={handleLongPress}
        onPress={() => handleTap()}
        activeOpacity={0.85}>
        <View ref={bubbleRef}>
          <View
            style={[
              highlighted ? styles.mediaHighlight : undefined,
              reactions.length ? { marginBottom: 31 } : undefined,
            ]}>
            {quoteStrip}
            {m.type === 'image' ? (
              dataSaver && !forceLoad ? (
                <TouchableOpacity
                  onPress={() => handleTap(() => onLoadMedia(m.id))}
                  onLongPress={handleLongPress}
                  style={styles.tapToLoad}>
                  <Ionicons name="image-outline" size={30} color={colors.muted} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Ionicons name="download-outline" size={14} color={colors.muted} />
                    <Text style={styles.tapToLoadText}>{t('chat.tapToLoad')}</Text>
                  </View>
                  <View style={styles.mediaTime}>
                    <Text style={styles.mediaTimeText}>{metaText}</Text>
                    {ticksEl}
                  </View>
                </TouchableOpacity>
              ) : mediaUrl ? (
                <View style={mediaCaption ? styles.mediaCaptionWrap : undefined}>
                  <TouchableOpacity
                    onPress={() => handleTap(() => onMediaPress(mediaUrl, 'image'))}
                    onLongPress={handleLongPress}>
                    <Image
                      source={{ uri: mediaUrl }}
                      style={[styles.mediaImg, mediaCaption ? styles.mediaImgCaption : undefined]}
                      resizeMode="cover"
                    />
                    {mediaCaption ? null : (
                      <View style={styles.mediaTime}>
                        <Text style={styles.mediaTimeText}>{metaText}</Text>
                        {ticksEl}
                      </View>
                    )}
                  </TouchableOpacity>
                  {captionBar}
                </View>
              ) : (
                // مكان محجوز بنفس مقاس الصورة بالظبط قبل ما توصل،
                // فالمسافة حواليها ثابتة ومفيش قفزة لما تتحمل
                <View style={[styles.mediaImg, styles.mediaPlaceholder]}>
                  <Ionicons name="image-outline" size={30} color={colors.muted} />
                  <View style={styles.mediaTime}>
                    <Text style={styles.mediaTimeText}>{metaText}</Text>
                    {ticksEl}
                  </View>
                </View>
              )
            ) : (
              <View style={mediaCaption ? styles.mediaCaptionWrap : undefined}>
              <TouchableOpacity
                onPress={() =>
                  handleTap(() => {
                    if (mediaUrl) onMediaPress(mediaUrl, 'video');
                  })
                }
                onLongPress={handleLongPress}>
                <View style={[styles.mediaImg, styles.videoTile]}>
                  {thumbUrl ? (
                    <Image
                      source={{ uri: thumbUrl }}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                    />
                  ) : null}
                  <View style={styles.videoPlayBadge}>
                    <Ionicons
                      name="videocam-off-outline"
                      size={26}
                      color={colors.white}
                    />
                  </View>
                  <Text style={styles.videoOverlay}>{t('chats.video')}</Text>
                  {mediaCaption ? null : (
                    <View style={styles.mediaTime}>
                      <Text style={styles.mediaTimeText}>{metaText}</Text>
                      {ticksEl}
                    </View>
                  )}
                </View>
              </TouchableOpacity>
              {captionBar}
              </View>
            )}
            {reactionBadgeEl}
          </View>
        </View>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity
      onLongPress={handleLongPress}
      onPress={() => handleTap()}
      activeOpacity={0.85}>
      <View ref={bubbleRef}>
        {mine ? (
          <LinearGradient
            colors={[colors.accent, colors.primary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={bubbleStyle}>
            {bubbleInner}
          </LinearGradient>
        ) : (
          <View style={bubbleStyle}>{bubbleInner}</View>
        )}
      </View>
    </TouchableOpacity>
  );
});


/** فقاعة رسالة معلّقة (أوفلاين): شفافة شوية، بعلامة ساعة، بتتبعت لما النت يرجع */
const PendingBubble = React.memo(function PendingBubble({ item, onRetry, gap }: { item: OutboxItem; onRetry: (localId: string) => void; gap: number }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [uploadRatio, setUploadRatio] = useState<number | null>(() =>
    item.type === 'text' ? null : outboxProgressOf(item.localId),
  );
  useEffect(() => {
    if (item.type === 'text') return;
    return onOutboxProgress((localId, ratio) => {
      if (localId === item.localId) setUploadRatio(ratio);
    });
  }, [item.localId, item.type]);
  const uploadPct = uploadRatio === null ? null : Math.round(uploadRatio * 100);
  const isMedia = item.type === 'image' || item.type === 'video';
  // حل تلقائي صامت: الفقاعة بساعة انتظار هادية بلا أي كلمة،
  // مفيش حالة فشل ولا طلب تدخل — الإعادة شغالة في الخلفية.
  const failed = false;
  const label =
    item.type === 'text'
      ? item.body ?? ''
      : item.type === 'voice'
        ? t('chat.voiceNote')
        : t('chat.photo');
  // إيموجي بس معلّق: من غير فقاعة زي واتساب
  if (item.type === 'text' && isEmojiOnly(item.body ?? '')) {
    return (
      <Pressable
        disabled={!failed}
        onPress={() => onRetry(item.localId)}
        style={{
          alignSelf: 'flex-end',
          maxWidth: '80%',
          marginBottom: gap,
          opacity: failed ? 1 : 0.65,
        }}>
        <Text style={{ fontSize: 48, lineHeight: 56 }}>{item.body}</Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 3,
            marginTop: 3,
          }}>
          <Ionicons name={failed ? 'alert-circle-outline' : 'time-outline'} size={11} color={failed ? colors.danger : colors.muted} />
        </View>
      </Pressable>
    );
  }
  // صورة معلّقة: الصورة نفسها من الملف المحلي فورًا (مش أيقونة
  // أي كلمة) وساعة هادية فوقها — الرفع شغال في الخلفية
  if (item.type === 'image' && item.localUri) {
    return (
      <Pressable
        disabled={!failed}
        onPress={() => onRetry(item.localId)}
        style={{ alignSelf: 'flex-end', maxWidth: '80%', marginBottom: gap }}>
        <Image
          source={{ uri: item.localUri }}
          style={[styles.mediaImg, { opacity: failed ? 1 : 0.85 }]}
          resizeMode="cover"
        />
        <View style={styles.mediaTime}>
          <Ionicons
            name={failed ? 'alert-circle-outline' : 'time-outline'}
            size={11}
            color={failed ? colors.danger : colors.white}
          />
          {uploadPct !== null ? (
            <Text style={{ color: colors.white, fontSize: 11, fontWeight: '700' }}>{uploadPct}%</Text>
          ) : null}
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable
      disabled={!failed}
      onPress={() => onRetry(item.localId)}
      style={{
        alignSelf: 'flex-end',
        maxWidth: '80%',
        marginBottom: gap,
        opacity: failed ? 1 : 0.85,
      }}>
      <LinearGradient
        colors={[colors.accent, colors.primary]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.bubble,
          styles.bubbleMine,
          item.type === 'voice' && {
            justifyContent: 'center',
            paddingHorizontal: 10,
            paddingTop: 6,
            paddingBottom: 5,
          },
        ]}>
        {isMedia ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="image-outline" size={16} color={MINE_TEXT} />
            <Text style={[styles.msgText, { color: MINE_TEXT }]}>{label}</Text>
          </View>
        ) : item.type === 'voice' ? (
          // فويس معلّق بالحجم المريح السابق زي فقاعة الفويس
          // المرسلة: عرض 224–268 على قد المدة، موجة تملأ
          // المساحة، ومدة/ساعة/نسبة في سطر مرتب تحتها.
          <View
            style={{
              width: Math.round(
                224 +
                  Math.min(1, Math.max(0, ((item.durationSec ?? 0) - 2) / 58)) * 44,
              ),
              maxWidth: '100%',
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <VoiceWaveform
                  waveform={item.waveform ?? null}
                  durationSec={item.durationSec ?? null}
                  progress={0}
                  mine
                />
              </View>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: 'rgba(255,255,255,0.22)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}>
                <Ionicons name="time-outline" size={18} color={colors.onPrimary} />
              </View>
            </View>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                marginTop: 1,
              }}>
              <Text style={[styles.time, { color: MINE_TEXT, fontVariant: ['tabular-nums'] }]}>
                {`${Math.floor((item.durationSec ?? 0) / 60)}:${String(Math.floor((item.durationSec ?? 0) % 60)).padStart(2, '0')}`}
              </Text>
              {uploadPct !== null ? (
                <Text style={{ color: colors.onPrimary, fontSize: 11, fontWeight: '700' }}>
                  {uploadPct}%
                </Text>
              ) : null}
            </View>
          </View>
        ) : (
          <Text style={[styles.msgText, { color: MINE_TEXT }]}>{label}</Text>
        )}
        {item.type !== 'voice' ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 3,
              marginTop: 3,
            }}>
            <Ionicons name={failed ? 'alert-circle-outline' : 'time-outline'} size={11} color={colors.onPrimary} />
            {uploadPct !== null && item.type !== 'text' ? (
              <Text style={{ color: colors.onPrimary, fontSize: 11, fontWeight: '700' }}>{uploadPct}%</Text>
            ) : null}
          </View>
        ) : null}
      </LinearGradient>
    </Pressable>
  );
});

const makeStyles = (colors: ThemeColors) => {
  // اتجاه الواجهة وقت إنشاء الستايلات — بيتعاد حسابه مع كل ريندر
  // (وبتتغير اللغة بيعيد تحميل الشجرة كلها فالقيمة بتتحدث)
  const rtl = isAppRTL();
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  /** الترويسة زجاجية ناعمة (شكل ٣): سطح شفاف خفيف فوق التدرج
   *  وحد سفلي رفيع — بلا بنفسجي، البنفسجي للمهم بس */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    minHeight: 60,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceLight,
  },
  backBtn: { paddingHorizontal: 2, paddingVertical: 2 },
  headerIconBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  /** نقطة «متصل الآن» على صورة الهيدر (زي المعاينة) */
  onlineDot: {
    position: 'absolute',
    bottom: 1,
    end: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.success,
    borderWidth: 2.5,
    borderColor: colors.bg,
  },
  /** بحث داخل الشات: صف تحت الترويسة فيه حقل + عدّاد + أسهم تنقّل */
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceLight,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md },
  searchCount: { color: colors.muted, fontSize: fonts.sizes.sm },
  /** تلميح الشات الفاضي: أيقونة خط رفيع + عنوان + سطر هادي في النص */
  emptyChatHint: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    start: 0,
    end: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xxl,
    paddingTop: 120,
    paddingBottom: 140,
  },
  emptyChatTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  emptyChatText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    lineHeight: 22,
    textAlign: 'center',
  },
  /** شريط الرسايل المثبتة: تحت الترويسة — شرايح قابلة للسكرول،
   *  الضغطة بتنطّ للرسالة الأصلية */
  pinnedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceLight,
  },
  /** ملحوظة التشفير فوق الرسايل — قفل خط رفيع + سطر صغير هادي في النص */
  /** بانر فشل تحميل الرسائل — ضغطة تعيد المحاولة فورًا */
  loadFailedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceLight,
  },
  loadFailedText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    flexShrink: 1,
  },
  pinnedBarTitle: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  pinnedChip: {
    backgroundColor: colors.card,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginEnd: spacing.sm,
    maxWidth: 180,
  },
  pinnedChipText: { color: colors.muted, fontSize: fonts.sizes.sm },
  headerAvatar: { width: 38, height: 38, borderRadius: 19 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerName: { color: colors.text, fontSize: 16, fontWeight: fonts.weights.bold },
  statusTyping: { color: colors.success, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
  statusTypingRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  headerTypingDots: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 12 },
  headerTypingDot: { width: 5, height: 5, borderRadius: 2.5 },
  /** «متصل الآن» في هيدر الشات — من الثيم مش لون ثابت: أخضر غامق
   *  في النهار (واضح على الزجاج الفاتح ومريح للعين) وأخضر ساطع
   *  في الوضع الليلي؛ اللون الفاتح الثابت #4ade80 كان بيبهت في النهار */
  statusOnline: { color: colors.success, fontSize: fonts.sizes.xs, marginTop: 1 },
  statusSeen: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 1 },
  /** شارة التفاعل: كبسولة صلبة هادية متداخلة مع حافة الفقاعة السفلية
   *  (زي المعاينة) — خلفية صلبة من الثيم بلا شفافية ولا توهج */
  reactionBadge: {
    position: 'absolute',
    bottom: -27,
    start: 10,
    backgroundColor: colors.tabBar,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  reactionBadgeText: { fontSize: 12.5, color: colors.text },
  /** تفاعلي أنا مميز بحد بنفسجي هادي — من غير توهج ولا زحمة */
  reactionBadgeMine: {
    borderWidth: 1,
    borderColor: colors.primaryBright,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,0,8,0.6)',
    justifyContent: 'flex-end',
    // على الويب: ثبّت الخلفية على الشاشة — من غيره حاوية الـ Modal
    // بتتمدد بطول الصفحة والورقة بتنزل تحت وبتتقص (قايمة الشات الـ 6 عناصر)
    ...(Platform.OS === 'web'
      ? ({ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 } as unknown as ViewStyle)
      : null),
  },
  sheet: {
    // خلفية صلبة هادية — لا شفافية ولا توهج
    backgroundColor: colors.tabBar,
    borderRadius: 24,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    // على الشاشات العريضة الورقة بعرض محدود ومتمركزة بدل ما تملأ العرض كله
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    // حد أقصى للارتفاع + مسافة من حافة الشاشة عشان القايمة الطويلة ما تتقصش
    maxHeight: '88%',
    marginBottom: spacing.lg,
  },
  emojiRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: spacing.sm,
    marginBottom: spacing.xs,
  },
  /** خلفية الضغطة المطولة: تمويه + تعتيم فوق الشات كله */
  liftBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
    ...(Platform.OS === 'web'
      ? ({ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 } as unknown as ViewStyle)
      : null),
  },
  liftDim: { backgroundColor: 'rgba(3,0,8,0.28)' },
  /** مجموعة البروز: تفاعلات + فقاعة + قائمة بفجوات 14 (المعاينة) */
  liftGroup: { position: 'absolute', gap: 10 },
  liftBubbleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
    elevation: 10,
  },
  /** قائمة إجراءات أصغر تحت الفقاعة محاذاة يمين (عرض 208، صف 44) */
  actionMenu: {
    width: 208,
    maxWidth: '92%',
    backgroundColor: colors.sheet,
    borderRadius: 18,
    padding: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 18,
    elevation: 10,
  },
  actionRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 12,
  },
  actionRowText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    textAlign: rtl ? 'right' : 'left',
  },
  /** كبسولة حالة الرسالة في الضغطة المطولة — سطح هادي من الثيم */
  messageStatusPill: {
    minHeight: 36,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.sheet,
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  messageStatusText: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
    flexShrink: 1,
  },
  /** منتقي التفاعل: كبسولة صلبة فوق الفقاعة نفسها (المعاينة) */
  reactionPicker: {
    // 5 أزرار 44 + فجوات وحشو — عرض يكفي هدف لمس 44 لكل إيموجي
    width: 254,
    maxWidth: '94%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.sheet,
    borderRadius: radius.full,
    paddingVertical: 5,
    paddingHorizontal: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 10,
  },
  emojiBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceLight,
  },
  emojiBtnActive: { borderWidth: 1.5, borderColor: colors.accent },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 13,
  },
  sheetRowText: { color: colors.text, fontSize: fonts.sizes.md, textAlign: rtl ? 'right' : 'left' },
  replyAction: {
    width: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.lg,
  },
  replyBarName: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  /** زرار إلغاء الرد/التعديل — دايرة هادية × رمادية */
  barCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBarText: { color: colors.text, fontSize: fonts.sizes.sm, marginTop: 1 },
  quote: {
    borderStartWidth: 3,
    borderStartColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    marginBottom: 5,
  },
  /** خلفية الاقتباس/الستوري جوه الفقاعة: أفتح سنة من الفقاعة نفسها */
  quoteMine: { backgroundColor: 'rgba(255,255,255,0.18)' },
  quoteOther: { backgroundColor: colors.surfaceLight },
  quoteName: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  quoteText: { color: colors.text, fontSize: fonts.sizes.xs, marginTop: 1 },
  /** معاينة رد الستوري المصغّرة فوق نص الرسالة */
  storyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderStartWidth: 3,
    borderStartColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    marginBottom: 5,
  },
  // الصورة كاملة (contain) على خلفية هادية تملأ الفراغ حوالينها
  // بدل قصّها — نفس سطح بديل التحميل تحتها
  storyThumb: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceLight,
  },
  storyThumbPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceLight,
  },
  storyStripLabel: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  storyStripText: { color: colors.text, fontSize: fonts.sizes.xs, marginTop: 1 },
  storyStripExpired: { color: colors.muted, fontSize: fonts.sizes.xs },
  bubble: {
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 5,
  },
  /** المرسلة: تدرج الثيم الحالي accent→primary — بيتطبق بـ LinearGradient،
   *  فمفيش backgroundColor هنا؛ بلا إطار ولا توهج ولا ظل */
  bubbleMine: {
    borderBottomEndRadius: 6,
    // بلا ظل: elevation على LinearGradient بلا backgroundColor بيرسم
    // مستطيل غامق مزاح جنب الفقاعة على أندرويد (ملحوظة أليكس)
  },
  /** فقاعة «بيكتب دلوقتي»: سطح هادي + ٣ نقط (زي المعاينة) */
  typingRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 9,
    marginBottom: 2,
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 40,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.surface,
    borderRadius: 16,
    borderBottomStartRadius: 6,
    paddingHorizontal: 14,
  },
  typingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.text,
  },
  /** المستلمة: سطح هادي من الثيم وذيل مدوّر ناعم — بلا إطار ولا توهج */
  bubbleOther: {
    // زجاجي: سطح شفاف + حد رفيع أفتح سنة (شكل ٣)
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.surface,
    borderBottomStartRadius: 6,
    // flexShrink بيخلي الفقاعة تاخد العرض المتاح (سقف 80% من الحاوية)
    // والنص يلف على كذا سطر بدل ما يتقصّ
    flexShrink: 1,
  },
  /** وميض النطّ للرسالة الأصلية: حد ذهبي سميك مؤقت (باين على الفقاعتين) */
  bubbleHighlight: {
    borderWidth: 2,
    borderColor: colors.gold,
  },
  msgText: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 21 },
  /** رسالة إيموجي بس: من غير فقاعة (زي واتساب) — إيموجي كبير والوقت صغير تحته */
  emojiOnlyWrap: {},
  emojiOnlyMine: { alignItems: 'flex-end' },
  emojiOnlyOther: { alignItems: 'flex-start' },
  emojiOnlyMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  emojiOnlyTime: { color: colors.muted, fontSize: 10 },
  emojiOnlyBadge: {
    backgroundColor: colors.tabBar,
    borderRadius: radius.full,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  deleted: { color: colors.faint, fontStyle: 'italic', fontSize: fonts.sizes.sm },
  /** صف الوقت + علامتا القراءة جوه الفقاعة تحت النص (زي المعاينة) */
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
    marginTop: 2,
    marginEnd: -2,
  },
  time: { color: colors.muted, fontSize: 10.5, lineHeight: 13 },
  mediaImg: { width: 210, maxWidth: '100%', aspectRatio: 1, borderRadius: 20 },
  mediaPlaceholder: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoOverlay: {
    color: colors.white,
    position: 'absolute',
    bottom: 8,
    start: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontSize: fonts.sizes.xs,
  },
  /** حبّة الوقت فوق الوسائط نفسها (زي واتساب) — في الزاوية المقابلة
   *  لحبّة "فيديو" عشان ميغطّوش على بعض */
  mediaTime: {
    position: 'absolute',
    bottom: 8,
    end: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  mediaTimeText: { color: colors.white, fontSize: fonts.sizes.xs },
  mediaCaptionWrap: { width: 210, maxWidth: '100%', borderRadius: 20, overflow: 'hidden' },
  mediaImgCaption: { borderRadius: 0 },
  captionBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  captionBarMine: { backgroundColor: colors.primary },
  captionBarOther: { backgroundColor: colors.surfaceLight },
  captionText: { flex: 1, color: colors.text, fontSize: fonts.sizes.md, lineHeight: 20 },
  captionMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  /** وميض النطّ للرسالة الأصلية على الوسائط: حد ذهبي سميك مؤقت حوالين الوسيط نفسه */
  mediaHighlight: {
    borderWidth: 2,
    borderColor: colors.gold,
    borderRadius: radius.md,
  },
  videoTile: {
    backgroundColor: colors.sheet,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    // عشان صورة الغلاف متطلعش برا حدود الفقاعة المستديرة
    overflow: 'hidden',
  },
  /** دايرة شبه شفافة حوالين زر التشغيل فوق صورة الغلاف (زي واتساب) */
  videoPlayBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  /** كبسولة الكتابة الواحدة: سطح هادي، بلا إطار ولا توهج (زي المعاينة) */
  capsule: {
    flex: 1,
    // سطر رسالة أصغر: 44 (الكبسولة والميك) — النموذج المعتمد
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    // حقل زجاجي (شكل ٣): سطح شفاف وحد رفيع، بلا إطار حوالين النص
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.surface,
    borderRadius: 22,
    padding: 5,
  },
  input: {
    flex: 1,
    color: colors.text,
    paddingVertical: 4,
    paddingHorizontal: 6,
    maxHeight: 110,
    fontSize: fonts.sizes.md,
    textAlign: rtl ? 'right' : 'left',
    // على الويب: من غير الإطار المستطيل اللي المتصفح بيرسمه حوالين
    // حقل الكتابة لما ياخد تركيز — يفضل بس خط المؤشر الوامض زي واتساب.
    // outlineWidth: 0 لوحده ما شالوش (اتأكدنا لايف إن المستطيل لسه بيظهر)
    // فلازم outlineStyle: 'none' — نفس اللي React Native Web نفسه
    // بيستخدمه — والـ cast عشان 'none' مش في اتحاد أنواع RN.
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
  },
  /** قائمة المرفقات فوق الكبسولة (زي واتساب): شيت صلب هادي بمقبض،
   *  خيارات كبيرة واضحة، وبيقعد فوق صندوق الكتابة مباشرة */
  attachSheet: {
    backgroundColor: colors.sheet,
    borderRadius: 24,
    marginHorizontal: spacing.md,
    marginBottom: 76,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  attachHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.sheetHandle,
    marginBottom: spacing.md,
  },
  attachOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-around',
    gap: spacing.sm,
  },
  attachOption: {
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
    minWidth: 72,
    paddingVertical: spacing.sm,
  },
  attachOptionIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachOptionLabel: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
  },
  /** فاصل التاريخ في نص الشات — كبسولة هادية */
  datePill: {
    alignSelf: 'center',
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginVertical: 10,
  },
  datePillText: { color: colors.muted, fontSize: fonts.sizes.xs },
  /** فاصل «رسائل غير مقروءة» — كبسولة بنفسجية هادية بعرض الشات */
  unreadPill: {
    alignSelf: 'stretch',
    alignItems: 'center',
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingVertical: 5,
    marginVertical: 10,
  },
  unreadPillText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.xs,
    fontWeight: '700',
  },
  /** شريط التحرير فوق حقل الكتابة */
  editBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.lg,
  },
  editBarText: { color: colors.primaryBright, fontSize: fonts.sizes.sm },
  /** شريط "أنت غير متصل" — الرسايل بتتخزن وهتتبعت تلقائيًا */
  offlineBar: {
    backgroundColor: colors.surfaceLight,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  offlineBarText: { color: colors.muted, fontSize: fonts.sizes.xs },
  /** مكان الصورة في وضع توفير البيانات — دوس لتحميلها */
  tapToLoad: {
    width: 210,
    maxWidth: '100%',
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tapToLoadText: { color: colors.muted, fontSize: fonts.sizes.sm },
  camBtn: {
    // الكاميرا جوه الحقل الزجاجي هادية بلا بنفسجي — البنفسجي
    // لزر الإرسال/الميك المهم بس (شكل ٣)
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** الدائرة المفصولة بره الكبسولة: ميك/إرسال في نفس المكان والحجم */
  separatedCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
    elevation: 5,
  },
  separatedCircleHeld: { backgroundColor: colors.primaryBright },
  separatedHit: { width: 44, height: 44, zIndex: 5 },
  /** مؤشر التسجيل جوه حقل الكتابة (نقطة بتنبض + مؤقت + تلميح السحب) */
  recIndicator: {
    flex: 1,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  recTimer: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontVariant: ['tabular-nums'],
  },
  recHint: { color: colors.muted, fontSize: fonts.sizes.xs, flexShrink: 1 },
  /** تلميح التسجيل القصير أوي — فوق شريط الكتابة، بيختفي لوحده */
  tooShortHint: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    marginBottom: 6,
  },
  /** طلب مراسلة معلّق — معلومة هادية بلون بنفسجي خافت، مش تنبيه */
  requestHint: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    marginBottom: 6,
    opacity: 0.85,
  },
  /** أيقونة السلة اللي بتظهر على جهة الإلغاء كل ما السحب يقرّب منه
   *  (start = شمال في الإنجليزي، يمين في العربي — مع اتجاه الواجهة) */
  recCancelIcon: {
    position: 'absolute',
    start: spacing.md + 6,
    top: '50%',
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 6,
  },
  recCancelIconArmed: { backgroundColor: 'rgba(248,113,113,0.18)' },
  /** أيقونة القفل فوق زرار المايك نفسه (باهتة طول الضغطة وبتتملي
   *  تدريجيًا كل ما السحب لفوق يقرّب من القفل) — مربوطة بالمايك
   *  بـ bottom: 100% فمستحيل تظهر في الناحية التانية من الشاشة */
  /** عمود القفل فوق الدائرة المفصولة: كبسولة صلبة بتتمدد مع السحب */
  recLockColumn: {
    position: 'absolute',
    bottom: '100%',
    alignSelf: 'center',
    marginBottom: 8,
    width: 44,
    // ارتفاع ثابت أقصى — التمدد بـ scaleY من تحت (lockColumnStyle)
    height: 104,
    transformOrigin: 'bottom',
    borderRadius: 22,
    backgroundColor: colors.sheet,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 8,
    gap: 2,
    zIndex: 6,
  },
  /** واجهة التسجيل بالنقرة (موحدة: نقرة واحدة أو قفل بالسحب لفوق) */
  tapRecorder: {
    backgroundColor: colors.sheet,
    borderTopStartRadius: 26,
    borderTopEndRadius: 26,
    paddingHorizontal: spacing.md,
    paddingTop: 18,
    paddingBottom: spacing.md,
    gap: 10,
  },
  tapWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
  },
  lockTimer: {
    color: colors.muted,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
    minWidth: 52,
  },
  waveBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 32,
    overflow: 'hidden',
  },
  recDotPaused: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.danger,
  },
  tapHint: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
    textAlign: 'center',
  },
  tapControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  tapTrashBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(248,113,113,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapPausePill: {
    flex: 1,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
  },
  tapPauseText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  tapSendBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** معاينة صورة قبل الإرسال: الصورة + أيقونة ١ جنب إرسال تحتها */
  photoPreview: {
    flex: 1,
    backgroundColor: colors.sheet,
    paddingHorizontal: spacing.md,
  },
  photoPreviewTop: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingBottom: spacing.sm,
  },
  photoPreviewImg: { flex: 1, width: '100%' },
  photoPreviewClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  photoPreviewOnce: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 999,
    paddingHorizontal: 12,
  },
  photoPreviewOnceOn: {
    backgroundColor: colors.tabActiveBg,
    borderColor: colors.tabActiveBorder,
  },
  photoPreviewOnceText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  photoPreviewOnceTextOn: { color: colors.tabActiveFg },
  photoPreviewSend: {
    height: 44,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
    borderRadius: 999,
    backgroundColor: colors.primaryCalm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoPreviewSendText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** فقاعة مرة واحدة: أيقونة ١ + عنوان + حالة (مرة واحدة/تم الفتح/منتهية) */
  viewOnceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
    maxWidth: '100%',
    paddingVertical: 0,
  },
  viewOnceTitle: { fontSize: 14, lineHeight: 17, fontWeight: '700' },
  viewOnceSub: { fontSize: 11.5, lineHeight: 14, opacity: 0.8, marginTop: 0 },
  viewOnceFaded: { opacity: 0.55 },
  /** عارض صورة مرة واحدة بملء الشاشة — بلا تحميل */
  viewOnceViewerRoot: { flex: 1, backgroundColor: '#000000' },
  viewOnceViewerImg: { flex: 1, width: '100%' },
  viewOnceViewerHead: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    zIndex: 2,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  viewOnceViewerName: { flex: 1, color: '#ffffff', fontSize: 16, fontWeight: '700' },
  viewOnceViewerFoot: {
    position: 'absolute',
    bottom: 0,
    start: 0,
    end: 0,
    alignItems: 'center',
    padding: 18,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  blockedBar: {
    padding: spacing.md,
    alignItems: 'center',
  },
  /** بانر طلب الرسائل الوارد فوق منطقة الإدخال */
  requestBanner: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    alignItems: 'center',
    gap: spacing.md,
  },
  requestBannerText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  requestBannerBtns: { flexDirection: 'row', gap: spacing.sm },
  requestBtn: {
    paddingHorizontal: 28,
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  requestAcceptBtn: { backgroundColor: colors.primary },
  requestAcceptText: { color: colors.white, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  requestRejectText: { color: colors.muted, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  });
};
