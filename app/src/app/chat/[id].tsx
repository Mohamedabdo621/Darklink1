import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, Animated, FlatList, I18nManager, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import * as Clipboard from 'expo-clipboard';
import * as ScreenCapture from 'expo-screen-capture';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import Markdown from 'react-native-markdown-display';
import { appAlert, appPrompt } from '../../lib/dialog';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { BlurView } from 'expo-blur';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import VoiceBubble from '../../components/VoiceBubble';
import { AppBackground, getBackgroundSource } from '../../components/AppBackground';
import { setPagerSwipeLocked } from '../(tabs)/_layout';
import { GlassIconButton, GlassIconChip } from '../../components/GlassIconButton';
import { Avatar } from '../../components/Avatar';
import { formatTimeAr } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import type { Message, PublicProfile, ReplyPreview, Story } from '../../lib/types';
import { shownNameOf } from '../../lib/types';
import {
  checkE2EEKeyHealth,
  computeSafetyNumber,
  createKeyBackup,
  getLastE2EEDiagnostic,
  hasKeyBackup,
  repairE2EEKeys,
  restoreKeyBackup,
  rotateKeypair,
  type E2EEKeyHealth,
} from '../../lib/e2ee';
import {
  enqueueOutbox,
  flushOutbox,
  loadOutboxFor,
  onOutboxSent,
  type OutboxItem,
} from '../../lib/outbox';
import { clearDraft, loadDraft, saveDraft } from '../../lib/drafts';
import { EMOJI_QUICK, loadQuickEmoji, saveQuickEmoji } from '../../lib/quickEmoji';
import { loadDataSaver } from '../../lib/dataSaver';
import { useComposerBottomMargin } from '../../lib/composerKeyboardMargin';
import {
  decryptMessageRows,
  decryptedMediaUri,
  editMessage,
  fetchConversations,
  fetchHiddenMessageIds,
  fetchMessages,
  fetchMessagesBefore,
  fetchReactionUsers,
  fetchReactions,
  fetchReplyPreview,
  fetchStoryPreviews,
  forwardMediaMessage,
  forwardTextMessage,
  getChatE2EEState,
  getLastChatSendError,
  hideMessageForMe,
  isE2EEUnavailableError,
  loadCachedChatMessages,
  markConversationRead,
  markMessageDelivered,
  markMessagesDelivered,
  markViewOnceViewed,
  mediaSignedUrl,
  rateLimitMessage,
  REACTION_EMOJIS,
  sendMediaMessage,
  sendTextMessage,
  sendVoiceMessage,
  softDeleteMessage,
  toggleConversationFlag,
  toggleReaction,
  uploadChatFile,
  type ChatMessage,
} from '../../services/chat';
import { dismissNotificationsForConversation } from '../../services/push';
import { avatarSignedUrl } from '../../services/profile';
import { storySignedUrl } from '../../services/stories';
import {
  blockUser,
  fetchPublicProfile,
  isBlockedByMe,
  reportUser,
  unblockUser,
} from '../../services/social';
import { fonts, lightShadowGlowSoft, radius, shadowGlowSoft, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import { loadChatWallpaper, type ChatWallpaper } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
/** عتبات السحب المرنة للتسجيل الصوتي (واتساب: أي سحب واضح + إفلات = إلغاء/قفل،
 *  مش لازم توصل لمكان معين) — قيمة موجبة (مقدار السحب) والاتجاه بيتحدد
 *  من isRTL تحت: في العربي المايك على الشمال فالإلغاء سحب لليمين */
const REC_CANCEL_DX = 60;
const REC_LOCK_DY = -60;
/** مدة الضغطة المطوّلة على زرار الإيموجي قبل ما الشريط يفتح */
const EMOJI_LONG_PRESS_MS = 500;
/** ضغطة أقصر من كده بتفتح واجهة التسجيل بالنقرة (مش إرسال ولا إلغاء — زي واتساب) */
const REC_TAP_MS = 200;
/** مصفوفة تفاعلات فارغة ثابتة — عشان الـ prop ما يتغيرش مع كل ريندر */
const EMPTY_REACTIONS: { emoji: string; count: number; mine: boolean }[] = [];
/** "اقرأ المزيد" بعد كام حرف في رسايل الشات (نفس حد البوستات) */
const READ_MORE_CHARS = 300;
/** هل النص فيه علامات ماركداون؟ (الـ Markdown أتقل من النص العادي —
 *  بيترسم بس لما العلامات تبقى موجودة فعلًا، عشان أداء القايمة) */
const HAS_MARKDOWN_RE = /[*_`#\[]/;
/** مدة عرض صورة العرض-مرة (15 ثانية من الفتح) */
const VIEW_ONCE_SECONDS = 15;
/** بادئة محتوى رمز QR لرقم الأمان (item 53): الطرف الماسح بيشيلها
 *  وبيقارن الأرقام بس — وأي QR تاني (رابط مثلًا) بيتعامل كمطابقة
 *  فاشلة مش كرقم أمان. */
const SAFETY_QR_PREFIX = 'DARKLINK-SAFETY:';

/** معاينة روابط: أول رابط في نص الرسالة — العنوان بيتجلب بمهلة 3 ثواني
 *  وبيفشل بصمت (مفيش حظر CORS/شبكة يبطّأ الشات)؛ العناوين بتتخزّن
 *  في خريطة ذاكرة عشان ميتجلبش نفس الرابط مع كل ريندر. */
const URL_RE = /(https?:\/\/[^\s]+)/i;
const linkTitleCache = new Map<string, string | null>();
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

function LinkPreview({ url, mine }: { url: string; mine: boolean }) {
  const { colors } = useTheme();
  const [title, setTitle] = useState<string | null>(() => linkTitleCache.get(url) ?? null);
  const [tried, setTried] = useState(linkTitleCache.has(url));
  useEffect(() => {
    if (tried) return;
    let live = true;
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 3000);
    fetch(url, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('bad status'))))
      .then((html) => {
        const m = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(html);
        const t = m ? m[1].replace(/\s+/g, ' ').trim() : null;
        linkTitleCache.set(url, t);
        if (live && t) setTitle(t);
      })
      .catch(() => {
        linkTitleCache.set(url, null);
      })
      .finally(() => {
        clearTimeout(to);
        if (live) setTried(true);
      });
    return () => {
      live = false;
      clearTimeout(to);
      ctrl.abort();
    };
  }, [url, tried]);
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => Linking.openURL(url).catch(() => {})}
      style={{
        marginTop: 6,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: mine ? 'rgba(255,255,255,0.4)' : colors.stroke,
        backgroundColor: mine ? 'rgba(255,255,255,0.16)' : colors.card,
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 2,
      }}>
      <Text
        style={{
          color: mine ? colors.onPrimary : colors.primaryBright,
          fontSize: fonts.sizes.sm,
          fontWeight: '700',
        }}
        numberOfLines={1}>
        {domainOf(url)}
      </Text>
      <Text
        style={{
          color: mine ? colors.onPrimary : colors.text,
          fontSize: fonts.sizes.sm,
        }}
        numberOfLines={2}>
        {title ?? url}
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

/**
 * شاشة الشات — بتتفتح كمسار /chat/[id] عادي، أو مضمّنة جوه قايمة
 * المحادثات على الويب الديسكتوب (master-detail): في الحالة التانية
 * الـ conversationId بييجي prop، وزرار الرجوع بيقفّل الجزء المضمّن
 * بدل ما يرجّع في الـ Stack. خلفية الشات (wallpaper) مبتتلمسش.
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
  // الصفحة. الخلفية (wallpaper) مبتتلمسش.
  const { height: winH } = useWindowDimensions();
  // الهامش السفلي للكمبوزر بيتبع الكيبورد: 6 ثابتة والكيبورد مفتوح
  // (لازق فيه زي واتساب على كل الأجهزة)، وinsets.bottom + 8
  // والكيبورد مقفول (فوق شريط التنقل بتاع الجهاز).
  const composerMarginStyle = useComposerBottomMargin(insets.bottom + 8);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  /** توهج نيون خفيف (فاتح: ظل بنفسجي أهدى — الغامق: توهج كامل زي المرجع) */
  const glowSoft = useMemo(
    () =>
      resolved === 'light'
        ? lightShadowGlowSoft
        : shadowGlowSoft,
    [resolved],
  );
  const { t, i18n } = useTranslation();
  const { id: paramId } = useLocalSearchParams<{ id: string }>();
  const conversationId = conversationIdProp ?? paramId;
  const { profile: me, activeIdentityId, isMyIdentityId, identityIds } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  /** تحميل أقدم (البند 54): فيه دفعات أقدم لسه متجابتش؟ */
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [other, setOther] = useState<PublicProfile | null>(null);
  const [otherAvatar, setOtherAvatar] = useState<string | null>(null);
  /** شريط الإرفاق الزجاجي (صورة/كاميرا) — بيتفتح من زرار + */
  const [attachOpen, setAttachOpen] = useState(false);
  const [otherId, setOtherId] = useState<string | null>(null);
  /** رقم أمان المحادثة (item 53) — بيتحسب لما ورقة التشفير تتفتح.
   *  معلَن هنا (قبل loadSafetyNumber) عشان الكولباك ميوصلش
   *  لـ setSafetyNumber قبل إعلانه (خطأ lint). */
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  /** رقم أمان المحادثة (item 53): بصمة من المفتاحين العامين + المشترك —
   *  بيتحسب لما ورقة التشفير تتفتح، وnull لو المحادثة مش مشفرة. */
  const loadSafetyNumber = useCallback(async () => {
    if (!conversationId || !otherId) {
      setSafetyNumber(null);
      return;
    }
    setSafetyNumber(
      await computeSafetyNumber(conversationId, activeIdentityId, otherId),
    );
  }, [conversationId, activeIdentityId, otherId]);
  /** حالة تشفير المحادثة للافتة فوق الرسايل: مشفرة / فريق (مش مشفرة)
   *  / الطرف التاني لسه معندوش مفتاح — null لحد ما تتجاب */
  const [e2eeMode, setE2eeMode] = useState<'encrypted' | 'team' | 'no-key' | 'broken' | null>(null);
  /** ورقة معلومات التشفير — بتتفتح من لافتة التشفير فوق الرسايل */
  const [e2eeSheetOpen, setE2eeSheetOpen] = useState(false);
  /** (البند 22) نتيجة فحص صحة المفاتيح + آخر تشخيص — بتتعرض في
   *  ورقة التشفير لما الوضع مكسور، عشان الدعم يعرف السبب الدقيق
   *  بدل الحوار العام «التشفير مش شغال» */
  const [e2eeHealth, setE2eeHealth] = useState<E2EEKeyHealth | null>(null);
  const [e2eeDiag, setE2eeDiag] = useState<string | null>(null);
  /** عارض رمز QR لرقم الأمان + ماسح رمز الطرف الآخر (item 53) */
  const [qrViewerOpen, setQrViewerOpen] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const e2eeSheetY = useSharedValue(0);
  const closeE2eeSheet = () => setE2eeSheetOpen(false);
  const openE2eeSheet = () => {
    e2eeSheetY.value = 0;
    setE2eeSheetOpen(true);
    void loadSafetyNumber();
    void hasKeyBackup(activeIdentityId).then(setHasBackup);
    // (البند 22) فحص طازج للصحة عند فتح الورقة — السبب الدقيق
    // بيظهر جواها بدل ما المستخدم يشوف حوار عام بس.
    void checkE2EEKeyHealth(conversationId, activeIdentityId).then((h) => {
      setE2eeHealth(h);
      setE2eeDiag(getLastE2EEDiagnostic());
    });
  };
  /** السحب لتحت بيقفل الورقة (فوق 100px) وإلا بترجع مكانها بنابض —
   *  الإيماءة متثبتة بـ useMemo (هوية ثابتة): كانت بتتولد من جديد مع
   *  كل ريندر والشاشة بتعيد الرسم باستمرار (رسايل/كتابة/حضور) فالسحب
   *  كان بيتقطع في نصه (item 1b). */
  const e2eeSheetPan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(10)
        .onUpdate((e) => {
          if (e.translationY > 0) {
            // eslint-disable-next-line react-hooks/immutability -- Reanimated shared values are written via .value by design; this is the documented API for driving the sheet position
            e2eeSheetY.value = e.translationY;
          }
        })
        .onEnd((e) => {
          if (e.translationY > 100) {
            runOnJS(closeE2eeSheet)();
            return;
          }
          // eslint-disable-next-line react-hooks/immutability -- Reanimated shared values are written via .value by design; this is the documented API for springing the sheet back
          e2eeSheetY.value = withSpring(0);
        }),
    // e2eeSheetY قيمة مشتركة ثابتة الهوية فالإيماءة بتفضل نفس الكائن
    // طول عمر الشاشة؛ closeE2eeSheet بيستدعي setState بس فنسخته
    // الأولى صح على طول.
    [e2eeSheetY],
  );
  const e2eeSheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: e2eeSheetY.value }],
  }));
  /** الستوريهات الأصلية لردود الستوري — null للّي اتمسحت، وغياب
   *  المفتاح يعني لسه متجابتش (عشان المعاينة متظهرش "انتهت" بالغلط). */
  const [storyMap, setStoryMap] = useState<Record<string, Story | null>>({});
  const [text, setText] = useState('');
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const inputRef = useRef<any>(null);
  const swipeRefs = useRef(new Map<string, { close: () => void }>());
  const [reactions, setReactions] = useState<
    Record<string, { emoji: string; count: number; mine: boolean }[]>
  >({});
  const [actionMsg, setActionMsg] = useState<Message | null>(null);
  /** رسالة بانتظار اختيار هدف إعادة التوجيه (item 47) */
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  /** البند 14: حد إعادة التوجيه — 5 شاتات للرسالة الواحدة في
   *  الجلسة (زي واتساب: الفوروارد الواحد لـ 5 شاتات كحد أقصى).
   *  عدّاد محلي لكل رسالة؛ بيتصفّر لما الشاشة تتقفل وتتفتح. */
  const forwardCountsRef = useRef<Record<string, number>>({});
  /** أهداف إعادة التوجيه (محادثاتي) — بتتجاب لما المنتقي يتفتح */
  const [forwardTargets, setForwardTargets] = useState<
    { id: string; name: string; avatar: string | null }[]
  >([]);
  const [forwardQuery, setForwardQuery] = useState('');
  const [forwardSending, setForwardSending] = useState(false);
  /** هدف إعادة التوجيه المختار — بانتظار التأكيد (البند 52) */
  const [forwardTarget, setForwardTarget] = useState<{
    id: string;
    name: string;
    avatar: string | null;
  } | null>(null);
  /** ورقة «مَن تفاعل» (البند 60): الرسالة + صفوف المتفاعلين */
  const [reactorsMsg, setReactorsMsg] = useState<Message | null>(null);
  const [reactors, setReactors] = useState<{ emoji: string; name: string }[]>([]);
  /** شريط التثبيت مطوي؟ (البند 59) — الافتراضي مطوي عشان
   *  ميتكدّسش فوق الرسايل؛ دوسة الهيدر بتوسّعه */
  const [pinCollapsed, setPinCollapsed] = useState(true);
  /** زر «1» في شريط الإرفاق — الصورة الجاية بتتبعت عرض-مرة (item 20) */
  const [viewOnceArmed, setViewOnceArmed] = useState(false);
  /** تلميح التسجيل التدريبي (البند 63): بيظهر مرة واحدة في أول
   *  تسجيل، وبيختفي لما التسجيل يخلص */
  const [recCoachSeen, setRecCoachSeen] = useState(false);
  /** تلميح منتقي الإيموجي (البند 50): بيظهر أول مرة يتفتح المنتقي */
  const [emojiHintSeen, setEmojiHintSeen] = useState(false);
  /** عارض صورة العرض-مرة المفتوح دلوقتي (item 20) */
  const [voViewer, setVoViewer] = useState<{
    m: ChatMessage;
    url: string;
    isMine: boolean;
  } | null>(null);
  /** فيه نسخة احتياطية للمفتاح على الخادم؟ (بيتفحص مع فتح الورقة) */
  const [hasBackup, setHasBackup] = useState(false);
  /** عملية E2EE جارية (نسخ/استعادة/تدوير) — عشان الأزرار متتداسش مرتين */
  const [e2eeBusy, setE2eeBusy] = useState(false);
  /** الرسايل المثبتة في المحادثة دي (أحدث 5) — بتتجاب عند الفتح +
   *  بتتحدّث متفائلًا عند التثبيت/إلغاء التثبيت؛ الريلتايم بيحدّث
   *  messages فالبار المشتق بيوصله التغيير من الطرف التاني برضه */
  const [pinnedList, setPinnedList] = useState<Message[]>([]);
  /** بحث داخل الشات: بيطابق الرسايل النصية المحمّلة في النافذة */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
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
  const [menuOpen, setMenuOpen] = useState(false);
  /** خلفية الشات المختارة من الإعدادات (افتراضي = حسب الثيم) */
  const [wallpaper, setWallpaper] = useState<ChatWallpaper>('default');
  const [editing, setEditing] = useState<Message | null>(null);
  const [editText, setEditText] = useState('');
  const [dataSaver, setDataSaver] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [quickEmoji, setQuickEmoji] = useState('❤️');
  /** شريط الإيموجي السريع بالسحب (زي فيسبوك): الإيموجي النشط تحت الصبع،
   *  -1 يعني مفيش إيموجي نشط (الصبع برّه الشريط أو لسه ما اتحركش) */
  const slideActive = useSharedValue(-1);
  const slideRowWRef = useRef(0);
  const slideRowHRef = useRef(0);
  const slideIdxRef = useRef(-1);
  /** الصبع اتحرك فعلًا على الشريط ولا مجرد دوسة من غير سحب */
  const slideMovedRef = useRef(false);
  /** الضغطة الواحدة المتواصلة على زرار الإيموجي (زي فيسبوك): الزرار
   *  نفسه ماسك الضغطة من أولها لآخرها — بيحس بالضغطة المطوّلة
   *  وبيتتبع مكان الصبع على الشاشة حتى فوق الشريط */
  const emojiRowRef = useRef<any>(null);
  const emojiRowRectRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const emojiLongTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emojiPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const emojiSlideRef = useRef(false);
  const emojiMovedRef = useRef(false);
  const [emojiPressed, setEmojiPressed] = useState(false);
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
  const lastTypingSent = useRef(0);

  // ---- التسجيل الصوتي (ستايل واتساب: ضغط مطول، إفلات للإرسال،
  // سحب حر لليسار للإلغاء، سحب حر لأعلى للقفل — من غير هدف معين)
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });
  /** مدة التسجيل الحالية (مللي ثانية) — ref مش state: المؤقت والموجة
   *  بيعيشوا في مكوّن RecWaveformLive لوحده (item 12)، فالـ 500ms
   *  بتاعة useAudioRecorderState مبتعيدش رسم الشاشة كلها مرتين في
   *  الثانية — الشاشة بتقرا المدة من هنا بس وقت الإرسال/الإلغاء. */
  const recDurationRef = useRef(0);
  /** عينات الموجة الصوتية الحقيقية — ref مش state (نفس السبب) */
  const recWaveRef = useRef<number[]>([]);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'tap'>('idle');
  /** اتجاه الواجهة الحالي — الإلغاء بالسحب بيتعكس معاه (شوف isCancelDx) */
  const isRTL = I18nManager.isRTL;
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
  const lockAnimStyle = useAnimatedStyle(() => {
    const dy = recDragSV.value.dy;
    const active = dy < -10;
    return {
      opacity: active ? Math.min(1, -dy / -REC_LOCK_DY) : 0.55,
      transform: [{ scale: 1 + (active ? Math.min(1, -dy / 60) * 0.25 : 0) }],
    };
  });
  /** تصفير السحب (بعد الإرسال/الإلغاء/القفل/الإفلات) */
  const resetRecDrag = () => {
    recDragSV.value = { dx: 0, dy: 0 };
    recZoneRef.current = 'none';
    setRecZone('none');
  };
  /** جلسة التسجيل الحالية — بتمنع استدعاء record() المتأخر لو الإصبع
   *  اترفع بسرعة قبل ما التجهيز يخلص (فكانت بتسيب التسجيل شغال في الخلفية) */
  const recSessionRef = useRef(0);
  const recPressAtRef = useRef(0);
  /** موضع الإصبع لحظة الضغط — منه بيتحسب السحب (pageX/pageY) */
  const recStartPosRef = useRef({ x: 0, y: 0 });
  /** واجهة النقرة: إيقاف مؤقت / استئناف */
  const [recPaused, setRecPaused] = useState(false);
  /** الإصبع ضاغط على المايك دلوقتي — الزرار بيكبر طول الضغطة */
  const [micPressed, setMicPressed] = useState(false);
  /** ضغطة سريعة (<200ms) والتسجيل لسه بيجهز — لما record() يبدأ يفتح واجهة النقرة */
  const recTapPendingRef = useRef(false);
  /** true من لحظة ما record() ينجح لحد ما التسجيل يتوقف/يتلغي —
   *  بيمنع إيقاف/إرسال ملف قديم من تسجيل سابق */
  const recStartedRef = useRef(false);
  /** المسجل متجهز وجاهز — لو true، startRecording بيتخطى
   *  prepareToRecordAsync (التجهيز اتعمل في الخلفية بعد التسجيل اللي فات) */
  const recPreparedRef = useRef(false);
  /** تجهيز جاري — بيتشارك بين ضغطة المايك والتجهيز الخلفي بعد الإرسال
   *  عشان ما يبقاش فيه تجهيزين متوازيين */
  const recPreparePromiseRef = useRef<Promise<void> | null>(null);
  /** إذن المايك — بيتطلب مرة واحدة عند فتح الشات وبيتخزّن هنا،
   *  فالضغطة مش بتستناه كل مرة (كان جزء من تأخير بدء التسجيل) */
  const recPermRef = useRef<boolean | null>(null);

  /** (item 56) فشل إرسال صريح: "يوجد حظر" بتتقال بس لو فيه حظر
   *  حقيقي (أنا حاظر الطرف — blockedByMe، وهي الحالة الوحيدة اللي
   *  العميل يعرفها؛ الخادم نفسه مبيمنعش الإدخال المباشر بسبب حظر).
   *  فشل التشفير بعد الإصلاح ليه رسالته الصريحة، وأي فشل تاني
   *  رسالة عامة صريحة — والسبب الحقيقي بيتسجّل في السجل للتشخيص. */
  const failSend = () => {
    const err = getLastChatSendError();
    if (isE2EEUnavailableError(err)) {
      console.warn('[chat] send failed: encryption unavailable', err);
      // (البند 22) بدل الحوار العام «التشفير مش شغال — اقفل التطبيق
      // وافتحه تاني»: افتح ورقة التشفير اللي فيها السبب الدقيق
      // (الحالة + التشخيص) — يقدر ينسخها ويبعتها للدعم.
      openE2eeSheet();
      return;
    }
    if (blockedByMe) {
      appAlert(t('common.error'), t('chat.blockedNotice'));
      return;
    }
    console.warn('[chat] send failed', err);
    appAlert(t('common.error'), t('chat.sendFailedGeneric'));
  };

  /** فشل إرسال مع رسالة حد السرعة لو هي السبب (20 رسالة/دقيقة أو 300/
   *  يوم — trigger على الخادم) بدل رسالة "خطأ" عامة لا بتقول حاجة. */
  const failSendRateAware = () => {
    const rl = rateLimitMessage(getLastChatSendError());
    if (rl) appAlert('⏳', rl);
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
  const sendRecording = async (uri: string, dur: number, waveform?: number[] | null) => {
    if (!me || !conversationId) return;
    const replyId = replyTo?.id ?? null;
    const targetId = await resolveSendTarget();
    if (!online) {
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
      return;
    }
    setSending(true);
    const path = await uploadChatFile(
      'voice-notes',
      targetId,
      activeIdentityId,
      uri,
      'm4a',
      'audio/mp4',
    );
    if (path) {
      const m = await sendVoiceMessage(
        targetId,
        activeIdentityId,
        path,
        dur,
        replyId,
        waveform ?? null,
      );
      if (m) {
        setMessages((prev) => [attachReply(m), ...prev]);
        setReplyTo(null);
      } else failSendRateAware();
    } else {
      // (item 56) الرفع نفسه فشل — قبل كده كان صمت تام؛ دلوقتي
      // رسالة صريحة (تشفير / حد سرعة / فشل عام) بدل ما الفويس يختفي.
      failSendRateAware();
    }
    setSending(false);
  };

  /** إيقاف التسجيل وإرسال الفويس فورًا (من غير معاينة) — بيوقف حتى لو
   *  التسجيل متوقف مؤقتًا (isRecording بيبقى false وقت الإيقاف المؤقت) */
  const stopAndSendRecording = async () => {
    recSessionRef.current += 1;
    setMicPressed(false);
    setRecPaused(false);
    // التلميح التدريبي اتشاف (البند 63) — التسجيل خلص
    setRecCoachSeen(true);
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
    await sendRecording(uri, dur, waveform);
  };

  const cancelRecording = async () => {
    recSessionRef.current += 1;
    setRecCoachSeen(true);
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

  /** نبضة المؤقت/الموجة من مكوّن التسجيل المعزول (item 12): المدة
   *  بتتكتب في ref بس، والعينات بتتجمع في ref — مفيش setState هنا
   *  فالشاشة مبتتعدش رسمها كل 500ms. */
  const onRecTick = useCallback(
    (durationMillis: number, metering?: number) => {
      recDurationRef.current = durationMillis;
      if (phase !== 'recording' && phase !== 'tap') return;
      if (recPaused) return;
      if (metering === undefined || metering === null) return;
      recWaveRef.current.push(metering);
    },
    [phase, recPaused],
  );

  /** أيقونة الإرسال (طيارة ورق) بتتعكس في العربي زي واتساب */
  const sendFlip: { transform: [{ scaleX: number }] } = {
    transform: [{ scaleX: i18n.language === 'ar' ? -1 : 1 }],
  };

  /** إيماءة التسجيل (نفس نظام PanResponder بس بخواص responder مباشرة على
   *  الزر — فالـ handlers بتوعها event handlers عادية: مسموح فيها قراءة
   *  الـ refs وDate.now. ضغطة مطولة بتبدأ، والزرار بيكبر ×1.4 من أول
   *  لحظة الضغط ويفضل كبير طول الضغطة، والشريط بيمشي مع الإصبع لحظيًا،
   *  والإفلات بعد أي سحب واضح لليسار بيلغي (من غير هدف معين) وبعد أي
   *  سحب واضح لفوق بيقفل، والإفلات العادي بيبعت. ضغطة سريعة (أقل من
   *  200ms) بتفتح واجهة التسجيل بالنقرة والتسجيل بيكمل فيها. شغالة على
   *  الموبايل والويب. */
  const recGrant = (e: GestureResponderEvent) => {
    // جلسة جديدة: أي سلسلة تجهيز قديمة لسه شغالة بتتوقف
    recSessionRef.current += 1;
    // eslint-disable-next-line react-hooks/purity -- معالج إيماءة (مش ريندر): وقت الضغطة
    recPressAtRef.current = Date.now();
    recStartPosRef.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
    recTapPendingRef.current = false;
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
  const recMove = (e: GestureResponderEvent) => {
    const rawDx = e.nativeEvent.pageX - recStartPosRef.current.x;
    // السحب للإلغاء مع اتجاه الواجهة: في العربي (المايك شمال) لليمين،
    // وفي الإنجليزي (المايك يمين) لليسار — السحب في الاتجاه التاني بيتجاهل
    const dx = isRTL ? Math.max(0, rawDx) : Math.min(0, rawDx);
    const dy = Math.min(0, e.nativeEvent.pageY - recStartPosRef.current.y);
    // SharedValue بس — مفيش setState هنا، فالشاشة كلها مبتتعدش رسمها
    // مع كل حركة إصبع؛ الأيقونات بتتحدث من الـ SharedValue مباشرة
    recDragSV.value = { dx, dy };
    updateRecZone(dx, dy);
  };
  const recRelease = (e: GestureResponderEvent) => {
    setMicPressed(false);
    // eslint-disable-next-line react-hooks/purity -- معالج إيماءة (مش ريندر): مدة الضغطة
    const pressMs = Date.now() - recPressAtRef.current;
    const rawDx = e.nativeEvent.pageX - recStartPosRef.current.x;
    const dx = isRTL ? Math.max(0, rawDx) : Math.min(0, rawDx);
    const dy = Math.min(0, e.nativeEvent.pageY - recStartPosRef.current.y);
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
  const listRef = useRef<FlatList<Message | OutboxItem>>(null);

  /** معاينات الستوريهات الأصلية لردود الستوري:
   *  جلبة واحدة لكل story_id، وبتتخزّن في storyMap (مبتتجابش مع كل render). */
  const loadStoryInfo = useCallback(async (msgs: Message[]) => {
    const ids = msgs.map((m) => m.story_id).filter(Boolean) as string[];
    if (!ids.length) return;
    const map = await fetchStoryPreviews(ids);
    setStoryMap((prev) => ({ ...prev, ...Object.fromEntries(map) }));
  }, [setStoryMap]);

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
      setPinnedList(await decryptMessageRows(data as Message[], activeIdentityId));
    }
  }, [conversationId, activeIdentityId]);

  const load = useCallback(async () => {
    if (!conversationId || !me) return;
    // أوفلاين-أولًا (item 54): اعرض الرسايل المتخزّنة فورًا من SQLite
    // قبل ما جلب الشبكة يخلص؛ الجلب اللي تحت بيحدّثها في الخلفية.
    // الحارس بيمنع الكاش يغطّي على رسايل أحدث اتحملت أصلًا.
    void loadCachedChatMessages(conversationId, activeIdentityId).then(
      (cached) => {
        if (!cached.length) return;
        setMessages((prev) => (prev.length ? prev : cached));
      },
    );
    const { data: conv } = await supabase
      .from('conversations')
      .select('*')
      .eq('id', conversationId)
      .single();
    if (conv) {
      const oid = conv.user_a === me.id ? conv.user_b : conv.user_a;
      setOtherId(oid);
      // E2EE: حالة تشفير المحادثة للافتة فوق الرسايل (في الخلفية —
      // الفشل هنا مش بيوقف تحميل الشات).
      // (item 56) إصلاح عند الفتح: لو الحالة 'broken' (السر مش
      // بيشتق أو العام المنشور مش مطابق)، حاول إصلاح المفاتيح
      // مرة واحدة وحدّث اللافتة — الإرسال نفسه بيحاول الإصلاح
      // برضه قبل ما يفشل بصوت عالٍ.
      void getChatE2EEState(conversationId, activeIdentityId).then((s) => {
        setE2eeMode(s.mode);
        if (s.mode === 'broken') {
          void repairE2EEKeys(conversationId, activeIdentityId).then((h) => {
            if (h.ok) {
              void getChatE2EEState(conversationId, activeIdentityId).then((s2) =>
                setE2eeMode(s2.mode),
              );
            }
          });
        }
      });
      const pub = await fetchPublicProfile(oid);
      if (pub) {
        setOther(pub);
        setOtherAvatar(await avatarSignedUrl(pub.avatar_url));
      } else {
        setOther(null);
      }
      setBlockedByMe(await isBlockedByMe(me.id, oid));
      setMuted(((conv.muted_for ?? []) as string[]).some((x) => identityIds.includes(x)));
    }
    const msgs = await fetchMessages(conversationId, activeIdentityId);
    // استبعد الرسايل اللي المستخدم خفاها لنفسه ("الحذف لدي")
    const hidden = await fetchHiddenMessageIds(
      me.id,
      msgs.map((m) => m.id),
    );
    hiddenIdsRef.current = hidden;
    const visible = msgs.filter((m) => !hidden.has(m.id));
    setMessages(visible);
    // البند 54: أقل من 100 يعني مفيش أقدم — مفيش دفعة تانية
    setHasMore(visible.length >= 100);
    loadStoryInfo(visible);
    void loadPinned();
    setReactions(await fetchReactions(visible.map((m) => m.id), activeIdentityId));
    // علامات التسليم (item 55): الرسايل الواصلة اللي لسه متعلمتش
    // "تم التسليم" بتتعلم أول ما توصل لجهازي — حتى قبل ما أفتح الشات
    // (هنا: عند الجلب)، والقراءة بتتسجل بعدها زي قبل كده.
    void markMessagesDelivered(
      visible
        .filter(
          (m) =>
            m.sender_id !== activeIdentityId && !m.read_at && !m.delivered_at,
        )
        .map((m) => m.id),
    );
    await markConversationRead(conversationId);
    // الشات اتفتح واتقرا — اقفل إشعارات المحادثة دي من الستارة
    // (fire-and-forget: الفشل هنا مش لازم يوقف أي حاجة).
    void dismissNotificationsForConversation(conversationId);
  }, [conversationId, me, activeIdentityId, identityIds, loadStoryInfo, loadPinned, setBlockedByMe, setReactions]);

  // v1.6.0 — استرجاع المسودة + الرسائل المعلقة + وضع توفير البيانات
  useEffect(() => {
    if (!conversationId || !me || draftLoadedRef.current) return;
    draftLoadedRef.current = true;
    (async () => {
      const d = await loadDraft(conversationId);
      if (d) {
        setText(d);
        textRef.current = d;
      }
      setPending(await loadOutboxFor(conversationId));
      setDataSaver(await loadDataSaver());
      setQuickEmoji(await loadQuickEmoji());
      // حاول إرسال المعلّق لما تفتح الشات وإنت متصل
      void flushOutbox();
    })();
  }, [conversationId, me]);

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
        void saveDraft(cid, textRef.current);
      }
      // لو خرج من الشات والتسجيل شغال (وضع النقرة/القفل مثلًا)، وقّفه
      // (حتى لو متوقف مؤقتًا — isRecording بيبقى false وقتها)
      if (recStartedRef.current) {
        void recorder.stop().catch(() => {});
      }
    };
  }, [conversationId, recorder]);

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

  // التجهيز يتجدد كل مرة ترجع للشات — الضغطة متستناش التجهيز أبدًا
  // (الهزة عند دخول منطقة الإلغاء/القفل بقت في updateRecZone)
  useFocusEffect(
    useCallback(() => {
      void ensureRecPrepared().catch(() => {});
    }, [ensureRecPrepared]),
  );

  // v1.6.0 — لما عنصر معلّق يتبعت بنجاح، شيله من العرض
  // (الرسالة الحقيقية بتوصل من الاشتراك الفوري — بيتفادى التكرار بالـ id)
  useEffect(() => {
    const off = onOutboxSent((_msg, localId) => {
      setPending((prev) => prev.filter((p) => p.localId !== localId));
    });
    return off;
  }, []);

  useEffect(() => {
    // تحميل المحادثة عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // خلفية الشات: بتتقرأ مع كل رجوع للشات عشان اختيار الإعدادات يبان فورًا
  useFocusEffect(
    useCallback(() => {
      loadChatWallpaper().then(setWallpaper);
    }, []),
  );

  // تحديث دوري لآخر ظهور الطرف الآخر
  useEffect(() => {
    if (!otherId) return;
    const iv = setInterval(async () => {
      const pub = await fetchPublicProfile(otherId);
      if (pub) setOther(pub);
    }, 30000);
    return () => clearInterval(iv);
  }, [otherId]);

  // «متصل الآن» تُحسب في تأثير جانبي (آخر ظهور خلال ٩٠ ثانية)
  useEffect(() => {
    const calc = () =>
      setOtherOnline(
        other?.last_seen_at
          ? Date.now() - new Date(other.last_seen_at).getTime() < 90000
          : false,
      );
    calc();
    const iv = setInterval(calc, 30000);
    return () => clearInterval(iv);
  }, [other?.last_seen_at]);

  useEffect(() => {
    if (!conversationId || !me) return;
    // معرّف فريد لكل اشتراك: supabase.channel() بيرجع نفس القناة لو الاسم
    // متسجّل ولسه مشترك، وإضافة postgres_changes بعد الاشتراك بتضرب خطأ
    // «cannot add postgres_changes callbacks ... after subscribe()».
    // اسم جديد في كل مرة يخلي إعادة التشغيل أو إعادة فتح الشات آمنة.
    const suffix = Math.random().toString(36).slice(2, 8);
    const channel = supabase
      .channel(`chat-${conversationId}-${suffix}`)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.from && payload.from !== activeIdentityId) {
          setTyping(true);
          if (typingTimeout.current) clearTimeout(typingTimeout.current);
          typingTimeout.current = setTimeout(() => setTyping(false), 3200);
        }
      })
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
          // E2EE: الرسالة الواصلة لحظيًا بتتفك قبل العرض (والقديمة
          // النص العادي بتعدّي زي ما هي) — وإلا الظرف المشفر كان
          // هيظهر في الفقاعة.
          void decryptMessageRows([row], activeIdentityId).then(([dec]) => {
            const r = dec ?? row;
            setMessages((prev) => {
              if (payload.eventType === 'INSERT') {
                // رسالة خفيتها لنفسي ("الحذف لدي") ما ترجعش تظهر من الاشتراك
                if (hiddenIdsRef.current.has(r.id)) return prev;
                if (prev.some((m) => m.id === r.id)) return prev;
                return [r, ...prev];
              }
              return prev.map((m) => (m.id === r.id ? r : m));
            });
            if (payload.eventType === 'INSERT') {
              loadStoryInfo([r]);
              if (!isMyIdentityId(r.sender_id)) {
                // وصلت لجهازي → علامة "تم التسليم" (item 55) + قراءة
                void markMessageDelivered(r.id);
                markConversationRead(conversationId);
                // ردّ فعلًا: الطرف التاني بطل يكتب
                setTyping(false);
              }
              if (r.reply_to_id) {
                fetchReplyPreview(r.reply_to_id, activeIdentityId).then((p) => {
                  if (p) {
                    setMessages((prev) =>
                      prev.map((x) => (x.id === r.id ? { ...x, reply_preview: p } : x)),
                    );
                  }
                });
              }
            }
          });
        },
      )
      .subscribe();
    channelRef.current = channel;
    const rChannel = supabase
      .channel(`reactions-${conversationId}-${suffix}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'message_reactions' },
        async (payload) => {
          const row = (payload.new ?? payload.old) as { message_id?: string };
          if (!row?.message_id) return;
          const fresh = await fetchReactions([row.message_id], activeIdentityId);
          setReactions((prev) => ({ ...prev, ...fresh }));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(rChannel);
      channelRef.current = null;
    };
  }, [conversationId, me, activeIdentityId, isMyIdentityId, loadStoryInfo, t]);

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
      void saveDraft(conversationId, textRef.current);
    }
  }, [conversationId]);

  /** نص مختصر لأي رسالة — بيُستخدم في الاقتباس وشريط الرد */
  const snippetFor = useCallback(
    (m: ReplyPreview | Message): string => {
      if (m.is_deleted) return t('chats.deleted');
      // اقتباس من رسالة فكها فشل: الظرف المشفر مبيظهرش.
      if ((m as Message).decryptFailed) return t('chat.decryptFailed');
      switch (m.type) {
        case 'voice':
          return t('chats.voiceNote');
        case 'image':
          return t('chats.photo');
        case 'video':
          return t('chats.video');
        default:
          return m.body ?? '';
      }
    },
    [t],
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

  const onReact = useCallback(
    async (m: Message, emoji: string) => {
      if (!me) return;
      const myCurrent = reactions[m.id]?.find((r) => r.mine)?.emoji ?? null;
      // تحديث متفائل
      setReactions((prev) => {
        const cur = (prev[m.id] ?? []).map((r) => ({ ...r }));
        const mineIdx = cur.findIndex((r) => r.mine);
        if (mineIdx >= 0) {
          cur[mineIdx].count -= 1;
          if (cur[mineIdx].count <= 0) cur.splice(mineIdx, 1);
        }
        if (myCurrent !== emoji) {
          const ex = cur.find((r) => r.emoji === emoji);
          if (ex) {
            ex.count += 1;
            ex.mine = true;
          } else cur.push({ emoji, count: 1, mine: true });
        }
        return { ...prev, [m.id]: cur };
      });
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const ok = await toggleReaction(m.id, activeIdentityId, emoji, myCurrent);
      if (!ok) {
        const fresh = await fetchReactions([m.id], activeIdentityId);
        setReactions((prev) => ({ ...prev, ...fresh }));
      }
    },
    [me, activeIdentityId, reactions, setReactions],
  );

  const startReply = useCallback((m: Message) => {
    if (m.is_deleted) return;
    setReplyTo(m);
    Haptics.selectionAsync().catch(() => {});
    setTimeout(() => inputRef.current?.focus(), 60);
  }, [setReplyTo]);

  /** تثبيت/إلغاء تثبيت رسالة — RPC هو المسار الوحيد لأن تريجر
   *  guard_message_update بيمنع التعديل المباشر على رسايل الغير */
  const togglePin = useCallback(
    async (m: Message) => {
      const next = !m.is_pinned;
      const { error } = await supabase.rpc('set_message_pinned', {
        p_message: m.id,
        p_pinned: next,
      });
      if (error) {
        appAlert(t('common.error'), t('common.error'));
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

  const onLongPress = useCallback((m: Message) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setActionMsg(m);
  }, [setActionMsg]);

  /** فاصل التاريخ: "اليوم" أو التاريخ — يظهر فوق أول رسالة في اليوم */
  const dayKey = useCallback((iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }, []);
  const dayLabel = useCallback(
    (iso: string) => {
      if (dayKey(iso) === dayKey(new Date().toISOString())) return t('chat.today');
      return new Date(iso).toLocaleDateString(
        i18n.language === 'ar' ? 'ar-EG' : 'en-GB',
        { day: 'numeric', month: 'long', year: 'numeric' },
      );
    },
    [dayKey, i18n.language, t],
  );

  const handleMediaPress = useCallback(
    (url: string, kind: 'image' | 'video') =>
      router.push({ pathname: '/media-viewer', params: { url, type: kind } }),
    [],
  );
  const handleLoadMedia = useCallback(
    (id: string) => setLoadedIds((prev) => ({ ...prev, [id]: true })),
    [],
  );

  /** فتح صورة عرض-مرة (item 20): الرابط بيتفك هنا (الفقاعة نفسها
   *  مبتحمّلش الصورة أبدًا — مفيش معاينة)، والعارض بيتقفل سحب
   *  التبويبات عشان السحب ميتسرقش. المرسل بيشوف صورته من غير استهلاك. */
  const openViewOnce = useCallback(
    async (m: ChatMessage) => {
      if (m.viewOnceExpired) return;
      // اتفتحت قبل كده → الفقاعة «تم فتحها» دائمًا والملف اتمسح،
      // فمفيش حاجة تتفتح تاني — لا للمستلم ولا للمرسل.
      if (m.viewed_at) return;
      const url = await decryptedMediaUri(m, activeIdentityId);
      if (!url) {
        appAlert(t('common.error'), t('chat.viewOnceLoadFailed'));
        return;
      }
      setPagerSwipeLocked(true);
      setVoViewer({ m, url, isMine: isMyIdentityId(m.sender_id) });
    },
    [activeIdentityId, isMyIdentityId, t, setVoViewer],
  );

  /** استهلاك صورة عرض-مرة بعد المشاهدة (إغلاق أو انتهاء الـ 15 ثانية):
   *  RPC → مسح الملف (media-sign) + النسخة المفكوكة؛ صف الرسالة
   *  بيفضل موجود وعليه viewed_at فالفقاعة بتبقى «تم فتحها» دائمًا
   *  (الريلتايم UPDATE هيأكّدها للطرفين — للمرسل كمان). */
  const consumeViewOnce = useCallback(
    async (m: ChatMessage) => {
      setVoViewer(null);
      setPagerSwipeLocked(false);
      const ok = await markViewOnceViewed(m);
      // في الحالتين الفقاعة بتبقى «تم فتحها» محليًا فورًا — الفرق بس
      // إن الـ RPC الناجح بيثبّتها على الخادم (والريلتايم هيأكّدها).
      setMessages((prev) =>
        prev.map((x) =>
          x.id === m.id
            ? { ...x, viewed_at: x.viewed_at ?? new Date().toISOString() }
            : x,
        ),
      );
      if (!ok) {
        // الـ RPC فشل (مش المستلم مثلًا) — العلامة محلية بس والملف
        // متساب على الخادم؛ الصورة مش هتتفتح تاني من الجهاز ده.
      }
    },
    [setVoViewer],
  );

  /** القائمة: المعلّقة (الأحدث) أولًا ثم الرسائل — المعلقة باينة بعلامة ساعة */
  const listData = useMemo<(Message | OutboxItem)[]>(
    () => [...pending, ...messages],
    [pending, messages],
  );

  /** ترتيب الرسايل الصوتية من الأقدم للأحدث — للتشغيل التلقائي
   *  المتتابع في المشغّل المشترك (messages مترتبة الأحدث أولًا) */
  const voiceQueueIds = useMemo(
    () =>
      messages
        .filter((m) => m.type === 'voice' && !m.is_deleted)
        .map((m) => m.id)
        .reverse(),
    [messages],
  );

  /** تحميل رسايل أقدم (البند 54): لما السكرول يوصل لآخر
   *  المحمّل — دفعة 100، وبيقف لما الدفعة ترجع أقل من 100. */
  const loadOlder = useCallback(async () => {
    if (loadingOlder || !hasMore || !conversationId) return;
    const real = messages.filter((m) => !m.is_deleted);
    const oldest = real[real.length - 1];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const older = await fetchMessagesBefore(
        conversationId,
        oldest.created_at,
        activeIdentityId,
      );
      const visible = older.filter((m) => !hiddenIdsRef.current.has(m.id));
      if (!visible.length) {
        setHasMore(false);
        return;
      }
      setMessages((prev) => [...prev, ...visible]);
      if (older.length < 100) setHasMore(false);
    } finally {
      setLoadingOlder(false);
    }
  }, [loadingOlder, hasMore, conversationId, messages, activeIdentityId]);

  /** ورقة «مَن تفاعل» (البند 60): دوسة الشارة بتفتح القايمة
   *  بدل ما تغيّر التفاعل */
  const [reactorsLoading, setReactorsLoading] = useState(false);
  const openReactors = useCallback(
    async (m: Message) => {
      setReactorsMsg(m);
      setReactors([]);
      setReactorsLoading(true);
      const rows = await fetchReactionUsers(m.id);
      const named = await Promise.all(
        rows.map(async (r) => {
          let name = '…';
          try {
            const pub = await fetchPublicProfile(r.userId);
            if (pub) name = pub.shown_name;
          } catch {
            // الاسم يفضل «…» لو البروفايل متجابش
          }
          return { emoji: r.emoji, name };
        }),
      );
      setReactors(named);
      setReactorsLoading(false);
    },
    [setReactorsMsg, setReactors, setReactorsLoading],
  );

  /** النطّ للرسالة الأصلية لما تدوس على اقتباس (زي واتساب) + وميض ذهبي.
   *  لو الأصلية أقدم من آخر ١٠٠ رسالة محمّلة، بنحمّل دفعات أقدم الأول
   *  (٣ دفعات كحد أقصى) وبعدين ننطّ عليها. */
  const jumpToMessage = useCallback(
    async (id: string) => {
      // تجمّع محلي بنفس ترتيب listData (المعلّقة أولًا ثم الرسايل الأحدث أولًا)
      let pool: (Message | OutboxItem)[] = [...pending, ...messages];
      let idx = pool.findIndex((x) => !('localId' in x) && x.id === id);
      let tries = 0;
      while (idx === -1 && tries < 3) {
        const real = pool.filter((x): x is Message => !('localId' in x));
        const oldest = real[real.length - 1];
        if (!oldest || !conversationId) break;
        const older = await fetchMessagesBefore(
          conversationId,
          oldest.created_at,
          activeIdentityId,
        );
        const visible = older.filter((m) => !hiddenIdsRef.current.has(m.id));
        if (!visible.length) break;
        pool = [...pool, ...visible];
        setMessages((prev) => [...prev, ...visible]);
        idx = pool.findIndex((x) => !('localId' in x) && x.id === id);
        tries += 1;
      }
      if (idx === -1) {
        appAlert(t('chat.originalNotLoaded'));
        return;
      }
      // استنّا رندر واحد لو حمّلنا دفعات أقدم قبل ما ننطّ
      if (tries > 0) await new Promise((r) => setTimeout(r, 150));
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      setHighlightId(id);
      highlightTimerRef.current = setTimeout(() => setHighlightId(null), 1600);
      listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
    },
    [pending, messages, conversationId, t, activeIdentityId],
  );

  /** شريط الرسايل المثبتة: دمج المثبتات المجلبة عند الفتح مع المثبتات
   *  في النافذة المحمّلة — إلغاء التثبيت (من أي طرف) بيشيل من البار
   *  لأن messages بتتحدّث بالريلتايم */
  const pinnedBar = useMemo(() => {
    const map = new Map<string, Message>();
    for (const m of pinnedList) map.set(m.id, m);
    for (const m of messages) {
      if (m.is_pinned) map.set(m.id, m);
      else map.delete(m.id);
    }
    return [...map.values()]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 5);
  }, [pinnedList, messages]);

  /** نتائج البحث في الرسايل النصية المحمّلة — الأقدم أولًا.
   *  البحث على النص المفكوك على الجهاز (الرسايل المشفرة بتتفك عند
   *  الجلب)؛ واللي فكها فشل مبتظهرش في النتايج (نصها ظرف مشفر). */
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter(
        (m) =>
          m.type === 'text' &&
          !m.is_deleted &&
          !m.decryptFailed &&
          (m.body ?? '').toLowerCase().includes(q),
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [searchQuery, messages]);

  const goToSearchMatch = useCallback(
    (idx: number) => {
      if (!searchMatches.length) return;
      const n = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setSearchIdx(n);
      void jumpToMessage(searchMatches[n].id);
    },
    [searchMatches, jumpToMessage],
  );

  /** اتجاهات الصفوف بعد القلب (item 32): رسايلي يمين، المستلمة شمال —
   *  في RTL اليمين = flex-start والشمال = flex-end (والعكس في LTR).
   *  التطبيق كان معكوس (رسايلي شمال) لأن flex-end في RTL = شمال. */
  const alignMine = isRTL ? 'flex-start' : 'flex-end';
  const alignOther = isRTL ? 'flex-end' : 'flex-start';

  /** قياس ارتفاعات الصفوف الفعلية (item 12): getItemLayout بيقرا
   *  الكاش ده، والتقدير تحت بديل بس للي لسه متقاسش. */
  const itemHeightsRef = useRef(new Map<string, number>());
  const onRowLayout = useCallback(
    (key: string) => (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (h > 0) itemHeightsRef.current.set(key, h);
    },
    [],
  );
  /** تقدير ارتفاع صف لسه متقاسش — للنطّ لرسايل بعيدة قبل قياسها. */
  const estimateRowHeight = useCallback(
    (it: Message | OutboxItem, idx: number): number => {
      const next = listData[idx + 1];
      const itDay =
        'localId' in it ? '' : dayKey(it.created_at);
      const showDay =
        !next ||
        'localId' in next ||
        dayKey(next.created_at) !== itDay;
      let h = showDay ? 40 : 0;
      if ('localId' in it) return h + 64;
      if (it.is_deleted) return h + 44;
      if (it.type === 'image' || it.type === 'video') return h + 230;
      if (it.type === 'voice') return h + 76;
      if (it.type === 'text' && isEmojiOnly(it.body ?? '')) return h + 84;
      // البند 16: التقدير كان 78px لرسالة سطر واحد والفقاعة
      // الحقيقية ~40px — فكل رسالة كانت قاعدة في مكان أكبر منها
      const len = (it.body ?? '').length;
      return h + 18 + Math.ceil(len / 42) * 22;
    },
    [listData, dayKey],
  );
  const getItemLayout = useCallback(
    (_data: Readonly<ArrayLike<Message | OutboxItem>> | undefined, index: number) => {
      let offset = 0;
      for (let i = 0; i < index; i++) {
        const it = listData[i];
        const k = it ? ('localId' in it ? it.localId : it.id) : '';
        offset += itemHeightsRef.current.get(k) ?? estimateRowHeight(it, i);
      }
      const cur = listData[index];
      const length = cur
        ? (itemHeightsRef.current.get(
            'localId' in cur ? cur.localId : cur.id,
          ) ?? estimateRowHeight(cur, index))
        : 72;
      return { length, offset, index };
    },
    [listData, estimateRowHeight],
  );

  /** صف القائمة — ثابت الهوية إلا لما تتغير بياناته (عشان memo الفقاعات
   *  يشتغل: الكتابة بتغيّر النص بس فالفقاعات ما بتترسمش من تاني) */
  const renderItem = useCallback(
    ({ item, index }: { item: Message | OutboxItem; index: number }) => {
      // رسالة معلّقة (أوفلاين) — فقاعة شفافة بعلامة ساعة
      if ('localId' in item) {
        return <PendingBubble item={item} />;
      }
      const mine = isMyIdentityId(item.sender_id);
      // فاصل التاريخ فوق أول رسالة في اليوم (الأقدم في المجموعة)
      const next = listData[index + 1];
      const showDay =
        !next || 'localId' in next || dayKey(next.created_at) !== dayKey(item.created_at);
      // مسافة أصغر بين رسائل نفس الشخص المتتالية
      const nextMine =
        !!next && !('localId' in next) && next.sender_id === item.sender_id;
      const gap = nextMine ? 2 : 10;
      // آخر رسالة في مجموعة متتالية من نفس المرسل (الأقدم في المجموعة):
      // الأفاتار والوقت والعلامات والذيل بيظهروا عليها بس (item 32).
      const groupLast =
        !next || 'localId' in next || next.sender_id !== item.sender_id;
      const msgReactions = reactions[item.id] ?? EMPTY_REACTIONS;
      // شارة التفاعل لازقة في الفقاعة نفسها (البند 17 — زي واتساب):
      // متداخلة في الزاوية السفلية الداخلية للفقاعة (ناحية نص الشاشة)،
      // مش طافية تحتها في الفراغ. الدوسة بتفتح «مَن تفاعل» (البند 60)
      // بدل ما تغيّر التفاعل.
      const badge = msgReactions.length ? (
        <TouchableOpacity
          style={[
            styles.reactionBadgeOnBubble,
            mine
              ? isRTL
                ? { end: -4 }
                : { start: -4 }
              : isRTL
                ? { start: -4 }
                : { end: -4 },
          ]}
          activeOpacity={0.8}
          onPress={() => void openReactors(item)}>
          <Text style={styles.reactionBadgeBelowText}>
            {msgReactions.map((r) => r.emoji).join('')}
            {msgReactions.length === 1 && msgReactions[0].count > 1
              ? ` ${msgReactions[0].count}`
              : ''}
          </Text>
        </TouchableOpacity>
      ) : null;
      const bubble = (
        <MessageBubble
          m={item}
          mine={mine}
          myId={activeIdentityId}
          avatarUri={!mine && groupLast ? otherAvatar : undefined}
          avatarName={!mine ? (otherScopedName || undefined) : undefined}
          story={item.story_id ? storyMap[item.story_id] : undefined}
          replyName={item.reply_preview ? nameFor(item.reply_preview.sender_id) : undefined}
          replySnippet={item.reply_preview ? snippetFor(item.reply_preview) : undefined}
          onReactPress={onReact}
          onMediaPress={handleMediaPress}
          onLongPress={onLongPress}
          onQuotePress={jumpToMessage}
          onViewOncePress={openViewOnce}
          showAvatar={!mine && groupLast}
          showMeta={groupLast}
          groupLast={groupLast}
          highlighted={highlightId === item.id}
          dataSaver={dataSaver}
          forceLoad={!!loadedIds[item.id]}
          onLoadMedia={handleLoadMedia}
          voiceQueue={voiceQueueIds}
        />
      );
      const pill = showDay ? (
        <View style={styles.datePill}>
          <Text style={styles.datePillText}>{dayLabel(item.created_at)}</Text>
        </View>
      ) : null;
      if (item.is_deleted) {
        return (
          <View onLayout={onRowLayout(item.id)}>
            {pill}
            <View
              style={{
                alignSelf: mine ? alignMine : alignOther,
                maxWidth: '75%',
                marginBottom: gap,
              }}>
              {bubble}
            </View>
          </View>
        );
      }
      return (
        <View onLayout={onRowLayout(item.id)}>
          {pill}
          <View
            style={{
              alignSelf: mine ? alignMine : alignOther,
              maxWidth: '75%',
              alignItems: 'center',
              // الشارة متداخلة تحت الفقاعة بـ 9px — مسافة زيادة
              // عشان متغطّيش الفقاعة اللي بعدها
              marginBottom: gap + (msgReactions.length ? 10 : 0),
            }}>
            <View style={{ position: 'relative', alignSelf: 'stretch' }}>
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
              containerStyle={{ alignSelf: 'stretch' }}
              renderLeftActions={(progress) => (
                <SwipeReplyArrow progress={progress} glyph={isRTL ? '↪' : '↩'} style={styles.replyAction} />
              )}
              renderRightActions={(progress) => (
                <SwipeReplyArrow progress={progress} glyph={isRTL ? '↩' : '↪'} style={styles.replyAction} />
              )}
              onSwipeableOpen={() => {
                startReply(item);
                swipeRefs.current.get(item.id)?.close();
              }}>
              {bubble}
            </Swipeable>
            {badge}
          </View>
        </View>
        </View>
      );
    },
    [
      listData,
      reactions,
      storyMap,
      dataSaver,
      loadedIds,
      isMyIdentityId,
      activeIdentityId,
      voiceQueueIds,
      nameFor,
      snippetFor,
      onReact,
      openReactors,
      onLongPress,
      handleMediaPress,
      handleLoadMedia,
      startReply,
      jumpToMessage,
      openViewOnce,
      highlightId,
      dayKey,
      dayLabel,
      otherAvatar,
      otherScopedName,
      styles,
      isRTL,
      alignMine,
      alignOther,
      onRowLayout,
    ],
  );

  /** الشات اللي الإرسال يروح له — الشات المفتوح نفسه. */
  const resolveSendTarget = useCallback(async (): Promise<string> => {
    return conversationId;
  }, [conversationId]);

  /** أهداف إعادة التوجيه (item 47): محادثاتي مع اسم الطرف التاني
   *  وصورته — بتتجاب لما المنتقي يتفتح (مش مع كل فتح شات). */
  const loadForwardTargets = useCallback(async () => {
    if (!me) return;
    const convs = await fetchConversations(activeIdentityId);
    const rows = await Promise.all(
      convs.map(async (c) => {
        const peerId = c.user_a === me.id ? c.user_b : c.user_a;
        try {
          const pub = await fetchPublicProfile(peerId);
          const name = pub
            ? shownNameOf({
                share_info: pub.display_name != null,
                display_name: pub.display_name ?? pub.shown_name,
                anonymous_alias: pub.anonymous_alias ?? pub.shown_name,
              })
            : '';
          return {
            id: c.id,
            name: name || pub?.shown_name || '…',
            avatar: pub ? await avatarSignedUrl(pub.avatar_url) : null,
          };
        } catch {
          return { id: c.id, name: '…', avatar: null };
        }
      }),
    );
    setForwardTargets(rows);
  }, [me, activeIdentityId, setForwardTargets]);

  /** تنفيذ إعادة التوجيه لهدف واحد (item 47): نص أو صورة/فيديو —
   *  نسخة جديدة تمامًا (مش نفس الملف)، مع لافتة «مُعاد توجيهها». */
  const doForward = useCallback(
    async (targetId: string) => {
      if (!forwardMsg || forwardSending) return;
      const src = forwardMsg;
      // البند 14: الرسالة دي اتبعتت لـ 5 شاتات قبل كده في الجلسة
      // دي — وقّف هنا بدل ما تسمح بانتشار بلا حد.
      if ((forwardCountsRef.current[src.id] ?? 0) >= 5) {
        appAlert(t('common.error'), t('chat.forwardLimitReached'));
        return;
      }
      setForwardSending(true);
      const sent =
        src.type === 'text'
          ? await forwardTextMessage(targetId, activeIdentityId, src)
          : await forwardMediaMessage(
              targetId,
              activeIdentityId,
              src,
              activeIdentityId,
            );
      setForwardSending(false);
      if (!sent) {
        appAlert(t('common.error'), t('chat.forwardFailed'));
        return;
      }
      forwardCountsRef.current[src.id] =
        (forwardCountsRef.current[src.id] ?? 0) + 1;
      setForwardMsg(null);
      setForwardTarget(null);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      // لو الهدف هو الشات المفتوح نفسه، الرسالة بتوصل من الريلتايم؛
      // غير كده تنبيه خفيف إنها اتبعتت.
      if (targetId !== conversationId) {
        appAlert('✓', t('chat.forwardSent'));
      }
    },
    [forwardMsg, forwardSending, activeIdentityId, conversationId, t, setForwardSending, setForwardMsg, setForwardTarget],
  );

  // ---------- E2EE المرحلة 2 (item 53): نسخ احتياطي + رقم أمان + تدوير ----------
  /** نسخة احتياطية مشفرة من المفتاح الخاص (عبارة سرية — لو اتنست
   *  النسخة ملهاش لازمة). */
  const onE2eeBackup = useCallback(() => {
    if (e2eeBusy) return;
    appPrompt(
      t('chat.e2eeBackupKey'),
      t('chat.e2eePassphraseHint'),
      t('chat.e2eeBackupKey'),
      async (pass) => {
        if (!pass || pass.trim().length < 4) {
          appAlert(t('common.error'), t('chat.e2eePassphraseShort'));
          return;
        }
        setE2eeBusy(true);
        const r = await createKeyBackup(activeIdentityId, pass.trim());
        setE2eeBusy(false);
        appAlert(
          r.ok ? '✓' : t('common.error'),
          r.ok ? t('chat.e2eeBackupDone') : t('chat.e2eeBackupFailed'),
        );
      },
      { secure: true },
    );
  }, [e2eeBusy, activeIdentityId, t]);

  /** استعادة المفتاح الخاص من النسخة الاحتياطية (المفتاح الحالي
   *  بيتأرشف قبل الاستبدال). */
  const onE2eeRestore = useCallback(() => {
    if (e2eeBusy) return;
    appPrompt(
      t('chat.e2eeRestoreKey'),
      t('chat.e2eePassphraseHint'),
      t('chat.e2eeRestoreKey'),
      async (pass) => {
        if (!pass || !pass.trim()) return;
        setE2eeBusy(true);
        const ok = await restoreKeyBackup(activeIdentityId, pass.trim());
        setE2eeBusy(false);
        appAlert(
          ok ? '✓' : t('common.error'),
          ok ? t('chat.e2eeRestoreDone') : t('chat.e2eeRestoreFailed'),
        );
        if (ok) void loadSafetyNumber();
      },
      { secure: true },
    );
  }, [e2eeBusy, activeIdentityId, loadSafetyNumber, t]);

  /** تدوير المفاتيح: زوج جديد، والقديم بيتأرشف فالرسايل القديمة لسه
   *  بتتقرا؛ الرسايل الجديدة بتتشفر بالمفتاح الجديد. */
  const onE2eeRotate = useCallback(() => {
    if (e2eeBusy) return;
    appAlert(t('chat.e2eeRotateKey'), t('chat.e2eeRotateConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.e2eeRotateKey'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setE2eeBusy(true);
            const ok = await rotateKeypair(activeIdentityId);
            setE2eeBusy(false);
            appAlert(
              ok ? '✓' : t('common.error'),
              ok ? t('chat.e2eeRotateDone') : t('chat.e2eeRotateFailed'),
            );
            if (ok) void loadSafetyNumber();
          })();
        },
      },
    ]);
  }, [e2eeBusy, activeIdentityId, loadSafetyNumber, t]);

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
      if (conversationId) void saveDraft(conversationId, textRef.current);
    }, 500);
    if (v.trim() && Date.now() - lastTypingSent.current > 2500) {
      lastTypingSent.current = Date.now();
      channelRef.current?.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: activeIdentityId },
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
    if (!body.trim() || sending) return;
    const replyId = replyTo?.id ?? null;
    if (clearComposer) {
      // النص بيتبعت — مفيش مسودة تحفظها: ألغي أي حفظ مؤجل
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      setText('');
      textRef.current = '';
    } else {
      // إيموجي سريع — اللي مكتوب بيفضل: احفظ المسودة فورًا
      flushDraft();
    }
    setSending(true);
    const targetId = await resolveSendTarget();
    // أوفلاين: احفظها في القائمة وهتتبعت تلقائي لما النت يرجع
    if (!online) {
      const item = await enqueueOutbox({
        conversationId: targetId,
        senderId: activeIdentityId,
        type: 'text',
        body,
        replyToId: replyId,
      });
      setPending((prev) => [item, ...prev]);
      setReplyTo(null);
      setSending(false);
      // الرسالة في القائمة وهتتبعت — المسودة ملهاش لازمة
      await clearDraft(conversationId);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      return;
    }
    const m = await sendTextMessage(targetId, activeIdentityId, body, replyId);
    setSending(false);
    if (!m) {
      // (item 56) فشل التشفير بعد الإصلاح — فشل صريح بصوت عالٍ،
      // والنص بيرجع صندوق الكتابة عشان المستخدم يحاول تاني بعد ما
      // يقفل التطبيق ويفتحه (مش بيتخزن في القائمة — القائمة هتفشل
      // بنفس السبب، ومش بيتمسح من المسودة).
      if (isE2EEUnavailableError(getLastChatSendError())) {
        if (clearComposer) {
          setText(body);
          textRef.current = body;
        }
        failSend();
        return;
      }
      // حد سرعة؟ اعرض رسالته للمستخدم (بدل ما الرسالة تتحط في القائمة
      // من غير ما يعرف هي بتتأخر ليه) — وبتفضل في القائمة وهتتبعت
      // تلقائيًا لما يعدّي الحد.
      const rl = rateLimitMessage(getLastChatSendError());
      if (rl) appAlert('⏳', rl);
      // فشل رغم الاتصال — حطها في القائمة وحاول تاني تلقائيًا
      const item = await enqueueOutbox({
        conversationId: targetId,
        senderId: activeIdentityId,
        type: 'text',
        body,
        replyToId: replyId,
      });
      setPending((prev) => [item, ...prev]);
      setReplyTo(null);
      // الرسالة في القائمة وهتتبعت — المسودة ملهاش لازمة
      await clearDraft(conversationId);
      return;
    }
    if (clearComposer) await clearDraft(conversationId);
    setReplyTo(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMessages((prev) =>
      prev.some((x) => x.id === m.id) ? prev : [attachReply(m), ...prev],
    );
  };

  const onSendText = () => {
    setAttachOpen(false);
    void sendTextBody(text, true);
  };

  /** إيموجي سريع: ضغطة واحدة بتبعته فورًا من غير ما تمسح اللي مكتوب */
  const sendQuickEmoji = (emoji: string) => {
    void sendTextBody(emoji, false);
  };

  /** ضغطة واحدة على زرار الإيموجي (البند 50): بتفتح المنتقي زي
   *  واتساب/فيسبوك — مش بتبعت فوراً. الإرسال السريع بقى خيار صريح
   *  موسوم فوق المنتقي (⚡)، وأثناء التحرير الدوسة بتفتح/تقفل
   *  الشريط زي الأول */
  const onEmojiPress = () => {
    if (editing) {
      setEmojiOpen((v) => !v);
      return;
    }
    setEmojiOpen(true);
  };

  /** الضغطة الواحدة المتواصلة على زرار الإيموجي (زي فيسبوك): الزرار
   *  ماسك الضغطة كلها — ضغطة سريعة بتبعت الإيموجي السريع، وضغطة
   *  مطوّلة بتفتح الشريط في نفس الضغطة والصباع يزحلق لفوق يختار؛
   *  الرفع على إيموجي بيبعته، والرفع برّه الإيموجي بيلغي */
  const clearEmojiLongTimer = () => {
    if (emojiLongTimerRef.current) {
      clearTimeout(emojiLongTimerRef.current);
      emojiLongTimerRef.current = null;
    }
  };

  const emojiIndexFromPage = (pageX: number, pageY: number) => {
    const r = emojiRowRectRef.current;
    if (!r || r.width <= 0) return -1;
    if (pageY < r.y - 24 || pageY > r.y + r.height + 24) return -1;
    const raw = Math.floor((pageX - r.x) / (r.width / EMOJI_QUICK.length));
    // الصف معروض RTL (أول إيموجي في أقصى اليمين) فالحساب بيتعكس:
    // من غير العكس السحب فوق القلب (يمين) كان بيجيب إيموجي الناحية التانية
    const idx = isRTL ? EMOJI_QUICK.length - 1 - raw : raw;
    return idx >= 0 && idx < EMOJI_QUICK.length ? idx : -1;
  };

  const onEmojiGrant = (evt: GestureResponderEvent) => {
    const { pageX, pageY } = evt.nativeEvent;
    emojiPressStartRef.current = { x: pageX, y: pageY };
    emojiMovedRef.current = false;
    emojiSlideRef.current = false;
    setEmojiPressed(true);
    clearEmojiLongTimer();
    emojiLongTimerRef.current = setTimeout(() => {
      emojiLongTimerRef.current = null;
      // الضغطة المطوّلة والصباع لسه نازل — الشريط يفتح في نفس الضغطة
      emojiSlideRef.current = true;
      setEmojiOpen(true);
      requestAnimationFrame(() => {
        emojiRowRef.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
          emojiRowRectRef.current = { x, y, width, height };
        });
      });
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }, EMOJI_LONG_PRESS_MS);
  };

  const onEmojiMove = (evt: GestureResponderEvent) => {
    const { pageX, pageY } = evt.nativeEvent;
    const start = emojiPressStartRef.current;
    if (start && Math.hypot(pageX - start.x, pageY - start.y) > 12) {
      emojiMovedRef.current = true;
      // اتحرك قبل ما الضغطة المطوّلة تكمل — تتلغي
      if (!emojiSlideRef.current) clearEmojiLongTimer();
    }
    if (!emojiSlideRef.current) return;
    const idx = emojiIndexFromPage(pageX, pageY);
    if (idx !== slideIdxRef.current) {
      slideIdxRef.current = idx;
      slideActive.value = idx;
      if (idx >= 0) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const onEmojiRelease = () => {
    setEmojiPressed(false);
    clearEmojiLongTimer();
    if (emojiSlideRef.current) {
      // ضغطة مطوّلة + سحب: الرفع على إيموجي بيبعته، برّه الإيموجي بيلغي
      const idx = slideIdxRef.current;
      emojiSlideRef.current = false;
      slideActive.value = -1;
      slideIdxRef.current = -1;
      if (idx >= 0) {
        onPickQuickEmoji(EMOJI_QUICK[idx]);
      } else {
        setEmojiOpen(false);
      }
      return;
    }
    // ضغطة واحدة سريعة من غير حركة — بتفتح المنتقي (البند 50)
    if (!emojiMovedRef.current) onEmojiPress();
  };

  const onEmojiTerminate = () => {
    setEmojiPressed(false);
    clearEmojiLongTimer();
    // الضغطة اتقطعت (النظام خد اللمس) — إلغاء من غير إرسال
    if (emojiSlideRef.current) setEmojiOpen(false);
    emojiSlideRef.current = false;
    slideActive.value = -1;
    slideIdxRef.current = -1;
  };

  /** اختيار إيموجي من الشريط: بيتبعت فورًا وبيبقى الإيموجي السريع الجديد
   *  (وأثناء التحرير بيتحط في نص التحرير زي الأول) */
  const onPickQuickEmoji = (e: string) => {
    if (editing) {
      onTypeEdit(editText + e);
      return;
    }
    setQuickEmoji(e);
    void saveQuickEmoji(e);
    setEmojiOpen(false);
    setEmojiHintSeen(true);
    sendQuickEmoji(e);
  };

  /** شريط الإيموجي السريع بالسحب (زي فيسبوك): سطح لمس واحد — الصبع
   *  لازم يتحرك على إيموجي، والرفع وهو على إيموجي بيبعته؛ الدوسة
   *  من غير سحب مش بتبعت حاجة، والسحب برّه الشريط بيلغي */
  const slideIndexFromEvent = (evt: GestureResponderEvent) => {
    const { locationX, locationY } = evt.nativeEvent;
    const w = slideRowWRef.current;
    const h = slideRowHRef.current;
    if (w <= 0) return -1;
    if (locationY < -24 || locationY > h + 24) return -1;
    const raw = Math.floor(locationX / (w / EMOJI_QUICK.length));
    // نفس العكس بتاع RTL — شوف emojiIndexFromPage
    const idx = isRTL ? EMOJI_QUICK.length - 1 - raw : raw;
    return idx >= 0 && idx < EMOJI_QUICK.length ? idx : -1;
  };

  const onSlideStart = (evt: GestureResponderEvent) => {
    slideMovedRef.current = false;
    const idx = slideIndexFromEvent(evt);
    slideIdxRef.current = idx;
    slideActive.value = idx;
  };

  const onSlideMove = (evt: GestureResponderEvent) => {
    slideMovedRef.current = true;
    const idx = slideIndexFromEvent(evt);
    if (idx !== slideIdxRef.current) {
      slideIdxRef.current = idx;
      slideActive.value = idx;
      if (idx >= 0) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const onSlideRelease = () => {
    const idx = slideIdxRef.current;
    slideActive.value = -1;
    slideIdxRef.current = -1;
    // دوسة من غير سحب — مش بتبعت، والشريط يفضل مفتوح
    if (!slideMovedRef.current) return;
    // اتسحب برّه الشريط — إلغاء من غير إرسال
    if (idx < 0) {
      setEmojiOpen(false);
      return;
    }
    onPickQuickEmoji(EMOJI_QUICK[idx]);
  };

  const onSlideTerminate = () => {
    slideActive.value = -1;
    slideIdxRef.current = -1;
    // السحب على الشريط اتقطع — إلغاء من غير إرسال
    setEmojiOpen(false);
  };

  /** بدء تحرير رسالة نصية خاصة بي (خلال 15 دقيقة من الإرسال) */
  const startEdit = (m: Message) => {
    if (m.type !== 'text' || m.is_deleted) return;
    const ageMs = Date.now() - new Date(m.created_at).getTime();
    if (ageMs > 15 * 60 * 1000) {
      appAlert(t('common.error'), t('chat.editExpired'));
      return;
    }
    setEditing(m);
    setEditText(m.body ?? '');
    setTimeout(() => inputRef.current?.focus(), 60);
  };

  const saveEdit = async () => {
    if (!editing || !editText.trim()) return;
    const target = editing;
    const body = editText.trim();
    setEditing(null);
    setEditText('');
    const ok = await editMessage(target.id, body);
    if (!ok) {
      appAlert(t('common.error'), t('common.error'));
      return;
    }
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
  const sendPickedMedia = async (asset: { uri: string }, isVideo: boolean) => {
    const replyId = replyTo?.id ?? null;
    const targetId = await resolveSendTarget();
    // العرض-مرة للصور بس (item 20): زر «1» بيجهّز الصورة الجاية،
    // والفيديو بيتبعت عادي حتى لو الزر شغال.
    const asViewOnce = viewOnceArmed && !isVideo;
    if (!online) {
      const item = await enqueueOutbox({
        conversationId: targetId,
        senderId: activeIdentityId,
        type: isVideo ? 'video' : 'image',
        localUri: asset.uri,
        ext: isVideo ? 'mp4' : 'jpg',
        contentType: isVideo ? 'video/mp4' : 'image/jpeg',
        bucket: 'chat-media',
        replyToId: replyId,
      });
      setPending((prev) => [item, ...prev]);
      setReplyTo(null);
      // أوفلاين: العرض-مرة مبيتخزنش في القائمة (مفيش عمود view_once
      // في الـ outbox) — الزر بيتطفي والرسالة بتتبعت عادية لما النت يرجع.
      setViewOnceArmed(false);
      return;
    }
    setSending(true);
    const path = await uploadChatFile(
      'chat-media',
      targetId,
      activeIdentityId,
      asset.uri,
      isVideo ? 'mp4' : 'jpg',
      isVideo ? 'video/mp4' : 'image/jpeg',
    );
    if (path) {
      // الفيديو بس: صورة غلاف من أول فريم — بتترفع جنب الفيديو وبتتخزن
      // في thumbnail_path عشان الفقاعة تعرضها. أي فشل هنا مبيمنعش
      // الإرسال — الفيديو بيتبعت من غير غلاف (البلاطة الغامقة زي قبل كده).
      // E2EE: في الشات المشفر مفيش غلاف أصلًا — الغلاف العادي كان
      // هيسرّب أول فريم من الفيديو المشفر.
      let thumbnailPath: string | null = null;
      const encState = await getChatE2EEState(targetId, activeIdentityId);
      if (isVideo && encState.mode !== 'encrypted') {
        try {
          const thumb = await VideoThumbnails.getThumbnailAsync(asset.uri, {
            quality: 0.7,
            time: 0,
          });
          thumbnailPath = await uploadChatFile(
            'chat-media',
            targetId,
            activeIdentityId,
            thumb.uri,
            'jpg',
            'image/jpeg',
            // الغلاف صورة عادية دايمًا (مبتتعملش أصلًا في الشات المشفر).
            { encrypt: false },
          );
        } catch {
          thumbnailPath = null;
        }
      }
      const m = await sendMediaMessage(
        targetId,
        activeIdentityId,
        isVideo ? 'video' : 'image',
        path,
        replyId,
        thumbnailPath,
        asViewOnce ? { viewOnce: true } : undefined,
      );
      if (m) {
        setMessages((prev) => [attachReply(m), ...prev]);
        setReplyTo(null);
      } else if (asViewOnce && (getLastChatSendError() ?? '').includes('view_once')) {
        // العمود لسه مش موجود على الخادم — الصورة متتبعتش عادية
        // بالغلط؛ المستخدم يبعتها تاني بعد التحديث.
        appAlert(t('common.error'), t('chat.viewOnceNotReady'));
      } else failSendRateAware();
    } else {
      // (item 56) الرفع نفسه فشل — رسالة صريحة بدل الصمت (زي الفويس).
      failSendRateAware();
    }
    setViewOnceArmed(false);
    setSending(false);
  };

  const onAttach = async () => {
    setAttachOpen(false);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    await sendPickedMedia(asset, asset.type === 'video');
  };

  /** الكاميرا — شاشة كاميرا جوّه التطبيق (كاميرا الهاتف نفسها، مش
   *  معرض الصور — على الويب launchCameraAsync كان بيفتح المعرض).
   *  الصورة بتتاخد لملف مؤقت وبتتمسح بعد الإرسال، مبتتحفظش على الهاتف. */
  const onCamera = async () => {
    setAttachOpen(false);
    if (!me || !conversationId) return;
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
    setActionMsg(null);
    setDeleteMsg(null);
    if (await softDeleteMessage(m.id)) {
      setMessages((prev) =>
        prev.map((x) =>
          x.id === m.id ? { ...x, is_deleted: true, body: null, media_path: null } : x,
        ),
      );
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
    setActionMsg(null);
    // E2EE: الإبلاغ عن رسالة مشفرة بيبعت نصها المفكوك مع البلاغ —
    // من غيره الإدارة مش هتقدر تراجعها. الموافقة صريحة في نص
    // الحوار نفسه قبل ما المستخدم يكتب السبب.
    const content =
      m.wasEncrypted && m.type === 'text' && !m.decryptFailed && !m.is_deleted
        ? (m.body ?? null)
        : null;
    const promptMessage =
      t('userProfile.reportReason') +
      (content ? `\n\n${t('chat.reportIncludesContent')}` : '');
    appPrompt(
      t('userProfile.report'),
      promptMessage,
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        if (await reportUser(me.id, m.sender_id, reason.trim(), m.id, content)) {
          appAlert('✓', t('userProfile.reportSent'));
        }
      },
    );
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

  const onBlockToggle = async () => {
    if (!otherId) return;
    setMenuOpen(false);
    if (blockedByMe) {
      if (await unblockUser(me.id, otherId)) {
        setBlockedByMe(false);
        appAlert('✓', t('chat.unblocked'));
      }
      return;
    }
    if (await blockUser(me.id, otherId)) {
      setBlockedByMe(true);
      appAlert(t('userProfile.blocked'));
    }
  };

  const onReportUser = () => {
    if (!otherId) return;
    setMenuOpen(false);
    appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason'),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        if (await reportUser(me.id, otherId, reason.trim())) {
          appAlert('✓', t('userProfile.reportSent'));
        }
      },
    );
  };

  /** البند 14: «إبلاغ + حظر» بضغطة واحدة — البلاغ بيشمل عيّنات
   *  (آخر 3 رسايل نصية من المُبلَّغ عنه في المحادثة دي) عشان
   *  الإدارة تراجع السياق مش رسالة واحدة، وبعدين الحظر فوراً. */
  const reportAndBlock = (
    targetUserId: string,
    messageId?: string,
    content?: string | null,
  ) => {
    const samples = messages
      .filter(
        (mm) =>
          mm.sender_id === targetUserId &&
          mm.type === 'text' &&
          !mm.is_deleted &&
          !mm.decryptFailed,
      )
      .slice(-3)
      .map((mm) => ({
        id: mm.id,
        body: mm.body ?? '',
        created_at: mm.created_at,
      }));
    appPrompt(
      t('userProfile.report'),
      t('userProfile.reportReason') +
        (content ? `\n\n${t('chat.reportIncludesContent')}` : ''),
      t('common.send'),
      async (reason) => {
        if (!reason?.trim()) return;
        const ok = await reportUser(
          me.id,
          targetUserId,
          reason.trim(),
          messageId,
          content ?? null,
          samples,
        );
        if (!ok) return;
        if (await blockUser(me.id, targetUserId)) {
          setBlockedByMe(true);
          appAlert('✓', t('chat.reportAndBlockDone'));
        }
      },
    );
  };

  /** إبلاغ + حظر من قايمة الـ ⋮ (على مستوى المستخدم كله) */
  const onReportAndBlock = () => {
    if (!otherId) return;
    setMenuOpen(false);
    reportAndBlock(otherId);
  };

  /** إبلاغ + حظر من ورقة الرسالة (على رسالة معيّنة — النص
   *  المفكوك بيتبعت مع البلاغ بموافقة صريحة زي sheetReport) */
  const sheetReportAndBlock = (m: Message) => {
    setActionMsg(null);
    const content =
      m.wasEncrypted && m.type === 'text' && !m.decryptFailed && !m.is_deleted
        ? (m.body ?? null)
        : null;
    reportAndBlock(m.sender_id, m.id, content);
  };

  // خلفية الشات (item 32): أخت الشات من عائلة الموجات — موجات على
  // الأطراف والوسط فاضي عشان الرسايل. 'default' = AppBackground
  // (بيختار الغامق/الفاتح من الثيم)، و'light'/'dark' الصريحين بيفرضوا
  // الأخت الفاتحة/الغامقة، و'none' = سادة من غير صورة. الأورورا القديمة
  // اتشالت من هنا (الملفين بقوا dead files للتنظيف النهائي).
  const chatBgSource =
    wallpaper === 'light'
      ? getBackgroundSource('light', 'chat')
      : wallpaper === 'dark'
        ? getBackgroundSource('dark', 'chat')
        : undefined;

  return (
    <View style={[styles.root, Platform.OS === 'web' && { height: winH }]}>
      {/* خلفية الشات: أخت الشات من عائلة الموجات — أول طفل في الجذر،
          بتغطي الشاشة كلها (cover + absoluteFill جوّه AppBackground)
          فمفيش حتة فاضية حتى لو الصورة فشلت. */}
      {wallpaper === 'none' ? null : wallpaper === 'default' ? (
        <AppBackground variant="chat" />
      ) : (
        <Image
          source={chatBgSource}
          style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
          resizeMode="cover"
        />
      )}
      {/* الترويسة (البند 16 — مؤكد من أليكس 01:44): تدرّج رمادي محايد
          من غير حبّة ولا حد — رمادي غامق شوية في الداكن، ورمادي فاتح
          شوية في النهار — عشان يشتغل على أي خلفية، وتحت الهيدر خط
          رفيع بسيط يفصل بين الهيدر والشات */}
      <LinearGradient
        colors={
          resolved === 'light'
            ? ['rgba(228,228,232,0.96)', 'rgba(242,242,245,0.96)']
            : ['rgba(46,46,48,0.96)', 'rgba(28,28,30,0.96)']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={[styles.header, { marginTop: insets.top + spacing.sm }]}>
        <TouchableOpacity
          onPress={() => {
            if (onClose) onClose();
            else router.back();
          }}
          style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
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
          <Avatar uri={otherAvatar} name={otherScopedName || undefined} size={38} />
          <View>
            <Text style={styles.headerName} numberOfLines={1} ellipsizeMode="tail">
              {otherScopedName || '...'}
              {muted ? ' 🔇' : ''}
            </Text>
            {typing ? (
              <Text style={styles.statusTyping}>{t('chat.typing')}</Text>
            ) : other?.last_seen_at ? (
              otherOnline ? (
                <Text style={styles.statusOnline}>● {t('chat.online')}</Text>
              ) : (
                <Text style={styles.statusSeen}>
                  {`${t('chat.lastSeen')} ${formatTimeAr(other.last_seen_at)}`}
                </Text>
              )
            ) : null}
          </View>
        </TouchableOpacity>
        <GlassIconButton
          name="search-outline"
          size={20}
          circular
          onPress={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setSearchQuery('');
          }}
        />
        <GlassIconButton
          name="ellipsis-vertical"
          size={22}
          circular
          onPress={() => setMenuOpen(true)}
        />
      </LinearGradient>

      {/* بحث داخل الشات + شريط الرسايل المثبتة */}
      {/* E2EE: لافتة حالة التشفير — مشفرة / فريق (مش مشفرة) /
          الطرف التاني لسه معندوش مفتاح / التشفير مكسور (item 56:
          'broken' يعني السر مش بيشتق أو العام المنشور مش مطابق —
          اللافتة عمرها ما تدّعي «مشفرة» في الحالة دي) */}
      {e2eeMode ? (
        // البند 59: كل حالات التشفير قابلة للدوس — بتفتح ورقة
        // المعلومات، مش المشفرة بس
        <TouchableOpacity activeOpacity={0.7} onPress={openE2eeSheet}>
          <Text style={styles.e2eeBanner}>
            {e2eeMode === 'encrypted'
              ? t('chat.encryptedBanner')
              : e2eeMode === 'team'
                ? t('chat.notEncryptedTeam')
                : e2eeMode === 'broken'
                  ? t('chat.e2eeBroken')
                  : t('chat.notEncryptedNoKey')}
          </Text>
        </TouchableOpacity>
      ) : null}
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
            autoFocus
          />
          {searchQuery.trim() ? (
            <Text
              style={[
                styles.searchCount,
                !searchMatches.length && { color: colors.danger },
              ]}>
              {searchMatches.length
                ? `${searchIdx + 1}/${searchMatches.length}`
                : t('chat.noResults')}
            </Text>
          ) : (
            // البند 55: نطاق البحث موضّح — الرسايل المحمّلة بس
            <Text style={styles.searchScope}>
              {i18n.language?.startsWith('ar')
                ? 'يبحث في الرسائل المحمّلة'
                : 'Searches loaded messages'}
            </Text>
          )}
          <TouchableOpacity
            onPress={() => goToSearchMatch(searchIdx - 1)}
            disabled={!searchMatches.length}
            hitSlop={8}>
            <Ionicons name="chevron-up" size={22} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => goToSearchMatch(searchIdx + 1)}
            disabled={!searchMatches.length}
            hitSlop={8}>
            <Ionicons name="chevron-down" size={22} color={colors.text} />
          </TouchableOpacity>
          {/* البند 55: زر ✕ بيقفل شريط البحث */}
          <TouchableOpacity
            onPress={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            hitSlop={8}>
            <Ionicons name="close" size={22} color={colors.muted} />
          </TouchableOpacity>
        </View>
      ) : null}
      {pinnedBar.length > 0 ? (
        <View style={styles.pinnedBar}>
          <TouchableOpacity
            style={styles.pinnedBarHeader}
            onPress={() => setPinCollapsed((v) => !v)}
            hitSlop={8}>
            <Ionicons name="pin" size={16} color={colors.accent} />
            <Text style={styles.pinnedBarTitle}>
              {t('chat.pinnedMessages')} ({pinnedBar.length})
            </Text>
            <Ionicons
              name={pinCollapsed ? 'chevron-down' : 'chevron-up'}
              size={16}
              color={colors.muted}
            />
          </TouchableOpacity>
          {!pinCollapsed ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
              {pinnedBar.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => void jumpToMessage(m.id)}
                  style={styles.pinnedChip}>
                  <Text numberOfLines={1} style={styles.pinnedChipText}>
                    {m.type === 'text' && m.body
                      ? m.decryptFailed
                        ? t('chat.decryptFailed')
                        : m.body
                      : `📎 ${m.type}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}

      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      {/* الرسائل */}
      <FlatList
        ref={listRef}
        data={listData}
        inverted
        // القايمة بتتجمد طول الضغطة على المايك — الرسايل ما تتسحبش
        // مع صبعك وأنت بتسجل (زي واتساب)؛ بترجع أول ما ترفع إصبعك
        scrollEnabled={phase !== 'recording'}
        keyExtractor={(m) => ('localId' in m ? m.localId : m.id)}
        contentContainerStyle={{ padding: spacing.md }}
        renderItem={renderItem}
        // ضبط أداء (item 12): تخطيط من الارتفاعات المقاسة (مع تقدير
        // للي لسه متقاسش) فالنطّ لرسايل بعيدة ميفشلش، والصفوف اللي برّه
        // الشاشة بتتفك، ونافذة رسم صغيرة فإعادة الرسم أثناء التسجيل
        // مبتلمسش إلا اللي باين.
        getItemLayout={getItemLayout}
        removeClippedSubviews
        windowSize={11}
        maxToRenderPerBatch={10}
        initialNumToRender={20}
        updateCellsBatchingPeriod={50}
        // البند 54: السكرول لأقدم الرسايل بيحمّل دفعة أقدم — بدل
        // ما السجل يقف بصمت عند 100 رسالة
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.3}
        ListFooterComponent={
          loadingOlder ? (
            <View style={{ paddingVertical: spacing.md, alignItems: 'center' }}>
              <ActivityIndicator color={colors.muted} />
            </View>
          ) : !hasMore && messages.length > 0 ? (
            <Text
              style={{
                color: colors.faint,
                fontSize: fonts.sizes.sm,
                textAlign: 'center',
                paddingVertical: spacing.md,
              }}>
              {i18n.language?.startsWith('ar')
                ? 'نهاية السجل'
                : 'End of history'}
            </Text>
          ) : undefined
        }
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

      {/* شريط الرد (اقتباس) */}
      {replyTo && phase === 'idle' && !blockedByMe ? (
        <View style={styles.replyBar}>
          <View style={{ flex: 1 }}>
            {/* النهار: الاسم بلون بنفسجي غامق (#9333ea) بدل accent الفاتح — الشريط نفسه يفضل شفاف */}
            <Text
              style={[
                styles.replyBarName,
                resolved === 'light' && { color: colors.primaryBright },
              ]}>
              {t('chat.replyingTo')} {nameFor(replyTo.sender_id)}
            </Text>
            <Text style={styles.replyBarText} numberOfLines={1}>
              {snippetFor(replyTo)}
            </Text>
          </View>
          {resolved === 'light' ? (
            <TouchableOpacity
              style={styles.replyCloseSolid}
              onPress={() => setReplyTo(null)}
              hitSlop={6}>
              <Ionicons name="close" size={18} color={colors.white} />
            </TouchableOpacity>
          ) : (
            <GlassIconButton name="close" size={15} circular onPress={() => setReplyTo(null)} />
          )}
        </View>
      ) : null}

      {/* منطقة الإدخال */}
      {blockedByMe ? (
        <View style={styles.blockedBar}>
          <Text style={{ color: colors.danger }}>{t('chat.blockedNotice')}</Text>
          {/* البند 65: إلغاء الحظر من الشريط نفسه — مش من قايمة ⋮ */}
          <TouchableOpacity
            onPress={() => void onBlockToggle()}
            hitSlop={8}
            style={styles.unblockBtn}>
            <Text style={styles.unblockBtnText}>
              {i18n.language?.startsWith('ar') ? 'إلغاء الحظر' : 'Unblock'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : phase === 'tap' ? (
        <View style={styles.tapRecorder}>
          <View style={styles.tapWaveRow}>
            <RecTimerRow
              recorder={recorder}
              paused={recPaused}
              onTick={onRecTick}
            />
          </View>
          <Text style={styles.tapHint}>{t('chat.tapSendOrCancel')}</Text>
          <View style={styles.tapControls}>
            <TouchableOpacity onPress={() => void cancelRecording()} hitSlop={8}>
              <Ionicons name="trash-outline" size={26} color={colors.danger} />
            </TouchableOpacity>
            <TouchableOpacity onPress={toggleRecPause} style={styles.tapPausePill}>
              <Ionicons
                name={recPaused ? 'play' : 'pause'}
                size={16}
                color={colors.text}
              />
              <Text style={styles.tapPauseText}>
                {recPaused ? t('chat.recResume') : t('chat.recPause')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void stopAndSendRecording()}
              style={styles.tapSendBtn}>
              <Ionicons name="send" size={22} color={colors.onPrimary} style={sendFlip} />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          {editing ? (
            <View style={styles.editBar}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <GlassIconChip name="pencil-outline" size={15} />
                {/* النهار: لون أغمق عشان يبان على الشريط الشفاف */}
                <Text
                  style={[
                    styles.editBarText,
                    resolved === 'light' && { color: colors.primaryBright },
                  ]}>
                  {t('chat.editMessage')}
                </Text>
              </View>
              {resolved === 'light' ? (
                <TouchableOpacity
                  style={styles.replyCloseSolid}
                  onPress={() => {
                    setEditing(null);
                    setEditText('');
                  }}
                  hitSlop={6}>
                  <Ionicons name="close" size={18} color={colors.white} />
                </TouchableOpacity>
              ) : (
                <GlassIconButton
                  name="close"
                  size={15}
                  circular
                  onPress={() => {
                    setEditing(null);
                    setEditText('');
                  }}
                />
              )}
            </View>
          ) : null}
          {emojiOpen ? (
            <>
              {/* الإرسال السريع — خيار صريح موسوم (البند 50):
                  دوسة بتبعت الإيموجي المفضّل فوراً */}
              <TouchableOpacity
                style={styles.quickEmojiRow}
                onPress={() => {
                  sendQuickEmoji(quickEmoji);
                  setEmojiOpen(false);
                }}>
                <Text style={{ fontSize: 20 }}>{quickEmoji}</Text>
                <Text style={styles.quickEmojiText}>
                  {i18n.language?.startsWith('ar')
                    ? 'إرسال سريع'
                    : 'Quick send'}
                </Text>
                <Ionicons name="flash" size={16} color={colors.primaryBright} />
              </TouchableOpacity>
              {!emojiHintSeen ? (
                <TouchableOpacity onPress={() => setEmojiHintSeen(true)}>
                  <Text style={styles.emojiHint}>
                    {i18n.language?.startsWith('ar')
                      ? 'دوسة على أي إيموجي بتبعته فوراً • ضغطة مطوّلة على زرار الإيموجي بتفتح الشريط'
                      : 'Tap any emoji to send it right away'}
                  </Text>
                </TouchableOpacity>
              ) : null}
              <View
                ref={emojiRowRef}
                style={styles.emojiRowBar}
              onLayout={(e) => {
                slideRowWRef.current = e.nativeEvent.layout.width;
                slideRowHRef.current = e.nativeEvent.layout.height;
              }}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              // السحب على الشريط نفسه ميتقطعش — القايمة فوقه ممكن
              // تسرق اللمس لما الصباع يطلع لفوق (نفس حماية زرار المايك)
              onResponderTerminationRequest={() => false}
              onResponderGrant={onSlideStart}
              onResponderMove={onSlideMove}
              onResponderRelease={onSlideRelease}
              onResponderTerminate={onSlideTerminate}>
              {EMOJI_QUICK.map((e, i) => (
                <SlideEmoji key={e} e={e} index={i} active={slideActive} />
              ))}
            </View>
            </>
          ) : null}
          {/* شريط الإرفاق الزجاجي (صورة/كاميرا/هدية) — زي الصورة المرجعية؛
              بيتفتح من + وبيتقفل بعد الاختيار أو الإرسال */}
          {attachOpen && phase === 'idle' && !editing ? (
            <View style={styles.attachBar}>
              <BlurView
                intensity={resolved === 'light' ? 20 : 32}
                tint={resolved === 'light' ? 'light' : 'dark'}
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
              />
              <GlassIconButton
                name="image-outline"
                size={22}
                circular
                onPress={() => void onAttach()}
              />
              <GlassIconButton
                name="camera-outline"
                size={22}
                circular
                onPress={() => void onCamera()}
              />
              {/* عرض-مرة (item 20 + البند 61): زر موسوم «مرة واحدة»
                  بدل حرف «1» لوحده — الصورة الجاية بتتبعت عرض-مرة
                  (بتتمسح بعد أول مشاهدة)؛ الفيديو لأ. */}
              <TouchableOpacity
                onPress={() => {
                  setViewOnceArmed((v) => !v);
                  Haptics.selectionAsync().catch(() => {});
                }}
                hitSlop={8}
                style={[
                  styles.viewOnceToggle,
                  viewOnceArmed && {
                    backgroundColor: colors.primaryCalm,
                    borderColor: colors.primaryCalm,
                  },
                ]}>
                <Text
                  style={[
                    styles.viewOnceToggleText,
                    viewOnceArmed && { color: colors.onPrimary },
                  ]}>
                  1
                </Text>
                <Text
                  style={[
                    styles.viewOnceToggleLabel,
                    viewOnceArmed && { color: colors.onPrimary },
                  ]}>
                  {i18n.language?.startsWith('ar') ? 'مرة واحدة' : 'Once'}
                </Text>
              </TouchableOpacity>
              {/* البند 61: ✕ صريحة بتقفل شريط الإرفاق */}
              <GlassIconButton
                name="close"
                size={20}
                circular
                onPress={() => setAttachOpen(false)}
              />
            </View>
          ) : null}
          {shortRecHint ? (
            <Text style={styles.tooShortHint}>{t('chat.recTooShort')}</Text>
          ) : null}
          {/* البند 63: تلميح تدريبي مرة واحدة في أول تسجيل */}
          {phase === 'recording' && !recCoachSeen ? (
            <Text style={styles.recCoachHint}>
              {i18n.language?.startsWith('ar')
                ? 'اضغط مطولاً للتسجيل • دوسة للقفل • اسحب للإلغاء'
                : 'Hold to record • Tap to lock • Swipe to cancel'}
            </Text>
          ) : null}
          <Reanimated.View style={[styles.composer, composerMarginStyle]}>
            {/* أيقونة السلة بتظهر وتكبر كل ما السحب باتجاه الإلغاء يقرّب منه —
                بتتحدث من الـ SharedValue من غير إعادة رسم */}
            {phase === 'recording' ? (
              <Reanimated.View
                pointerEvents="none"
                style={[styles.recCancelIcon, trashAnimStyle]}>
                <Ionicons name="trash-outline" size={26} color={colors.danger} />
              </Reanimated.View>
            ) : null}
            {/* زرار + زجاجي دائري (بدل 📎) — نفس وظيفة الإرفاق،
                بس بالشكل المرجعي؛ بيختفي وقت التسجيل/التحرير */}
            {phase === 'idle' && !editing ? (
              <GlassIconButton
                name="add"
                size={24}
                circular
                onPress={() => setAttachOpen((v) => !v)}
              />
            ) : null}
            <View style={[styles.inputWrap, glowSoft]}>
              <BlurView
                intensity={resolved === 'light' ? 20 : 32}
                tint={resolved === 'light' ? 'light' : 'dark'}
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
              />
              {phase === 'recording' ? (
                <View style={styles.recIndicator}>
                  <PulseDot />
                  <RecTimerText recorder={recorder} onTick={onRecTick} />
                  <Text
                    style={[
                      styles.recHint,
                      recZone === 'cancel' && { color: colors.danger },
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
                  <View
                    onStartShouldSetResponder={() => true}
                    onMoveShouldSetResponder={() => true}
                    // لازم نرفض تسليم اللمس — من غير ده الشريط أو قايمة
                    // الرسايل بيسرقوا الضغطة أول ما الصباع يزحلق لفوق
                    // والشريط بيتقفل في نص السحب (نفس حماية زرار المايك)
                    onResponderTerminationRequest={() => false}
                    onResponderGrant={onEmojiGrant}
                    onResponderMove={onEmojiMove}
                    onResponderRelease={onEmojiRelease}
                    onResponderTerminate={onEmojiTerminate}
                    style={{ padding: 4, margin: -4 }}>
                    <View style={{ transform: [{ scale: emojiPressed ? 1.15 : 1 }] }}>
                      <Text style={{ fontSize: 22 }}>{quickEmoji}</Text>
                    </View>
                  </View>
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
            {editing ? (
              <TouchableOpacity onPress={saveEdit} style={styles.sendBtn}>
                <Ionicons name="checkmark" size={20} color={colors.onPrimary} />
              </TouchableOpacity>
            ) : text.trim() ? (
              <TouchableOpacity onPress={onSendText} style={styles.sendBtn}>
                <Ionicons name="send" size={18} color={colors.onPrimary} style={sendFlip} />
              </TouchableOpacity>
            ) : (
              <View
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderTerminationRequest={() => false}
                onResponderGrant={recGrant}
                onResponderMove={recMove}
                onResponderRelease={recRelease}
                onResponderTerminate={recTerminate}
                style={{ padding: 4, margin: -4 }}>
                {/* القفل فوق زرار المايك نفسه — مربوط بالمايك مش بموضع
                    ثابت في الشاشة، فبيظهر فوقه على طول زي واتساب */}
                {phase === 'recording' ? (
                  <Reanimated.View
                    pointerEvents="none"
                    style={[styles.recLockIcon, lockAnimStyle]}>
                    <Ionicons name="chevron-up" size={16} color={colors.muted} />
                    <Ionicons
                      name={recZone === 'lock' ? 'lock-closed' : 'lock-open-outline'}
                      size={26}
                      color={colors.primaryBright}
                    />
                  </Reanimated.View>
                ) : null}
                {/* الزرار بيكبر ×1.4 من أول لحظة الضغط ويفضل كبير طول
                    الضغطة، وبيبقى زجاجي بنفسجي وهو بيسجّل */}
                <View
                  style={[
                    styles.micBtn,
                    (phase === 'recording' || micPressed) && styles.micBtnHeld,
                    micPressed && { transform: [{ scale: 1.4 }] },
                  ]}>
                  <Ionicons
                    name="mic"
                    size={26}
                    color={
                      phase === 'recording' || micPressed
                        ? colors.primaryBright
                        : colors.onPrimary
                    }
                  />
                </View>
              </View>
            )}
          </Reanimated.View>
        </>
      )}
      </KeyboardAvoidingView>

      {/* ورقة إجراءات الرسالة: تفاعلات + رد + نسخ + إعادة توجيه + حذف/إبلاغ
          (item 41: مسطّحة، من غير حدود ولا دواير — الإيموجي النشط بنقطة
          لافندر هادية تحته) */}
      <Modal
        transparent
        visible={!!actionMsg}
        animationType="fade"
        onRequestClose={() => setActionMsg(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setActionMsg(null)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            {actionMsg && !actionMsg.is_deleted ? (
              <View style={styles.emojiRow}>
                {REACTION_EMOJIS.map((e) => {
                  const active =
                    reactions[actionMsg.id]?.find((r) => r.mine)?.emoji === e;
                  return (
                    <TouchableOpacity
                      key={e}
                      style={styles.emojiBtn}
                      onPress={() => {
                        onReact(actionMsg, e);
                        setActionMsg(null);
                      }}>
                      <Text style={{ fontSize: 26 }}>{e}</Text>
                      <View
                        style={[
                          styles.emojiDot,
                          active && { backgroundColor: colors.primaryCalm },
                        ]}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            {actionMsg && !actionMsg.is_deleted ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  startReply(actionMsg);
                  setActionMsg(null);
                }}>
                <GlassIconChip name="return-up-back-outline" />
                <Text style={styles.sheetRowText}>{t('chat.reply')}</Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg &&
            actionMsg.type === 'text' &&
            !actionMsg.is_deleted &&
            !actionMsg.decryptFailed ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  void Clipboard.setStringAsync(actionMsg.body ?? '');
                  setActionMsg(null);
                  Haptics.selectionAsync().catch(() => {});
                }}>
                <GlassIconChip name="copy-outline" />
                <Text style={styles.sheetRowText}>{t('common.copy')}</Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg &&
            (actionMsg.type === 'text' ||
              actionMsg.type === 'image' ||
              actionMsg.type === 'video') &&
            !actionMsg.is_deleted &&
            !actionMsg.decryptFailed &&
            !(actionMsg as ChatMessage).view_once ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  setForwardMsg(actionMsg as ChatMessage);
                  setForwardQuery('');
                  setActionMsg(null);
                  void loadForwardTargets();
                }}>
                <GlassIconChip name="arrow-redo-outline" />
                <Text style={styles.sheetRowText}>{t('chat.forward')}</Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg && !actionMsg.is_deleted ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  void togglePin(actionMsg);
                  setActionMsg(null);
                }}>
                <GlassIconChip name="pin-outline" />
                <Text style={styles.sheetRowText}>
                  {actionMsg.is_pinned ? t('chat.unpinMessage') : t('chat.pinMessage')}
                </Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg &&
            isMyIdentityId(actionMsg.sender_id) &&
            actionMsg.type === 'text' &&
            !actionMsg.is_deleted ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  setActionMsg(null);
                  startEdit(actionMsg);
                }}>
                <GlassIconChip name="pencil-outline" />
                <Text style={styles.sheetRowText}>{t('chat.editMessage')}</Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg && !actionMsg.is_deleted ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => {
                  setActionMsg(null);
                  setDeleteMsg(actionMsg);
                }}>
                <GlassIconChip name="trash-outline" danger />
                <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                  {t('chat.deleteMessage')}
                </Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg && !isMyIdentityId(actionMsg.sender_id) ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => sheetReport(actionMsg)}>
                <GlassIconChip name="flag-outline" />
                <Text style={styles.sheetRowText}>{t('chat.reportMessage')}</Text>
              </TouchableOpacity>
            ) : null}
            {actionMsg && !isMyIdentityId(actionMsg.sender_id) ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => sheetReportAndBlock(actionMsg)}>
                <GlassIconChip name="flag-outline" danger />
                <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                  {t('chat.reportMessageAndBlock')}
                </Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => setActionMsg(null)}>
              <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                {t('common.cancel')}
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* اختيار نوع الحذف: "لدي" (بتختفي عندي بس) أو "لدي الجميع"
          (بتمسح من الطرفين) — رسايل غيري ملهاش إلا "لدي" */}
      <Modal
        transparent
        visible={!!deleteMsg}
        animationType="fade"
        onRequestClose={() => setDeleteMsg(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setDeleteMsg(null)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => deleteMsg && void deleteForMe(deleteMsg)}>
              <GlassIconChip name="eye-off-outline" />
              <Text style={styles.sheetRowText}>{t('chat.deleteForMe')}</Text>
            </TouchableOpacity>
            {deleteMsg && isMyIdentityId(deleteMsg.sender_id) ? (
              <TouchableOpacity
                style={styles.sheetRow}
                onPress={() => deleteMsg && void sheetDelete(deleteMsg)}>
                <GlassIconChip name="trash-outline" danger />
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
          </Pressable>
        </Pressable>
      </Modal>

      {/* منتقي هدف إعادة التوجيه (item 47): قايمة محادثات مسطّحة + بحث —
          الضغطة بتبعت نسخة جديدة مع لافتة «مُعاد توجيهها». */}
      <Modal
        transparent
        visible={!!forwardMsg}
        animationType="fade"
        onRequestClose={() => {
          setForwardMsg(null);
          setForwardTarget(null);
        }}>
        <Pressable
          style={styles.sheetBackdrop}
          onPress={() => {
            setForwardMsg(null);
            setForwardTarget(null);
          }}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <Text style={styles.forwardTitle}>{t('chat.forwardPickTarget')}</Text>
            {forwardTarget && forwardMsg ? (
              // البند 52: تأكيد قبل الإرسال — المستلم + صورته +
              // معاينة الرسالة، وبعدين إرسال/إلغاء
              <View>
                <View style={styles.forwardConfirmRow}>
                  <Avatar uri={forwardTarget.avatar} name={forwardTarget.name} size={44} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.forwardConfirmName} numberOfLines={1}>
                      {forwardTarget.name}
                    </Text>
                    <Text style={styles.forwardConfirmPreview} numberOfLines={2}>
                      {forwardMsg.type === 'text'
                        ? (forwardMsg.body ?? '')
                        : forwardMsg.type === 'voice'
                          ? t('chats.voiceNote')
                          : forwardMsg.type === 'image'
                            ? t('chats.photo')
                            : t('chats.video')}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={[
                    styles.e2eeSheetButton,
                    forwardSending && { opacity: 0.6 },
                  ]}
                  disabled={forwardSending}
                  onPress={() => void doForward(forwardTarget.id)}>
                  <Text style={styles.e2eeSheetButtonText}>
                    {forwardSending ? '…' : t('common.send')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.sheetRow}
                  onPress={() => setForwardTarget(null)}>
                  <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                    {t('common.back')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TextInput
                  style={styles.forwardSearch}
                  value={forwardQuery}
                  onChangeText={setForwardQuery}
                  placeholder={t('chat.forwardSearch')}
                  placeholderTextColor={colors.faint}
                />
                <FlatList
                  data={forwardTargets.filter((c) =>
                    c.name.toLowerCase().includes(forwardQuery.trim().toLowerCase()),
                  )}
                  keyExtractor={(c) => c.id}
                  style={{ maxHeight: 320 }}
                  renderItem={({ item: c }) => (
                    <TouchableOpacity
                      style={styles.forwardRow}
                      disabled={forwardSending}
                      onPress={() => setForwardTarget(c)}>
                      <Avatar uri={c.avatar} name={c.name} size={38} />
                      <Text style={styles.forwardRowText} numberOfLines={1}>
                        {c.name}
                      </Text>
                      {c.id === conversationId ? (
                        <Text style={styles.forwardHere}>{t('chat.forwardHere')}</Text>
                      ) : null}
                    </TouchableOpacity>
                  )}
                  ListEmptyComponent={
                    <Text style={styles.forwardEmpty}>{t('chat.forwardNoChats')}</Text>
                  }
                />
              </>
            )}
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setForwardMsg(null);
                setForwardTarget(null);
              }}>
              <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                {t('common.cancel')}
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ورقة «مَن تفاعل» (البند 60): دوسة شارة التفاعل بتفتحها */}
      <Modal
        transparent
        visible={!!reactorsMsg}
        animationType="fade"
        onRequestClose={() => setReactorsMsg(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setReactorsMsg(null)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <Text style={styles.forwardTitle}>
              {i18n.language?.startsWith('ar') ? 'التفاعلات' : 'Reactions'}
            </Text>
            {reactorsLoading ? (
              <View style={{ paddingVertical: spacing.lg, alignItems: 'center' }}>
                <ActivityIndicator color={colors.muted} />
              </View>
            ) : reactors.length === 0 ? (
              <Text style={styles.forwardEmpty}>
                {i18n.language?.startsWith('ar') ? 'لا توجد تفاعلات' : 'No reactions'}
              </Text>
            ) : (
              reactors.map((r, i) => (
                <View key={`${i}-${r.emoji}`} style={styles.reactorsRow}>
                  <Text style={{ fontSize: 22 }}>{r.emoji}</Text>
                  <Text style={styles.reactorsName} numberOfLines={1}>
                    {r.name}
                  </Text>
                </View>
              ))
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* قائمة الـ 3 نقط: الوسائط، الكتم، الهدية، الحظر، الإبلاغ */}
      <Modal
        transparent
        visible={menuOpen}
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setMenuOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setMenuOpen(false);
                router.push({
                  pathname: '/chat-media',
                  params: { conversationId },
                });
              }}>
              <GlassIconChip name="image-outline" />
              <Text style={styles.sheetRowText}>{t('chat.menuMedia')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onToggleMute}>
              <GlassIconChip name={muted ? 'volume-high-outline' : 'volume-mute-outline'} />
              <Text style={styles.sheetRowText}>
                {muted ? t('chat.menuUnmute') : t('chat.menuMute')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onBlockToggle}>
              <GlassIconChip
                name={blockedByMe ? 'checkmark-outline' : 'ban-outline'}
                danger={!blockedByMe}
              />
              <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                {blockedByMe ? t('chat.menuUnblock') : t('chat.menuBlock')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onReportUser}>
              <GlassIconChip name="flag-outline" danger />
              <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                {t('chat.menuReport')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={onReportAndBlock}>
              <GlassIconChip name="flag-outline" danger />
              <Text style={[styles.sheetRowText, { color: colors.danger }]}>
                {t('chat.reportAndBlock')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => setMenuOpen(false)}>
              <Text style={[styles.sheetRowText, { color: colors.muted }]}>
                {t('common.cancel')}
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ورقة معلومات التشفير — بتتفتح من لافتة التشفير فوق الرسايل */}
      <Modal
        transparent
        visible={e2eeSheetOpen}
        animationType="slide"
        onRequestClose={closeE2eeSheet}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeE2eeSheet} />
          <GestureDetector gesture={e2eeSheetPan}>
            <Reanimated.View style={[styles.sheet, styles.e2eeSheet, e2eeSheetAnimStyle]}>
              <View style={styles.e2eeSheetHandle} />
              <TouchableOpacity
                style={styles.e2eeSheetClose}
                onPress={closeE2eeSheet}
                hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </TouchableOpacity>
              <View style={styles.e2eeVault}>
                <Ionicons name="lock-closed" size={34} color="#ffffff" />
              </View>
              <Text style={styles.e2eeSheetTitle}>{t('chat.e2eeSheetTitle')}</Text>
              <Text style={styles.e2eeSheetBody}>{t('chat.e2eeSheetBody')}</Text>
              <View style={styles.e2eeSheetRows}>
                <View style={[styles.e2eeSheetRow, styles.e2eeSheetRowDivider]}>
                  <View style={styles.e2eeRowIcon}>
                    <Ionicons name="chatbubbles-outline" size={20} color={colors.primary} />
                  </View>
                  <Text style={styles.e2eeSheetRowText}>{t('chat.e2eeSheetRowText')}</Text>
                </View>
                <View style={[styles.e2eeSheetRow, styles.e2eeSheetRowDivider]}>
                  <View style={styles.e2eeRowIcon}>
                    <Ionicons name="image-outline" size={20} color={colors.primary} />
                  </View>
                  <Text style={styles.e2eeSheetRowText}>{t('chat.e2eeSheetRowMedia')}</Text>
                </View>
                <View style={styles.e2eeSheetRow}>
                  <View style={styles.e2eeRowIcon}>
                    <Ionicons name="attach-outline" size={20} color={colors.primary} />
                  </View>
                  <Text style={styles.e2eeSheetRowText}>{t('chat.e2eeSheetRowFiles')}</Text>
                </View>
              </View>
              {/* (البند 22) السبب الدقيق لفشل التشفير — بيظهر لما
                  الوضع مكسور أو الطرف لسه معندوش مفتاح، مع زر نسخ
                  عشان يتبعت للدعم بدل الحوار العام */}
              {(e2eeMode === 'broken' || e2eeMode === 'no-key') && e2eeHealth ? (
                <View style={styles.e2eeDiagBox}>
                  <Text style={styles.e2eeDiagTitle}>
                    {i18n.language?.startsWith('ar')
                      ? 'حالة التشفير'
                      : 'Encryption status'}
                  </Text>
                  <Text style={styles.e2eeDiagText} selectable>
                    {e2eeHealth.status}
                    {e2eeHealth.detail ? ` — ${e2eeHealth.detail}` : ''}
                  </Text>
                  {e2eeDiag ? (
                    <Text style={styles.e2eeDiagText} selectable>
                      {e2eeDiag}
                    </Text>
                  ) : null}
                  <TouchableOpacity
                    style={styles.e2eeStage2Row}
                    onPress={() => {
                      void Clipboard.setStringAsync(
                        `${e2eeHealth.status} — ${e2eeHealth.detail}${e2eeDiag ? `\n${e2eeDiag}` : ''}`,
                      );
                      Haptics.selectionAsync().catch(() => {});
                    }}>
                    <GlassIconChip name="copy-outline" />
                    <Text style={styles.sheetRowText}>
                      {i18n.language?.startsWith('ar')
                        ? 'نسخ التشخيص للدعم'
                        : 'Copy diagnosis for support'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {/* المرحلة 2 (item 53): رقم الأمان + QR + نسخ احتياطي + تدوير.
                  رقم الأمان بيتقارن مع الطرف التاني (قراءة/نسخ/QR) عشان
                  يتأكد مفيش وسيط؛ المسح بيقارن رمز الطرف الآخر بالرقم
                  المحسوب هنا وبيقول مطابق ولا لأ. */}
              <View style={styles.e2eeStage2}>
                {safetyNumber ? (
                  <>
                    <Text style={styles.e2eeStage2Label}>{t('chat.e2eeSafetyNumber')}</Text>
                    <Text style={styles.e2eeSafetyNumber} selectable>
                      {safetyNumber}
                    </Text>
                    <TouchableOpacity
                      style={styles.e2eeStage2Row}
                      onPress={() => {
                        void Clipboard.setStringAsync(safetyNumber);
                        Haptics.selectionAsync().catch(() => {});
                      }}>
                      <GlassIconChip name="copy-outline" />
                      <Text style={styles.sheetRowText}>{t('chat.e2eeCopySafetyNumber')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.e2eeStage2Row}
                      onPress={() => setQrViewerOpen(true)}>
                      <GlassIconChip name="qr-code-outline" />
                      <Text style={styles.sheetRowText}>{t('chat.e2eeShowQr')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.e2eeStage2Row}
                      onPress={() => setQrScannerOpen(true)}>
                      <GlassIconChip name="scan-outline" />
                      <Text style={styles.sheetRowText}>{t('chat.e2eeScanQr')}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
                <TouchableOpacity
                  style={styles.e2eeStage2Row}
                  disabled={e2eeBusy}
                  onPress={onE2eeBackup}>
                  <GlassIconChip name="cloud-upload-outline" />
                  <Text style={styles.sheetRowText}>{t('chat.e2eeBackupKey')}</Text>
                </TouchableOpacity>
                {hasBackup ? (
                  <TouchableOpacity
                    style={styles.e2eeStage2Row}
                    disabled={e2eeBusy}
                    onPress={onE2eeRestore}>
                    <GlassIconChip name="cloud-download-outline" />
                    <Text style={styles.sheetRowText}>{t('chat.e2eeRestoreKey')}</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.e2eeStage2Row}
                  disabled={e2eeBusy}
                  onPress={onE2eeRotate}>
                  <GlassIconChip name="refresh-outline" />
                  <Text style={styles.sheetRowText}>{t('chat.e2eeRotateKey')}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.e2eeSheetButton}
                onPress={() => {
                  closeE2eeSheet();
                  router.push('/trust-center');
                }}>
                <Text style={styles.e2eeSheetButtonText}>{t('chat.e2eeSheetLearnMore')}</Text>
              </TouchableOpacity>
            </Reanimated.View>
          </GestureDetector>
        </View>
      </Modal>

      {/* رمز QR لرقم الأمان (item 53): بطاقة بيضاء فيها الرمز + الرقم
          نفسه — الطرف التاني يمسحه من جهازه ويقارنه برقمه. */}
      <Modal
        transparent
        visible={qrViewerOpen && !!safetyNumber}
        animationType="fade"
        onRequestClose={() => setQrViewerOpen(false)}>
        {safetyNumber ? (
          <SafetyQrModal
            safetyNumber={safetyNumber}
            onClose={() => setQrViewerOpen(false)}
          />
        ) : null}
      </Modal>

      {/* ماسح رمز QR للطرف الآخر (item 53): بيقارن الأرقام الممسوحة
          برقم الأمان المحسوب هنا وبيقول مطابق ولا لأ. */}
      <Modal
        transparent={false}
        visible={qrScannerOpen && !!safetyNumber}
        animationType="slide"
        onRequestClose={() => setQrScannerOpen(false)}>
        {safetyNumber ? (
          <QrScanModal
            expectedDigits={safetyNumber.replace(/\s/g, '')}
            onClose={() => setQrScannerOpen(false)}
          />
        ) : null}
      </Modal>

      {/* عارض صورة العرض-مرة (item 20): ملء الشاشة، 15 ثانية، الضغط
          المطوّل بيوقف المؤقت؛ الإغلاق أو انتهاء الوقت = استهلاك
          (RPC + مسح الملف + النسخة المفكوكة) والفقاعة بتبقى
          «تم فتحها» دائمًا — الصف مبيتمسحش. حماية لقطة الشاشة:
          FLAG_SECURE على أندرويد + كشف iOS عبر expo-screen-capture
          (شوف ViewOnceViewer). */}
      <Modal
        transparent
        visible={!!voViewer}
        animationType="fade"
        onRequestClose={() => {
          if (!voViewer) return;
          if (voViewer.isMine) {
            setVoViewer(null);
            setPagerSwipeLocked(false);
          } else {
            void consumeViewOnce(voViewer.m);
          }
        }}>
        {voViewer ? (
          <ViewOnceViewer
            url={voViewer.url}
            isMine={voViewer.isMine}
            onClose={(consumed) => {
              if (consumed) void consumeViewOnce(voViewer.m);
              else {
                setVoViewer(null);
                setPagerSwipeLocked(false);
              }
            }}
          />
        ) : null}
      </Modal>

    </View>
  );
}

/** عارض صورة العرض-مرة (item 20): ملء الشاشة على خلفية سوداء، مؤقت
 *  15 ثانية من الفتح، والضغط المطوّل على الصورة بيوقف المؤقت
 *  (الإفلات بيكمله). الإغلاق (X أو رجوع) أو انتهاء الوقت = استهلاك
 *  (onClose(true)) للطرف المستلم؛ المرسل بيشوف من غير مؤقت ولا
 *  استهلاك. من غير أزرار تنزيل/إعادة توجيه/حفظ — الصورة بتتعرض بس.
 *  حماية لقطة الشاشة: FLAG_SECURE على أندرويد + منع الالتقاط
 *  والتسجيل على iOS (expo-screen-capture) طول ما العارض مفتوح،
 *  وبيتفك لوحده لما يتقفل؛ والكشف احتياطي لو لقطة عدّت رغم المنع. */
function ViewOnceViewer({
  url,
  isMine,
  onClose,
}: {
  url: string;
  isMine: boolean;
  onClose: (consumed: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [remaining, setRemaining] = useState(VIEW_ONCE_SECONDS);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);
  /** حماية لقطة الشاشة (item 20): المنع شغّال طول ما العارض مركّب
   *  وبيتفك لما يتفكّك — مفيش استدعاء يدوي عند الفتح/القفل. الكشف
   *  احتياطي (iOS قديم مثلًا): لو لقطة عدّت رغم المنع بتظهر ملحوظة
   *  للمستلم هنا؛ إبلاغ المرسل لسه ملوش قناة (شوف STATUS-K). */
  ScreenCapture.usePreventScreenCapture('view-once');
  const [shotDetected, setShotDetected] = useState(false);
  const onShotDetected = useCallback(() => {
    if (!isMine) setShotDetected(true);
  }, [isMine]);
  ScreenCapture.useScreenshotListener(onShotDetected);
  const closedRef = useRef(false);
  const close = useCallback(
    (consumed: boolean) => {
      if (closedRef.current) return;
      closedRef.current = true;
      onClose(consumed);
    },
    [onClose],
  );
  useEffect(() => {
    if (isMine) return;
    const id = setInterval(() => {
      if (pausedRef.current) return;
      setRemaining((r) => Math.max(0, +(r - 0.1).toFixed(1)));
    }, 100);
    return () => clearInterval(id);
  }, [isMine]);
  useEffect(() => {
    if (!isMine && remaining <= 0) close(true);
  }, [remaining, isMine, close]);
  return (
    <View style={styles.voViewer}>
      <Pressable
        style={styles.voPress}
        onPressIn={() => {
          pausedRef.current = true;
          setPaused(true);
        }}
        onPressOut={() => {
          pausedRef.current = false;
          setPaused(false);
        }}>
        <Image source={{ uri: url }} style={styles.voImage} resizeMode="contain" />
      </Pressable>
      <View style={styles.voTopBar}>
        <View style={styles.voProgressTrack}>
          <View
            style={[
              styles.voProgressFill,
              { width: `${(remaining / VIEW_ONCE_SECONDS) * 100}%` },
            ]}
          />
        </View>
        {!isMine ? (
          <Text style={styles.voTimer}>
            {paused ? t('chat.viewOncePaused') : `${Math.ceil(remaining)}`}
          </Text>
        ) : null}
        <TouchableOpacity
          style={styles.voClose}
          hitSlop={10}
          onPress={() => close(!isMine)}>
          <Ionicons name="close" size={26} color="#ffffff" />
        </TouchableOpacity>
      </View>
      {!isMine && shotDetected ? (
        <Text style={styles.voShotNotice}>{t('chat.viewOnceScreenshotDetected')}</Text>
      ) : !isMine && !paused ? (
        <Text style={styles.voHint}>{t('chat.viewOnceHoldToPause')}</Text>
      ) : null}
    </View>
  );
}

/** بطاقة رمز QR لرقم الأمان (item 53): الرمز على خلفية بيضاء (لازم
 *  أبيض عشان يتقري) + الرقم نفسه تحته للقراءة اليدوية. */
function SafetyQrModal({
  safetyNumber,
  onClose,
}: {
  safetyNumber: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const digits = safetyNumber.replace(/\s/g, '');
  return (
    <View style={styles.e2eeQrBackdrop}>
      <View style={styles.e2eeQrCard}>
        <QRCode
          value={`${SAFETY_QR_PREFIX}${digits}`}
          size={200}
          color="#111111"
          backgroundColor="#ffffff"
        />
        <Text style={styles.e2eeQrNumber} selectable>
          {safetyNumber}
        </Text>
        <TouchableOpacity style={styles.e2eeQrClose} onPress={onClose}>
          <Text style={styles.e2eeQrCloseText}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** ماسح رمز QR للطرف الآخر (item 53): بيقرا الرمز بالكاميرا
 *  (expo-camera، باركود QR بس) وبيقارن أرقامه برقم الأمان المحسوب
 *  في الشاشة دي — مطابق/غير مطابق. أي QR مش رقم أمان (رابط مثلًا)
 *  بيطلع «غير مطابق». المسح بيقف بعد أول قراءة؛ «إعادة المسح»
 *  بترجّعه. */
function QrScanModal({
  expectedDigits,
  onClose,
}: {
  expectedDigits: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [permission, requestPermission] = useCameraPermissions();
  const [result, setResult] = useState<'match' | 'mismatch' | null>(null);
  const scannedRef = useRef(false);
  const handleScanned = useCallback(
    (res: BarcodeScanningResult) => {
      if (scannedRef.current) return;
      scannedRef.current = true;
      const digits = res.data.replace(SAFETY_QR_PREFIX, '').replace(/\D/g, '');
      setResult(digits.length > 0 && digits === expectedDigits ? 'match' : 'mismatch');
      Haptics.selectionAsync().catch(() => {});
    },
    [expectedDigits],
  );
  const rescan = useCallback(() => {
    scannedRef.current = false;
    setResult(null);
  }, []);
  if (!permission) return <View style={styles.qrScan} />;
  if (!permission.granted) {
    return (
      <View style={styles.qrScanDenied}>
        <Ionicons name="camera-outline" size={44} color={colors.muted} />
        <Text style={styles.qrScanDeniedText}>{t('chat.e2eeQrCameraDenied')}</Text>
        <TouchableOpacity style={styles.qrScanAllow} onPress={() => void requestPermission()}>
          <Text style={styles.qrScanAllowText}>{t('chat.e2eeQrGrantCamera')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.qrScanClose} onPress={onClose}>
          <Text style={styles.qrScanCloseText}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={styles.qrScan}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={result ? undefined : handleScanned}
      />
      <View style={styles.qrScanFrame} pointerEvents="none" />
      <TouchableOpacity style={styles.qrScanX} hitSlop={10} onPress={onClose}>
        <Ionicons name="close" size={26} color="#ffffff" />
      </TouchableOpacity>
      <Text style={styles.qrScanHint}>{t('chat.e2eeQrScanHint')}</Text>
      {result ? (
        <View style={styles.qrScanResult}>
          <Ionicons
            name={result === 'match' ? 'checkmark-circle' : 'close-circle'}
            size={30}
            color={result === 'match' ? '#22c55e' : '#ef4444'}
          />
          <Text style={styles.qrScanResultText}>
            {result === 'match' ? t('chat.e2eeQrMatch') : t('chat.e2eeQrMismatch')}
          </Text>
          <View style={styles.qrScanResultBtns}>
            <TouchableOpacity style={styles.qrScanRescan} onPress={rescan}>
              <Text style={styles.qrScanRescanText}>{t('chat.e2eeQrScanAgain')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.qrScanDone} onPress={onClose}>
              <Text style={styles.qrScanDoneText}>{t('chat.e2eeQrDone')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** نقطة حمرا بتنبض أثناء التسجيل (ستايل واتساب) */
/** إيموجي واحد في شريط السحب — بيكبر بنابض لما الصبع يعدّي عليه
 *  (النشط ×1.7 ويطلع لفوق شوية، واللي جنبه ×1.2) زي فيسبوك */
function SlideEmoji({ e, index, active }: { e: string; index: number; active: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const d = Math.abs(active.value - index);
    const isActive = active.value === index;
    const target = isActive ? 1.7 : d === 1 ? 1.2 : 1;
    return {
      transform: [
        { scale: withSpring(target, { damping: 14, stiffness: 260 }) },
        { translateY: withSpring(isActive ? -8 : 0, { damping: 14, stiffness: 260 }) },
      ],
    };
  });
  return (
    <Reanimated.View
      style={[{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ fontSize: 26 }}>{e}</Text>
    </Reanimated.View>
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

/** مؤقت التسجيل المعزول (item 12): useAudioRecorderState بيعيش هنا
 *  مش في شاشة الشات — الـ 500ms بتاعة المؤقت بتعيد رسم المكوّن ده
 *  بس، مش الـ FlatList كلها. onTick بيكتب المدة/العينات في refs
 *  الشاشة (من غير setState) عشان الإرسال يقراها وقت الإفلات. */
function RecTimerText({
  recorder,
  onTick,
}: {
  recorder: ReturnType<typeof useAudioRecorder>;
  onTick: (durationMillis: number, metering?: number) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const recState = useAudioRecorderState(recorder, 500);
  useEffect(() => {
    onTick(recState.durationMillis, recState.metering);
  }, [recState.durationMillis, recState.metering, onTick]);
  const s = Math.floor(recState.durationMillis / 1000);
  return (
    <Text style={styles.recTimer}>
      {`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}
    </Text>
  );
}

/** صف المؤقت الكامل لواجهة النقرة: نقطة نابضة + مؤقت + موجة حية —
 *  كله معزول عن شاشة الشات (نفس عزل RecTimerText). */
function RecTimerRow({
  recorder,
  paused,
  onTick,
}: {
  recorder: ReturnType<typeof useAudioRecorder>;
  paused: boolean;
  onTick: (durationMillis: number, metering?: number) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const recState = useAudioRecorderState(recorder, 500);
  useEffect(() => {
    onTick(recState.durationMillis, recState.metering);
  }, [recState.durationMillis, recState.metering, onTick]);
  const s = Math.floor(recState.durationMillis / 1000);
  return (
    <>
      {paused ? <View style={styles.recDotPaused} /> : <PulseDot />}
      <Text style={styles.recTimer}>
        {`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}
      </Text>
      <RecWaveform metering={recState.metering} paused={paused} />
    </>
  );
}

/** موجة صوتية حية لواجهة التسجيل بالنقرة — من الـ metering بتاع
 *  expo-audio (dBFS) لما يكون متاح، وإلا نبضة متحركة خفيفة (شكل بس).
 *  بتتجمد لما التسجيل يتوقف مؤقتًا. */
const REC_WAVE_BARS = 36;
function RecWaveform({ metering, paused }: { metering?: number; paused: boolean }) {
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
    <View style={styles.waveBars}>
      {levels.map((lv, i) => (
        <View
          key={i}
          style={{
            width: 3,
            height: Math.max(5, Math.round(lv * 30)),
            borderRadius: 2,
            backgroundColor: i === levels.length - 1 ? colors.primaryBright : colors.accent,
            opacity: 0.45 + lv * 0.55,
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
  glyph,
  style,
}: {
  progress: SharedValue<number>;
  glyph: string;
  style?: StyleProp<ViewStyle>;
}) {
  const anim = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Reanimated.View style={[style, anim]}>
      <Text style={{ fontSize: 28 }}>{glyph}</Text>
    </Reanimated.View>
  );
}

/** علامات قراءة الرسالة (item 55): 1 رمادية = تم الإرسال، 2 رمادية =
 *  تم التسليم (delivered_at)، 2 لافندر هادية = اتقرات (read_at) —
 *  أيقونات vector مش حروف، بنفس حجم نص الوقت. */
function MessageTicks({ m }: { m: ChatMessage }) {
  const { colors } = useTheme();
  if (!m.read_at && !m.delivered_at) {
    return <Ionicons name="checkmark" size={13} color={colors.faint} />;
  }
  if (!m.read_at) {
    return <Ionicons name="checkmark-done" size={13} color={colors.faint} />;
  }
  return <Ionicons name="checkmark-done" size={13} color={colors.primaryCalm} />;
}

const MessageBubble = React.memo(function MessageBubble({
  m,
  mine,
  myId,
  avatarUri,
  avatarName,
  story,
  replyName,
  replySnippet,
  onReactPress,
  onMediaPress,
  onLongPress,
  onQuotePress,
  onViewOncePress,
  showAvatar,
  showMeta,
  groupLast,
  highlighted,
  dataSaver,
  forceLoad,
  onLoadMedia,
  voiceQueue,
}: {
  m: ChatMessage;
  mine: boolean;
  /** هويتي الفعّالة — لفك الوسائط المشفرة بالمفتاح المشترك */
  myId: string;
  /** أفاتار الطرف التاني — بيظهر جنب الفقاعات المستلمة زي الصورة المرجعية */
  avatarUri?: string | null;
  avatarName?: string;
  /** الستوري الأصلية لرد الستوري — undefined لسه متجابتش، null اتمسحت */
  story?: Story | null;
  replyName?: string;
  replySnippet?: string;
  onReactPress: (m: Message, emoji: string) => void;
  onMediaPress: (url: string, kind: 'image' | 'video') => void;
  onLongPress: (m: Message) => void;
  /** الضغطة على اقتباس الرد — بتنطّ للرسالة الأصلية (زي واتساب) */
  onQuotePress?: (replyToId: string) => void;
  /** الضغطة على فقاعة عرض-مرة — بيفتح العارض (item 20) */
  onViewOncePress?: (m: ChatMessage) => void;
  /** الأفاتار بيظهر على آخر رسالة في المجموعة بس (item 32) */
  showAvatar?: boolean;
  /** الوقت والعلامات بيظهروا على آخر رسالة في المجموعة بس (item 32) */
  showMeta?: boolean;
  /** آخر رسالة في مجموعة متتالية — الذيل بيظهر عليها بس (item 32) */
  groupLast?: boolean;
  /** متظللة بعد النطّ ليها من اقتباس (وميض ذهبي مؤقت) */
  highlighted?: boolean;
  /** توفير البيانات: الصورة متنزلش تلقائيًا لحد ما المستخدم يدوس عليها */
  dataSaver: boolean;
  /** المستخدم داس "تحميل" على الصورة دي */
  forceLoad: boolean;
  onLoadMedia: (id: string) => void;
  /** ترتيب الرسايل الصوتية في الشات — للتشغيل التلقائي المتتابع */
  voiceQueue?: string[];
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  /** رابط صورة غلاف الفيديو — null للفيديوهات القديمة (من غير غلاف)
   *  وللفيديوهات المشفرة (مفيش غلاف عادي أصلًا) */
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  /** رابط الفويس المفكوك (ملف محلي) — للرسايل الصوتية المشفرة بس */
  const [voiceUri, setVoiceUri] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    // وضع توفير البيانات: متنزلش الصورة إلا لما المستخدم يدوس عليها
    if (dataSaver && m.type === 'image' && !forceLoad) {
      return () => {
        live = false;
      };
    }
    if ((m.type === 'image' || m.type === 'video') && m.media_path) {
      // المشفرة بتتفك لملف محلي، والعادية رابط موقّع زي قبل كده.
      decryptedMediaUri(m, myId).then((u) => {
        if (live) setMediaUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [m, m.type, m.media_path, m.id, m.enc_version, dataSaver, forceLoad, myId]);

  useEffect(() => {
    let live = true;
    if (m.type === 'video' && m.thumbnail_path && (m.enc_version ?? 0) !== 1) {
      mediaSignedUrl('chat-media', m.thumbnail_path).then((u) => {
        if (live) setThumbUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [m.type, m.thumbnail_path, m.enc_version]);

  // الفويس المشفر: فكّه لملف محلي قبل التشغيل (VoiceBubble بياخد
  // الرابط المفكوك؛ من غيره كان هيشغّل بايتات مشفرة).
  useEffect(() => {
    let live = true;
    if (m.type === 'voice' && (m.enc_version ?? 0) === 1) {
      decryptedMediaUri(m, myId).then((u) => {
        if (live) setVoiceUri(u);
      });
    }
    return () => {
      live = false;
    };
  }, [m, m.type, m.enc_version, m.id, myId]);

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

  /** "اقرأ المزيد" (item 42): حالة محلية لكل رسالة — توسيع رسالة
   *  مبيوسّعش غيرها. */
  const [expanded, setExpanded] = useState(false);
  /** ضغطة مزدوجة = ❤️ (item 41): ضغطتين خلال 300ms بيبدّلوا القلب؛
   *  الضغطة الواحدة مبتعملش حاجة (النص مالوش أكشن فردي) فمفيش تأخير
   *  على فتح الوسائط — الوسائط أصلًا برّه المسار ده. */
  const lastTapRef = useRef(0);
  const onBubbleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      lastTapRef.current = 0;
      onReactPress(m, '❤️');
    } else {
      lastTapRef.current = now;
    }
  };
  /** ستايل الماركداون جوّه الفقاعة (item 46): نفس لون وحجم نص الفقاعة */
  const mdStyle = useMemo(
    () => ({
      body: {
        color: mine ? colors.onPrimary : colors.text,
        fontSize: fonts.sizes.md,
        lineHeight: 22,
      },
      strong: {
        color: mine ? colors.onPrimary : colors.text,
        fontWeight: '700' as const,
      },
      em: { color: mine ? colors.onPrimary : colors.text },
      link: { color: mine ? colors.onPrimary : colors.primaryBright },
      code_inline: {
        color: mine ? colors.onPrimary : colors.primaryBright,
        backgroundColor: mine ? 'rgba(0,0,0,0.25)' : colors.glassStrong,
        borderRadius: 6,
        paddingHorizontal: 4,
      },
      fence: {
        color: mine ? colors.onPrimary : colors.text,
        backgroundColor: mine ? 'rgba(0,0,0,0.25)' : colors.glassStrong,
        borderRadius: radius.md,
        padding: spacing.sm,
      },
      code_block: {
        color: mine ? colors.onPrimary : colors.text,
        backgroundColor: mine ? 'rgba(0,0,0,0.25)' : colors.glassStrong,
        borderRadius: radius.md,
        padding: spacing.sm,
      },
      bullet_list: { color: mine ? colors.onPrimary : colors.text },
      ordered_list: { color: mine ? colors.onPrimary : colors.text },
      blockquote: {
        backgroundColor: mine ? 'rgba(0,0,0,0.25)' : colors.glass,
        ...(I18nManager.isRTL
          ? { borderRightColor: colors.primary, borderRightWidth: 3 }
          : { borderLeftColor: colors.primary, borderLeftWidth: 3 }),
      },
      heading1: {
        color: mine ? colors.onPrimary : colors.text,
        fontSize: fonts.sizes.lg,
        fontWeight: '700' as const,
      },
      heading2: {
        color: mine ? colors.onPrimary : colors.text,
        fontSize: fonts.sizes.md,
        fontWeight: '700' as const,
      },
      heading3: {
        color: mine ? colors.onPrimary : colors.text,
        fontSize: fonts.sizes.md,
        fontWeight: '700' as const,
      },
    }),
    [colors, mine],
  );

  /** إيموجي بس من غير كلام ولا رد — من غير فقاعة (زي واتساب) */
  const emojiOnly =
    m.type === 'text' && !m.is_deleted && !m.reply_to_id && isEmojiOnly(m.body ?? '');
  const emojiCount = emojiOnly
    ? Array.from((m.body ?? '').trim().replace(/[\uFE0F\u200D]/g, '')).length
    : 0;

  /** صورة عرض-مرة (item 20): فقاعة عادية خالص («1» + «صورة» + وقت) —
   *  من غير أي معاينة للصورة، ومن غير ما تتحمّل. */
  const isViewOnce = m.view_once === true && m.type === 'image' && !m.is_deleted;

  /** وسائط (صورة/فيديو) مش محذوفة — بتترسم من غير فقاعة خالص (زي واتساب):
   *  الوسيط نفسه هو الفقاعة، والوقت فوقه. المحذوفة بتفضل نص في فقاعة. */
  const isMedia = (m.type === 'image' || m.type === 'video') && !m.is_deleted && !isViewOnce;

  /** شريط اقتباس الرد — نفسه فوق الوسائط وفوق النص (من غير فقاعة للوسائط) */
  const quoteStrip =
    !m.is_deleted && m.reply_to_id ? (
      <TouchableOpacity
        style={styles.quote}
        activeOpacity={0.7}
        onPress={() => m.reply_to_id && onQuotePress?.(m.reply_to_id)}
        onLongPress={() => onLongPress(m)}>
        <Text style={styles.quoteName} numberOfLines={1}>
          {replyName ?? ''}
        </Text>
        <Text style={styles.quoteText} numberOfLines={1}>
          {replySnippet ?? ''}
        </Text>
      </TouchableOpacity>
    ) : null;
  /** معاينة مصغّرة للستوري الأصلية فوق رد الستوري — الضغطة بتفتح
   *  الستوري؛ المنتهية (24 ساعة) أو الممسوحة بتعرض "القصة دي انتهت".
   *  story === undefined يعني لسه متجابتش (متظهرش حاجة لحد ما توصل). */
  const storyExpired = story?.expired ?? false;
  const onStoryPress = () => {
    if (!story || storyExpired) {
      appAlert('القصة دي انتهت', 'الستوري دي خلصت مدتها أو اتمسحت');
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
          style={styles.storyStrip}
          activeOpacity={0.7}
          onPress={onStoryPress}
          onLongPress={() => onLongPress(m)}>
          <Ionicons name="time-outline" size={16} color={colors.muted} />
          <Text style={styles.storyStripExpired}>القصة دي انتهت</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={styles.storyStrip}
          activeOpacity={0.7}
          onPress={onStoryPress}
          onLongPress={() => onLongPress(m)}>
          {story.type === 'image' ? (
            storyThumbUrl ? (
              <Image source={{ uri: storyThumbUrl }} style={styles.storyThumb} resizeMode="cover" />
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
            <Text style={styles.storyStripLabel}>📩 رد على قصة</Text>
            {story.type === 'text' && story.body ? (
              <Text style={styles.storyStripText} numberOfLines={1}>
                {story.body}
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>
      )
    ) : null;
  /** نص الوقت + التعديل + علامات القراءة — فوق الوسائط كحبّة، وفي الفقاعة للنص
   *  (item 55: العلامات أيقونات vector — 1 رمادية = أُرسلت، 2 رمادية =
   *  وصلت، 2 لافندر = اتقرات). */
  const metaText = (
    <>
      {time}
      {m.edited_at ? ` • ${t('chat.edited')}` : ''}
      {mine && !m.is_deleted ? (
        <>
          {' '}
          <MessageTicks m={m} />
        </>
      ) : null}
    </>
  );

  /** الفقاعة مسطّحة (items 4/5/32): من غير glowSoft خالص (التوهج/
   *  الظل اتشال — هو اللي كان عامل الخط تحت الفقاعات)، ومن غير ذيل
   *  إلا على آخر رسالة في المجموعة. */
  const bubbleStyle: StyleProp<ViewStyle> = [
    styles.bubble,
    mine ? styles.bubbleMine : styles.bubbleOther,
    !groupLast ? styles.bubbleNoTail : null,
    highlighted ? styles.bubbleHighlight : null,
  ];
  /** لافتة «مُعاد توجيهها» فوق محتوى الرسالة (item 47) —
   *  البند 14: 5 مرات أو أكتر = «أُعيد توجيهها عدة مرات» */
  const forwardedLabel =
    m.forward_count != null && m.forward_count >= 5 ? (
      <Text style={[styles.forwardedLabel, mine && { color: colors.onPrimary, opacity: 0.75 }]}>
        {t('chat.forwardedManyTimes')}
      </Text>
    ) : m.is_forwarded ? (
      <Text style={[styles.forwardedLabel, mine && { color: colors.onPrimary, opacity: 0.75 }]}>
        {t('chat.forwarded')}
      </Text>
    ) : null;
  const bubbleInner = (
    <>
        {forwardedLabel}
        {quoteStrip}
        {storyStrip}
        {m.is_deleted ? (
          <Text style={styles.deleted}>🚫 {t('chats.deleted')}</Text>
        ) : m.type === 'text' ? (
          <>
            {m.decryptFailed ? (
              <Text style={[styles.msgText, { color: colors.muted }]}>
                {t('chat.decryptFailed')}
              </Text>
            ) : (
              <>
                {(() => {
                  // "اقرأ المزيد" (item 42) بيقيس النص الخام قبل الرسم —
                  // والماركداون (item 46) بيترسم بس لما العلامات تبقى
                  // موجودة فعلًا (الأداء: النص العادي أخف بكتير).
                  const rawBody = m.body ?? '';
                  const isLong = rawBody.length > READ_MORE_CHARS;
                  const shown =
                    isLong && !expanded
                      ? rawBody.slice(0, READ_MORE_CHARS)
                      : rawBody;
                  const hasMd = HAS_MARKDOWN_RE.test(shown);
                  return (
                    <>
                      {hasMd ? (
                        <Markdown
                          style={mdStyle}
                          onLinkPress={(url) => {
                            Linking.openURL(url).catch(() => {});
                            return false;
                          }}>
                          {shown}
                        </Markdown>
                      ) : (
                        <Text style={[styles.msgText, mine && { color: colors.onPrimary }]}>
                          {shown}
                        </Text>
                      )}
                      {isLong ? (
                        <Text
                          style={styles.readMore}
                          onPress={() => setExpanded((v) => !v)}>
                          {expanded ? t('chat.readLess') : `... ${t('chat.readMore')}`}
                        </Text>
                      ) : null}
                    </>
                  );
                })()}
                {(() => {
                  const url = extractUrl(m.body);
                  return url ? <LinkPreview url={url} mine={mine} /> : null;
                })()}
              </>
            )}
          </>
        ) : m.type === 'voice' ? (
          <VoiceBubble
            messageId={m.id}
            mediaPath={m.media_path}
            durationSec={m.voice_duration}
            waveform={m.waveform}
            mine={mine}
            queue={voiceQueue}
            decryptedUri={voiceUri}
            encrypted={(m.enc_version ?? 0) === 1}
          />
        ) : null}
        {showMeta ? (
          <Text style={[styles.time, mine && { color: colors.onPrimary, opacity: 0.7 }]}>
            {metaText}
          </Text>
        ) : null}
    </>
  );
  if (emojiOnly) {
    return (
      <TouchableOpacity
        onLongPress={() => onLongPress(m)}
        onPress={onBubbleTap}
        activeOpacity={0.85}>
        <View style={[styles.emojiOnlyWrap, mine ? styles.emojiOnlyMine : styles.emojiOnlyOther]}>
          <Text
            style={{
              fontSize: emojiCount === 1 ? 56 : 44,
              lineHeight: emojiCount === 1 ? 64 : 52,
            }}>
            {m.body}
          </Text>
          {showMeta ? (
            <View style={styles.emojiOnlyMeta}>
              <Text style={styles.emojiOnlyTime}>
                {time}
                {m.edited_at ? ` • ${t('chat.edited')}` : ''}
              </Text>
              {mine && !m.is_deleted ? <MessageTicks m={m} /> : null}
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }
  /** صورة عرض-مرة (item 20): فقاعة عادية خالص — «1» في دايرة منقّطة +
   *  «صورة» + الوقت، من غير أي معاينة أو صورة مصغّرة. الضغطة بتفتح
   *  العارض (المستلم: 15 ثانية وبعدين بتتمسح؛ المرسل: عرض بس). بعد
   *  الفتح الصف بيفضل موجود وعليه viewed_at فالفقاعة بتبقى
   *  «تم فتحها» دائمًا ومبتتفتحش تاني. */
  if (isViewOnce) {
    const opened = !!m.viewed_at;
    const expired = !!m.viewOnceExpired;
    return (
      <TouchableOpacity
        onLongPress={() => onLongPress(m)}
        onPress={() => {
          if (!opened && !expired) onViewOncePress?.(m);
        }}
        activeOpacity={0.85}>
        <View style={!mine ? styles.receivedRow : undefined}>
          {!mine && showAvatar ? <Avatar uri={avatarUri} name={avatarName} size={28} /> : null}
          <View style={bubbleStyle}>
            {forwardedLabel}
            <View style={styles.viewOnceRow}>
              <View style={styles.viewOnceOne}>
                <Text style={styles.viewOnceOneText}>1</Text>
              </View>
              <Text style={[styles.msgText, mine && { color: colors.onPrimary }]}>
                {opened
                  ? t('chat.viewOnceOpened')
                  : expired
                    ? t('chat.viewOnceExpired')
                    : t('chats.photo')}
              </Text>
            </View>
            {showMeta ? (
              <Text style={[styles.time, mine && { color: colors.onPrimary, opacity: 0.7 }]}>
                {metaText}
              </Text>
            ) : null}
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
      <TouchableOpacity onLongPress={() => onLongPress(m)} activeOpacity={0.85}>
        <View style={!mine ? styles.receivedRow : undefined}>
          {!mine && showAvatar ? <Avatar uri={avatarUri} name={avatarName} size={28} /> : null}
          <View style={highlighted ? styles.mediaHighlight : undefined}>
            {forwardedLabel}
            {quoteStrip}
            {m.type === 'image' ? (
              dataSaver && !forceLoad ? (
                <TouchableOpacity onPress={() => onLoadMedia(m.id)} style={styles.tapToLoad}>
                  <Ionicons name="image-outline" size={30} color={colors.muted} />
                  <Text style={styles.tapToLoadText}>↓ {t('chat.tapToLoad')}</Text>
                  {showMeta ? <Text style={styles.mediaTime}>{metaText}</Text> : null}
                </TouchableOpacity>
              ) : mediaUrl ? (
                <TouchableOpacity onPress={() => onMediaPress(mediaUrl, 'image')}>
                  <Image source={{ uri: mediaUrl }} style={styles.mediaImg} resizeMode="cover" />
                  {showMeta ? <Text style={styles.mediaTime}>{metaText}</Text> : null}
                </TouchableOpacity>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="image-outline" size={18} color={colors.muted} />
                  <Text style={styles.msgText}>…</Text>
                </View>
              )
            ) : (
              <TouchableOpacity onPress={() => mediaUrl && onMediaPress(mediaUrl, 'video')}>
                <View style={[styles.mediaImg, styles.videoTile]}>
                  {thumbUrl ? (
                    <Image
                      source={{ uri: thumbUrl }}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                    />
                  ) : null}
                  <View style={styles.videoPlayBadge}>
                    <Ionicons name="play" size={26} color={colors.white} />
                  </View>
                  <Text style={styles.videoOverlay}>{t('chats.video')}</Text>
                  {showMeta ? <Text style={styles.mediaTime}>{metaText}</Text> : null}
                </View>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity
      onLongPress={() => onLongPress(m)}
      onPress={onBubbleTap}
      activeOpacity={0.85}>
      <View style={!mine ? styles.receivedRow : undefined}>
        {!mine && showAvatar ? <Avatar uri={avatarUri} name={avatarName} size={28} /> : null}
        <View style={bubbleStyle}>{bubbleInner}</View>
      </View>
    </TouchableOpacity>
  );
});

/** فقاعة رسالة معلّقة (أوفلاين): شفافة شوية، بعلامة ساعة، بتتبعت لما النت يرجع */
const PendingBubble = React.memo(function PendingBubble({ item }: { item: OutboxItem }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const isMedia = item.type === 'image' || item.type === 'video';
  const label =
    item.type === 'text'
      ? item.body ?? ''
      : item.type === 'voice'
        ? t('chat.voiceNote')
        : t('chat.sending');
  // إيموجي بس معلّق: من غير فقاعة زي واتساب
  if (item.type === 'text' && isEmojiOnly(item.body ?? '')) {
    return (
      <View
        style={{
          alignSelf: I18nManager.isRTL ? 'flex-start' : 'flex-end',
          maxWidth: '75%',
          marginBottom: 10,
          opacity: 0.65,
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
          <Ionicons name="time-outline" size={11} color={colors.muted} />
          <Text style={[styles.time, { marginTop: 0 }]}>{t('chat.sending')}</Text>
        </View>
      </View>
    );
  }
  // المعلّقة رسايلي — يمين بعد القلب (item 32)، وفقاعة مسطّحة
  // (primaryCalm) زي باقي رسايلي.
  const alignMine = I18nManager.isRTL ? 'flex-start' : 'flex-end';
  return (
    <View
      style={{
        alignSelf: alignMine,
        maxWidth: '75%',
        marginBottom: 10,
        opacity: 0.65,
      }}>
      <View style={[styles.bubble, styles.bubbleMine]}>
        {isMedia ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="image-outline" size={16} color={colors.onPrimary} />
            <Text style={[styles.msgText, { color: colors.onPrimary }]}>{label}</Text>
          </View>
        ) : (
          <Text style={[styles.msgText, { color: colors.onPrimary }]}>{label}</Text>
        )}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 3,
            marginTop: 3,
          }}>
          <Ionicons name="time-outline" size={11} color={colors.onPrimary} />
          <Text style={[styles.time, { color: colors.onPrimary, opacity: 0.7, marginTop: 0 }]}>
            {t('chat.sending')}
          </Text>
        </View>
      </View>
    </View>
  );
});

const makeStyles = (colors: ThemeColors) => {
  // اتجاه الواجهة وقت إنشاء الستايلات — بيتعاد حسابه مع كل ريندر
  // (وبتتغير اللغة بيعيد تحميل الشجرة كلها فالقيمة بتتحدث)
  const rtl = I18nManager.isRTL;
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  /** الترويسة (البند 16): شريط بعرض الشاشة بتدرّج رمادي محايد —
   *  من غير حبّة ولا حد، وتحت الهيدر خط رفيع بسيط يفصله عن الشات.
   *  التدرّج نفسه بيتحط كـ LinearGradient في الـ JSX (داكن/فاتح) */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 60,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  backBtn: { paddingHorizontal: 6, paddingVertical: 2 },
  /** بحث داخل الشات: صف تحت الترويسة فيه حقل + عدّاد + أسهم تنقّل
   *  (ع6: من غير أي حد — الخلفية بس بتميّزه) */
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: fonts.sizes.md },
  searchCount: { color: colors.muted, fontSize: fonts.sizes.sm },
  searchScope: { color: colors.faint, fontSize: fonts.sizes.xs, flex: 1 },
  /** شريط الرسايل المثبتة: تحت الترويسة — هيدر قابل للطي (البند 59)
   *  + شرايح قابلة للسكرول، الضغطة بتنطّ للرسالة الأصلية */
  pinnedBar: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  pinnedBarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  /** لافتة حالة التشفير فوق الرسايل — سطر صغير هادي في النص */
  e2eeBanner: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  /** ورقة معلومات التشفير — بتتفتح من لافتة التشفير */
  e2eeSheet: {
    paddingTop: spacing.sm,
  },
  e2eeSheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.stroke,
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  e2eeSheetClose: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    padding: spacing.xs,
  },
  e2eeVault: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  e2eeSheetTitle: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  e2eeSheetBody: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 22,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  e2eeSheetRows: {
    marginTop: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.stroke,
    paddingHorizontal: spacing.md,
  },
  e2eeSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  e2eeSheetRowDivider: {
    borderBottomWidth: 1,
    borderColor: colors.stroke,
  },
  e2eeRowIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  e2eeSheetRowText: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
  },
  /** (البند 22) صندوق تشخيص التشفير في ورقة التشفير — السبب الدقيق
   *  لما الوضع مكسور، مع زر نسخ للدعم */
  e2eeDiagBox: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
    gap: spacing.xs,
  },
  e2eeDiagTitle: {
    color: colors.danger,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  e2eeDiagText: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    lineHeight: 20,
  },
  e2eeSheetButton: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  e2eeSheetButtonText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  pinnedBarTitle: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  pinnedChip: {
    borderWidth: 1,
    borderColor: colors.stroke,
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
  headerName: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  statusTyping: { color: colors.accent, fontSize: fonts.sizes.xs, marginTop: 1 },
  /** «متصل الآن» في هيدر الشات — من الثيم مش لون ثابت: أخضر غامق
   *  في النهار (واضح على الزجاج الفاتح ومريح للعين) وأخضر ساطع
   *  في الوضع الليلي؛ اللون الفاتح الثابت #4ade80 كان بيبهت في النهار */
  statusOnline: { color: colors.success, fontSize: fonts.sizes.xs, marginTop: 1 },
  statusSeen: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 1 },
  /** شارة التفاعل (البند 17): لازقة في الفقاعة نفسها — متداخلة
   *  في الزاوية السفلية الداخلية (position absolute تحت، والزاوية
   *  بتتحدد في الـ JSX حسب mine/RTL) — مسطّحة، من غير حدود.
   *  بتترسم في صف القائمة (renderItem) مش جوّه الفقاعة. */
  reactionBadgeOnBubble: {
    position: 'absolute',
    bottom: -9,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
    zIndex: 2,
  },
  reactionBadgeBelowText: { fontSize: 13, color: colors.text },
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
    backgroundColor: colors.surface,
    borderRadius: 22,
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
  /** مقبض السحب فوق الورق المسطّح (item 41) */
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.stroke,
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  emojiRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
    marginBottom: spacing.xs,
  },
  /** زر إيموجي مسطّح (item 41): من غير دايرة ولا خلفية — الإيموجي
   *  النشط بيبان بنقطة لافندر هادية تحته بس. */
  emojiBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'transparent',
    marginTop: 2,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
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
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.glass,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
    borderStartWidth: 3,
    borderStartColor: colors.accent,
  },
  replyBarName: {
    color: colors.accent,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  /** زرار إلغاء الرد/التعديل في النهار — دايرة بنفسجي ثابتة × بيضاء (الزجاجي مش باين على الفاتح) */
  replyCloseSolid: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyBarText: { color: colors.text, fontSize: fonts.sizes.sm, marginTop: 1 },
  quote: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderStartWidth: 3,
    borderStartColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    marginBottom: 5,
  },
  quoteName: {
    color: colors.accent,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  quoteText: { color: colors.white, fontSize: fonts.sizes.xs, marginTop: 1 },
  /** معاينة رد الستوري المصغّرة فوق نص الرسالة */
  storyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderStartWidth: 3,
    borderStartColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    marginBottom: 5,
  },
  storyThumb: { width: 40, height: 40, borderRadius: radius.sm },
  storyThumbPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceLight,
  },
  storyStripLabel: {
    color: colors.accent,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
  },
  storyStripText: { color: colors.white, fontSize: fonts.sizes.xs, marginTop: 1 },
  storyStripExpired: { color: colors.muted, fontSize: fonts.sizes.xs },
  bubble: {
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  /** المرسلة (item 32): لافندر هادئ مصمت (primaryCalm) — من غير تدرج
   *  ولا حدود ولا توهج؛ الذيل في الزاوية السفلية على جهة الرسالة
   *  (يمين في RTL). */
  bubbleMine: {
    backgroundColor: colors.primaryCalm,
    ...(rtl
      ? { borderBottomStartRadius: 6 }
      : { borderBottomEndRadius: 6 }),
  },
  /** صف الرسالة المستلمة: أفاتار صغير جنب الفقاعة — في RTL الصف
   *  بيتعكس (row-reverse) عشان الأفاتار يفضل على الشمال. */
  receivedRow: {
    flexDirection: rtl ? 'row-reverse' : 'row',
    alignItems: 'flex-end',
    gap: 6,
  },
  /** المستلمة (item 32): رمادي غامق مصمت (surface) — من غير زجاج
   *  ولا حدود؛ الذيل في الزاوية السفلية على جهة الرسالة (شمال في RTL). */
  bubbleOther: {
    backgroundColor: colors.surface,
    ...(rtl
      ? { borderBottomEndRadius: 6 }
      : { borderBottomStartRadius: 6 }),
    // الرسالة الطويلة كانت بتفضل سطر واحد أعرض من الشاشة وبتتقصّ
    // (الأفاتار جنبها في صف، والفقاعة مبتتقلصش) — flexShrink بيخليها
    // تاخد العرض المتاح والنص يلف على كذا سطر
    flexShrink: 1,
  },
  /** فقاعة من غير ذيل (رسالة في نص مجموعة — item 32): كل الزوايا مدوّرة */
  bubbleNoTail: {
    borderBottomStartRadius: radius.lg,
    borderBottomEndRadius: radius.lg,
  },
  /** وميض النطّ للرسالة الأصلية: حد ذهبي سميك مؤقت (باين على الفقاعتين) */
  bubbleHighlight: {
    borderWidth: 2,
    borderColor: colors.gold,
  },
  msgText: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 22 },
  /** رسالة إيموجي بس: من غير فقاعة (زي واتساب) — إيموجي كبير والوقت صغير تحته */
  emojiOnlyWrap: { marginBottom: 2 },
  emojiOnlyMine: { alignItems: rtl ? 'flex-start' : 'flex-end' },
  emojiOnlyOther: { alignItems: rtl ? 'flex-end' : 'flex-start' },
  emojiOnlyMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  emojiOnlyTime: { color: colors.muted, fontSize: 10 },
  deleted: { color: colors.faint, fontStyle: 'italic', fontSize: fonts.sizes.sm },
  time: { color: colors.muted, fontSize: 10, marginTop: 3, textAlign: rtl ? 'left' : 'right' },
  mediaImg: { width: 210, height: 210, borderRadius: radius.md },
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
    color: colors.white,
    position: 'absolute',
    bottom: 8,
    end: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontSize: fonts.sizes.xs,
  },
  /** وميض النطّ للرسالة الأصلية على الوسائط: حد ذهبي سميك مؤقت حوالين الوسيط نفسه */
  mediaHighlight: {
    borderWidth: 2,
    borderColor: colors.gold,
    borderRadius: radius.md,
  },
  videoTile: {
    backgroundColor: '#1c0733',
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
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    // شفاف عشان خلفية الشات تبان ورا البوكس (زي الصورة المرجعية)
    backgroundColor: 'transparent',
  },
  input: {
    flex: 1,
    color: colors.text,
    paddingVertical: 9,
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
    // فوق طبقة الـ BlurView: من غير zIndex نص الكتابة بيترسم تحت البلور
    // فبيتغطى وبيبان مش موجود — البلور لازم يبقى تحت الكتابة مش فوقها
    zIndex: 1,
  },
  /** حقل الكتابة الدائري (ع6): زجاجي من غير أي حد — زي المرجع */
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.glass,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
  },
  /** شريط الإرفاق الزجاجي (صورة/كاميرا/هدية) — زي الصورة المرجعية
   *  (ع6: من غير أي حد) */
  attachBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.glass,
    overflow: 'hidden',
  },
  /** فاصل التاريخ في نص الشات (ع6: من غير أي حد) */
  datePill: {
    alignSelf: 'center',
    backgroundColor: colors.glass,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginVertical: 8,
  },
  datePillText: { color: colors.muted, fontSize: fonts.sizes.xs },
  /** شريط التحرير فوق حقل الكتابة */
  editBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.glass,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
  },
  editBarText: { color: colors.accent, fontSize: fonts.sizes.sm },
  /** صف الإيموجي السريع فوق لوحة الكتابة */
  emojiRowBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: spacing.sm,
    // من غير أي خلفية أو حدود — الإيموجي بتطفو لوحدها على خلفية الشاشة
    // (طلب Alex 2026-11-27: "ميكون في باك جرواند لي الاموجي الي بختار منهم")
    backgroundColor: 'transparent',
  },
  /** مكان الصورة في وضع توفير البيانات — دوس لتحميلها */
  tapToLoad: {
    width: 210,
    height: 160,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.stroke,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tapToLoadText: { color: colors.muted, fontSize: fonts.sizes.sm },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** زرار المايك: دايرة كبيرة منفصلة عن شريط الكتابة زي واتساب */
  micBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** المايك وهو بيسجّل: زجاجي بنفسجي (بيكبر ×1.4 من الـ transform) */
  micBtnHeld: {
    backgroundColor: colors.glass,
    borderWidth: 2,
    borderColor: colors.primaryBright,
  },
  /** مؤشر التسجيل جوه حقل الكتابة (نقطة بتنبض + مؤقت + تلميح السحب) */
  recIndicator: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 9,
  },
  recTimer: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontVariant: ['tabular-nums'],
  },
  recHint: { color: colors.text, fontSize: fonts.sizes.sm, flex: 1 },
  /** تلميح التسجيل القصير أوي — فوق شريط الكتابة، بيختفي لوحده */
  tooShortHint: {
    color: colors.danger,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    marginBottom: 6,
  },
  /** أيقونة السلة اللي بتظهر على جهة الإلغاء كل ما السحب يقرّب منه
   *  (start = شمال في الإنجليزي، يمين في العربي — مع اتجاه الواجهة) */
  recCancelIcon: {
    position: 'absolute',
    start: spacing.md,
    top: '50%',
    marginTop: -13,
    zIndex: 1,
  },
  /** أيقونة القفل فوق زرار المايك نفسه (باهتة طول الضغطة وبتتملي
   *  تدريجيًا كل ما السحب لفوق يقرّب من القفل) — مربوطة بالمايك
   *  بـ bottom: 100% فمستحيل تظهر في الناحية التانية من الشاشة */
  recLockIcon: {
    position: 'absolute',
    bottom: '100%',
    alignSelf: 'center',
    marginBottom: 6,
    zIndex: 1,
    alignItems: 'center',
  },
  /** واجهة التسجيل بالنقرة (موحدة: نقرة واحدة أو قفل بالسحب لفوق) */
  tapRecorder: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  tapWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  waveBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 32,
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
    justifyContent: 'space-between',
  },
  tapPausePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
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
  blockedBar: {
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
  },
  /** زر إلغاء الحظر في شريط الحظر (البند 65) */
  unblockBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  unblockBtnText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** لافتة «مُعاد توجيهها» فوق محتوى الرسالة (item 47) */
  forwardedLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
    fontStyle: 'italic',
    marginBottom: 2,
  },
  /** رابط «قراءة المزيد» / «عرض أقل» (item 42) — لافندر هادئ */
  readMore: {
    color: colors.primaryCalm,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    marginTop: 2,
  },
  /** زر «مرة واحدة» في شريط الإرفاق (البند 61): حبّة موسومة
   *  «1 • مرة واحدة» بدل دايرة منقّطة فيها «1» لوحدها */
  viewOnceToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1.5,
    borderStyle: 'dotted',
    borderColor: colors.primaryCalm,
    justifyContent: 'center',
  },
  viewOnceToggleText: {
    color: colors.primaryCalm,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  viewOnceToggleLabel: {
    color: colors.primaryCalm,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  /** صف الإرسال السريع فوق منتقي الإيموجي (البند 50) */
  quickEmojiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  quickEmojiText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    flex: 1,
  },
  /** تلميح منتقي الإيموجي — بيظهر أول مرة بس (البند 50) */
  emojiHint: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  /** تلميح التسجيل التدريبي — مرة واحدة في أول تسجيل (البند 63) */
  recCoachHint: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  /** تأكيد إعادة التوجيه (البند 52): المستلم + معاينة الرسالة */
  forwardConfirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  forwardConfirmName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  forwardConfirmPreview: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    marginTop: 2,
  },
  /** صف في ورقة «مَن تفاعل» (البند 60) */
  reactorsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  reactorsName: { color: colors.text, fontSize: fonts.sizes.md, flex: 1 },
  viewOnceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  viewOnceOne: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1.5,
    borderStyle: 'dotted',
    borderColor: colors.onPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewOnceOneText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** منتقي هدف إعادة التوجيه (item 47) */
  forwardTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.sm,
  },
  forwardSearch: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  forwardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  forwardRowText: { flex: 1, color: colors.text, fontSize: fonts.sizes.md },
  forwardHere: { color: colors.muted, fontSize: fonts.sizes.xs },
  forwardEmpty: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  /** المرحلة 2 في ورقة التشفير (item 53) */
  e2eeStage2: {
    marginTop: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  e2eeStage2Label: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    marginBottom: 4,
  },
  e2eeSafetyNumber: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    letterSpacing: 1,
    lineHeight: 26,
  },
  e2eeStage2Row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
  },
  /** عارض صورة العرض-مرة (item 20): ملء الشاشة على أسود */
  voViewer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  voPress: { flex: 1 },
  voImage: { width: '100%', height: '100%' },
  voTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: 48,
  },
  voProgressTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  voProgressFill: { height: 3, backgroundColor: '#ffffff' },
  voTimer: {
    color: '#ffffff',
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    fontVariant: ['tabular-nums'],
  },
  voClose: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voHint: {
    position: 'absolute',
    bottom: 48,
    alignSelf: 'center',
    color: 'rgba(255,255,255,0.75)',
    fontSize: fonts.sizes.sm,
  },
  /** تنبيه لقطة شاشة عدّت رغم المنع (item 20) — نفس مكان التلميح */
  voShotNotice: {
    position: 'absolute',
    bottom: 48,
    alignSelf: 'center',
    color: '#ffb020',
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  /** بطاقة رمز QR لرقم الأمان (item 53) */
  e2eeQrBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  e2eeQrCard: {
    backgroundColor: '#ffffff',
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.xl,
  },
  e2eeQrNumber: {
    color: '#111111',
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    letterSpacing: 1,
    textAlign: 'center',
    lineHeight: 26,
  },
  e2eeQrClose: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  e2eeQrCloseText: {
    color: colors.primary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** ماسح رمز QR للطرف الآخر (item 53) */
  qrScan: {
    flex: 1,
    backgroundColor: '#000000',
  },
  qrScanFrame: {
    position: 'absolute',
    top: '30%',
    alignSelf: 'center',
    width: 240,
    height: 240,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    borderRadius: radius.lg,
  },
  qrScanX: {
    position: 'absolute',
    top: 48,
    right: spacing.md,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrScanHint: {
    position: 'absolute',
    bottom: 120,
    alignSelf: 'center',
    color: 'rgba(255,255,255,0.85)',
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
  },
  qrScanResult: {
    position: 'absolute',
    bottom: 48,
    left: spacing.lg,
    right: spacing.lg,
    backgroundColor: 'rgba(0,0,0,0.8)',
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  qrScanResultText: {
    color: '#ffffff',
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  qrScanResultBtns: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  qrScanRescan: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
  },
  qrScanRescanText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  qrScanDone: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
  },
  qrScanDoneText: {
    color: '#ffffff',
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  qrScanDenied: {
    flex: 1,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  qrScanDeniedText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 22,
  },
  qrScanAllow: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.lg,
  },
  qrScanAllowText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  qrScanClose: {
    paddingVertical: spacing.xs,
  },
  qrScanCloseText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
  },
  });
};
