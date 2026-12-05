import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  FlatList,
  I18nManager,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import Swipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  makeMutable,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { Avatar } from '../../components/Avatar';
import { Logo, NeonButton, Screen } from '../../components/ui';
import ChatScreen from '../chat/[id]';
import { SkeletonList } from '../../components/Skeleton';
import { TabSwipe } from '../../components/TabSwipe';
import { setTabSwipeLocked } from '../../lib/tabSwipeLock';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { PublicProfile } from '../../lib/types';
import {
  fetchConversations,
  fetchLastMessage,
  fetchMessageRequests,
  fetchUnreadCount,
  hideConversation,
  resolveIdentityThread,
  toggleConversationFlag,
} from '../../services/chat';
import type { MessageRequestRow } from '../../services/chat';
import { avatarSignedUrl } from '../../services/profile';
import { blockUser, fetchPublicProfile } from '../../services/social';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { REFRESH_TIMEOUT_MS, ROW_FETCH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, gradients, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
interface ChatRow {
  /** id شات الهوية الحالية — null لو لسه متعملش (صف جديد: الضغطة بتنشئه) */
  conversationId: string | null;
  /** الطرف التاني — مفتاح تجميع الصف (صف واحد لكل زوج) */
  otherId: string;
  /** نطاق المحادثة — دايمًا نطاق هوية الفاتح الحالية */
  scope: 'public' | 'anonymous';
  other: PublicProfile | null;
  avatar: string | null;
  preview: string;
  time: string;
  /** آخر نشاط للترتيب (ISO) — لصف جديد: آخر نشاط للزوج في أي نطاق */
  sortTime: string;
  unread: number;
  mine: boolean;
  pinned: boolean;
  muted: boolean;
}

/** مفتاح الصف — الشات نفسه أو معرّف مؤقت لصف لسه متعملش. */
function chatRowKey(r: ChatRow): string {
  return r.conversationId ?? `pending:${r.otherId}`;
}

/** عرض زر إجراء السحب الواحد — لازم يطابق styles.actionBtn */
const ACTION_WIDTH = 84;
/**
 * السحب الكامل = السحب وصل لحوالي عرض الزر كله (85%). أقل من كده سحب
 * قصير: الصف يفضل مفتوح والزرار باين، والتنفيذ بيكون بالدوسة عليه.
 */
const FULL_SWIPE_THRESHOLD = ACTION_WIDTH * 0.85;

type SwipeRowHandle = {
  peakDrag: SharedValue<number>;
  methods: SwipeableMethods;
};

/**
 * زر سحب واحد — ظهوره مربوط بتقدّم السحب (progress): مخفي تمامًا عند
 * الراحة (progress = 0) فلا يبان من خلال الصف ولا على الجنبين، ويظهر
 * بالتدريج مع انزلاق الصف. ويسجّل أقصى مسافة سحب في peakDrag عشان
 * نميّز السحب الكامل عن السحب القصير عند الإفلات. زر الحذف نفسه شفاف
 * شوية (dangerSoft) زي الأصل — الشفافية على الزر مش على الصف.
 *
 * اتجاهات السحب (مطابقة للسلوك الحي + مصدر المكتبة): السحب يمين يكشف
 * أزرار الشمال، والسحب شمال يكشف أزرار اليمين — فزرار الحظر على
 * الشمال (renderLeftActions) وزرار الحذف على اليمين (renderRightActions).
 * في العربي (RTL) الاتجاهين بيتعكسوا: الحظر على اليمين والحذف على الشمال
 * (شوف isRTL في renderLeftActions وhandleSwipeWillOpen).
 */
function SwipeAction({
  progress,
  dragX,
  methods,
  kind,
  item,
  styles,
  colors,
  onPress,
  handles,
  mirror,
}: {
  progress: SharedValue<number>;
  dragX: SharedValue<number>;
  methods: SwipeableMethods;
  kind: 'hide' | 'block';
  item: ChatRow;
  styles: ReturnType<typeof makeStyles>;
  colors: ThemeColors;
  onPress: (item: ChatRow) => void;
  handles: { current: Map<string, SwipeRowHandle> };
  /** عكس تقدّم السحب — سهم التلميح في الصف بيقراه (progress نفسه
   *  بتاع الـ Swipeable مش متاح برّه الـ render actions) */
  mirror: SharedValue<number>;
}) {
  const { t } = useTranslation();
  const peakDrag = useSharedValue(0);
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  useAnimatedReaction(
    () => Math.abs(dragX.value),
    (abs) => {
      if (abs > peakDrag.value) peakDrag.value = abs;
    },
  );
  useAnimatedReaction(
    () => progress.value,
    (v) => {
      // الـ mirror دي SharedValue متباصية كـ prop — الكتابة فيها من
      // ووركلت مقصودة (Reanimated بيصمم الـ SharedValue تتكتب من أي
      // ووركلت)، والـ lint بيفتكرها تعديل على prop.
      // eslint-disable-next-line react-hooks/immutability
      mirror.value = v;
    },
  );
  useEffect(() => {
    const map = handles.current;
    const key = chatRowKey(item);
    map.set(key, { peakDrag, methods });
    return () => {
      if (map.get(key)?.peakDrag === peakDrag) {
        map.delete(key);
      }
    };
  }, [handles, item, methods, peakDrag]);
  const isHide = kind === 'hide';
  return (
    <Animated.View style={[styles.actions, fade]}>
      <TouchableOpacity
        style={[styles.actionBtn, { backgroundColor: isHide ? colors.dangerSoft : colors.primary }]}
        onPress={() => onPress(item)}>
        <Ionicons
          name={isHide ? 'trash-outline' : 'ban-outline'}
          size={22}
          color={isHide ? colors.white : colors.onPrimary}
        />
        <Text style={[styles.actionLabel, !isHide && { color: colors.onPrimary }]}>
          {isHide ? t('chats.hide') : t('userProfile.block')}
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

/** سهم تلميح السحب — مخفي تمامًا عند الراحة (progress = 0)، وبيظهر
 *  بالتدريج مع السحب بس (نفس نمط أسهم الرد في الشات) — عشان مع
 *  الصفوف الإزاز لون السهم مايبوظش شكل الصف وهو ساكن. */
function RowChevron({ progress, color }: { progress: SharedValue<number>; color: string }) {
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Animated.View style={fade}>
      <Ionicons name="chevron-back" size={20} color={color} />
    </Animated.View>
  );
}

export default function Chats() {
  const { colors, resolved } = useTheme();
  /** اتجاه الواجهة — أزرار السحب بتتعكس معاه (شوف renderLeftActions) */
  const isRTL = I18nManager.isRTL;
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  // ويب ديسكتوب: القايمة + الشات جنب بعض (master-detail) بدل الدفع بملء الشاشة
  const isDesktopWeb = useIsDesktopWeb();
  // ارتفاع الشاشة على الويب: الشات ليه سكرول داخلي ثابت (master-detail)
  // فبيحتاج ارتفاع صريح = ارتفاع النافذة — من غيره (بعد ما الصفحة بقت
  // بتسكرول) القايمة/الشات كانوا هيكبّروا مع المحتوى والصفحة كلها
  // هتسكرول بدل القايمة. الخلفية (wallpaper) مبتتلمسش.
  const { height: winH } = useWindowDimensions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** الصف اللي الماوس فوقه على الويب (hover) — بيتظبط من onHoverIn/Out */
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  /** null = لسه بيتحمل (هياكل)؛ [] بعد التحميل = مفيش محادثات فعلًا */
  const [rows, setRows] = useState<ChatRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  /** فلتر القايمة زي الصورة: الكل / غير مقروءة / الطلبات.
   *  الطلبات ليها مصدر حقيقي: RPC ‏get_message_requests (هجرة
   *  20261205080001) — العدّاد على الحبّة هو عدد الصفوف الراجعة
   *  فعلًا، مش رقم مزيّف. */
  const [filter, setFilter] = useState<'all' | 'unread' | 'requests'>('all');
  /** طلبات المحادثة المعلّقة (أنا المستلم) — null = لسه متحملتش؛
   *  [] بعد التحميل = مفيش طلبات فعلًا. الصورة بتتحلّ لرابط موقّع
   *  وقت الجلب (نفس نمط صفوف المحادثات). */
  const [requests, setRequests] = useState<(MessageRequestRow & { avatar: string | null })[] | null>(null);
  const searchInputRef = useRef<{ focus: () => void } | null>(null);
  /** كاش أولي + خنق إعادة الجلب (60 ثانية) — نفس نمط home. */
  const lastLoadRef = useRef(0);
  const lastRequestsLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  /** مرآة الصفوف الحالية — تحديث الرقم بيقراها من غير ما يغيّر
   *  هوية الكولباك ويعيد تشغيل تأثير التركيز. */
  const rowsRef = useRef<ChatRow[] | null>(null);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  // الكاش مربوط بالهوية: تبديل الهوية يغيّر الشات الظاهر (صف واحد لكل
  // زوج) فكاش الهوية التانية مينفعش يظهر هنا ولو لحظة.
  const cacheKey = me ? `tabcache:chats:${me.id}:${me.identity_mode}` : null;

  // استرجاع الكاش: الصفوف المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!me || !cacheKey) return;
    let live = true;
    readTabCache<ChatRow[]>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      // كاش قديم من قبل نطاق المحادثات ممكن ميكونش فيه scope/otherId
      setRows(
        c.data.map((r) => ({
          ...r,
          scope: r.scope ?? 'public',
          otherId: r.otherId ?? r.other?.id ?? '',
          sortTime: r.sortTime ?? '',
        })),
      );
      lastLoadRef.current = c.savedAt;
    });
    return () => {
      live = false;
    };
  }, [me, cacheKey]);
  // حالة السحب لكل صف: أقصى مسافة سحب + أدوات التحكم في الصف (للإغلاق)
  // وعلامة إن نافذة تأكيد معروضة + إن السحب بدأ من صف مقفول.
  const swipeHandles = useRef(new Map<string, SwipeRowHandle>());
  const confirmShown = useRef(new Map<string, boolean>());
  const openedFromClosed = useRef(new Map<string, boolean>());
  /** تقدّم السحب لكل صف (0 عند الراحة) — سهم التلميح بيقراه.
   *  القيمة بتتعمل imperatively (makeMutable) عشان الـ renderItem
   *  مش كومبوننت ومينفعش hooks جواه. */
  const dragProgressById = useRef(new Map<string, SharedValue<number>>());
  const getDragProgress = (conversationId: string) => {
    let v = dragProgressById.current.get(conversationId);
    if (!v) {
      v = makeMutable(0);
      dragProgressById.current.set(conversationId, v);
    }
    return v;
  };
  // لو الشاشة اتقفلت وصف مفتوح، القفل ميفضلش معلّق
  useEffect(() => () => setTabSwipeLocked(false), []);

  const previewFor = useCallback(
    (m: Awaited<ReturnType<typeof fetchLastMessage>>): string => {
      if (!m) return '';
      if (m.is_deleted) return t('chats.deleted');
      switch (m.type) {
        case 'voice':
          return t('chats.voiceNote');
        case 'image':
          return t('chats.photo');
        case 'video':
          return t('chats.video');
        case 'gift':
          return t('chats.gift');
        default:
          return m.body ?? '';
      }
    },
    [t],
  );

  /** تحديث أرقام الرسايل اللي متقريتش بس — من غير ما يعيد تحميل
   *  البروفايلات والصور وآخر رسالة (الكاش لسه بيخدم غرضه: فتحة سريعة).
   *  ده اللي بيخفي الرقم لما ترجع من شات قريته والكاش لسه طازج. */
  const refreshUnreadCounts = useCallback(async () => {
    const current = rowsRef.current;
    if (!me || !current || current.length === 0) return;
    try {
      const counts = await Promise.all(
        current.map((r) =>
          r.conversationId
            ? withTimeout(
                fetchUnreadCount(r.conversationId, me.id),
                ROW_FETCH_TIMEOUT_MS,
                'unread',
              ).catch(() => r.unread)
            : Promise.resolve(r.unread),
        ),
      );
      setRows((prev) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((r, i) => {
          const c = counts[i] ?? r.unread;
          if (c !== r.unread) {
            changed = true;
            return { ...r, unread: c };
          }
          return r;
        });
        return changed ? next : prev;
      });
    } catch {
      // فشل التحديث — الصفوف القديمة بتفضل زي ما هي
    }
  }, [me]);

  /** جلب طلبات المحادثة المعلّقة من RPC ‏get_message_requests —
   *  نفس خنق 60 ثانية بتاع القايمة؛ force=true للسحب للتحديث
   *  والرسايل الجديدة. فشل الجلب بيخلي القيمة القديمة (أو [] لو
   *  لسه متحملتش ولا مرة) فالحبّة متفضلش هياكل للأبد. */
  const loadRequests = useCallback(async (force = false) => {
    if (!me) return;
    if (!force && isCacheFresh(lastRequestsLoadRef.current, TAB_CACHE_TTL_MS)) return;
    try {
      const data = await withTimeout(
        fetchMessageRequests(20),
        ROW_FETCH_TIMEOUT_MS,
        'requests',
      );
      const mapped = await Promise.all(
        data.map(async (r) => ({
          ...r,
          avatar: await withTimeout(
            avatarSignedUrl(r.avatar_url),
            ROW_FETCH_TIMEOUT_MS,
            'avatar',
          ).catch(() => null),
        })),
      );
      setRequests(mapped);
      lastRequestsLoadRef.current = Date.now();
    } catch {
      // فشل/مهلة — الصفوف القديمة بتفضل؛ ولو أول مرة، حالة فاضية
      setRequests((prev) => prev ?? []);
    }
  }, [me]);

  /** معاينة صف طلب — نفس تسميات أنواع الرسايل بتاعة صفوف المحادثات
   *  (صوت/صورة/فيديو/هدية)؛ النص بييجي من معاينة الـ RPC نفسه. */
  const requestPreview = useCallback(
    (r: MessageRequestRow): string => {
      switch (r.last_message_type) {
        case 'voice':
          return t('chats.voiceNote');
        case 'image':
          return t('chats.photo');
        case 'video':
          return t('chats.video');
        case 'gift':
          return t('chats.gift');
        default:
          return r.last_message_preview ?? '';
      }
    },
    [t],
  );

  /** صفوف الطلبات على شكل ChatRow — عشان تتعرض بنفس واجهة صفوف
   *  المحادثات (الاسم، الصورة، المعاينة، الوقت) من غير واجهة تانية. */
  const requestRows = useMemo<ChatRow[]>(
    () =>
      (requests ?? []).map((r) => ({
        conversationId: r.conversation_id,
        otherId: r.peer_id,
        scope: r.scope,
        other: {
          id: r.peer_id,
          shown_name: r.shown_name,
          username: r.username,
          avatar_url: r.avatar_url,
          bio: null,
          identity_mode: r.scope === 'anonymous' ? 'anonymous' : 'public',
          is_vip: r.is_vip,
          created_at: r.created_at,
        } as PublicProfile,
        avatar: r.avatar,
        preview: requestPreview(r),
        time: r.last_message_at ? formatTimeAr(r.last_message_at) : '',
        sortTime: r.last_message_at ?? r.created_at,
        unread: 0,
        mine: false,
        pinned: false,
        muted: false,
      })),
    [requests, requestPreview],
  );
  /** عدد الطلبات الحقيقي — هو اللي بيظهر عدّاد على حبّة الطلبات. */
  const requestsCount = requests?.length ?? 0;

  const load = useCallback(async (force = false) => {
    if (!me) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    // نطاق هوية الفاتح الحالية — صف واحد لكل زوج، والصف بيعرض شات
    // الهوية دي بس (صارم): مجهول → شات مجهول، عام → الشات العام.
    const myScope = me.identity_mode === 'anonymous' ? 'anonymous' : 'public';
    try {
    const convs = await withTimeout(fetchConversations(me.id), ROW_FETCH_TIMEOUT_MS, 'conversations');
    // طلبات معلّقة موجّهة لي متظهرش في «الكل» ولا «غير مقروءة» — مكانها
    // حبّة الطلبات بس (مصدرها RPC ‏get_message_requests). طلباتي أنا
    // (requested_by = أنا) بتفضل ظاهرة عشان أقدر أكتب فيها، والمحادثات
    // المقبولة/القديمة (request_status غير pending أو requested_by فاضي)
    // مش بتتأثر. الفلترة على مستوى المحادثة قبل التجميع بالطرف: لو
    // لنفس الطرف خيط مقبول وخيط طلب معلّق، المقبول بس هو اللي يظهر.
    const inboxConvs = convs.filter(
      (c) => !(c.request_status === 'pending' && c.requested_by && c.requested_by !== me.id),
    );
    // تجميع حسب الطرف التاني: شات الهوية الحالية هو اللي بيتعرض؛
    // لو لسه متعملش، الصف بيظهر فاضي والضغطة بتنشئه.
    const byPeer = new Map<string, typeof convs>();
    for (const c of inboxConvs) {
      const otherId = c.user_a === me.id ? c.user_b : c.user_a;
      const arr = byPeer.get(otherId) ?? [];
      arr.push(c);
      byPeer.set(otherId, arr);
    }
    const built: ChatRow[] = [];
    for (const [otherId, threads] of byPeer) {
      const mine = threads.find((c) => c.scope === myScope) ?? null;
      const latestAny = threads.reduce((a, b) =>
        (a.last_message_at ?? '') >= (b.last_message_at ?? '') ? a : b,
      );
      let other: PublicProfile | null = null;
      let last: Awaited<ReturnType<typeof fetchLastMessage>> = null;
      let unread = 0;
      let avatar: string | null = null;
      if (mine) {
        // طلب واحد واقف مبيوقفش باقي الصفوف — الصف بيتبني ببيانات فاضية.
        try {
          [other, last, unread] = await withTimeout(
            Promise.all([
              fetchPublicProfile(otherId),
              fetchLastMessage(mine.id),
              fetchUnreadCount(mine.id, me.id),
            ]),
            ROW_FETCH_TIMEOUT_MS,
            'chat-row',
          );
          avatar = await withTimeout(
            avatarSignedUrl(other?.avatar_url ?? null),
            ROW_FETCH_TIMEOUT_MS,
            'avatar',
          ).catch(() => null);
        } catch {
          other = null;
          last = null;
          unread = 0;
          avatar = null;
        }
      } else {
        // صف جديد (شات الهوية لسه متعملش): الاسم والصورة من الملف العام.
        try {
          other = await withTimeout(fetchPublicProfile(otherId), ROW_FETCH_TIMEOUT_MS, 'profile');
          avatar = await withTimeout(
            avatarSignedUrl(other?.avatar_url ?? null),
            ROW_FETCH_TIMEOUT_MS,
            'avatar',
          ).catch(() => null);
        } catch {
          other = null;
          avatar = null;
        }
      }
      // الاسم مثبّت على نطاق الهوية الحالية: get_public_profile بيرجع
      // display_name و anonymous_alias، فبنحسب الاسم المثبّت هنا مرة
      // واحدة وكل العرض (الصف، البحث، التنبيهات) بيستخدمه. محادثة
      // anonymous بتظهر الـ alias حتى لو الطرف بقى public بعد إنشائها.
      const frozenName = !other
        ? ''
        : myScope === 'anonymous'
          ? (other.anonymous_alias ?? other.shown_name)
          : (other.display_name ?? other.shown_name);
      built.push({
        conversationId: mine?.id ?? null,
        otherId,
        scope: myScope,
        other: other ? { ...other, shown_name: frozenName || other.shown_name } : null,
        avatar,
        preview: previewFor(last),
        time: last ? formatTimeAr(last.created_at) : '',
        sortTime: mine?.last_message_at ?? latestAny.last_message_at ?? '',
        unread,
        mine: last?.sender_id === me.id,
        pinned: mine ? (mine.pinned_for ?? []).includes(me.id) : false,
        muted: mine ? (mine.muted_for ?? []).includes(me.id) : false,
      });
    }
    // المثبتة أولًا، وبعدها آخر نشاط — مع الحفاظ على ترتيب آخر رسالة
    // داخل كل مجموعة
    built.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        (b.sortTime ?? '').localeCompare(a.sortTime ?? ''),
    );
    setRows(built);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) await writeTabCache(cacheKey, built);
    } catch {
      // فشل/مهلة التحميل — الصفوف القديمة بتفضل زي ما هي
    } finally {
      loadingRef.current = false;
    }
  }, [me, previewFor, cacheKey]);

  useFocusEffect(
    useCallback(() => {
      load();
      loadRequests();
      // الرقم بيتحدث حتى لو القايمة نفسها جاية من الكاش (60 ثانية):
      // القراية حصلت من جوه الشات والكاش لسه فيه الرقم القديم.
      void refreshUnreadCounts();
    }, [load, loadRequests, refreshUnreadCounts]),
  );

  // فتح حبّة الطلبات بيجدّد الطلبات (لو الخنق سامح) — عشان العدّاد
  // يبقى طازج من غير ما نستنى رجوع التركيز.
  const onRequestsPress = () => {
    setFilter('requests');
    void loadRequests();
  };

  useEffect(() => {
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في شاشة الشات (قناة بنفس الاسم
    // ولسه مشتركة بتضرب خطأ عند إعادة الاشتراك)
    const channel = supabase
      .channel(`chats-list-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        // رسالة جديدة = تحديث مقصود: لازم يعدّي الخنق فورًا — وممكن
        // تكون طلب جديد، فالطلبات بتتجدّد مع القايمة.
        () => {
          load(true);
          void loadRequests(true);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, load, loadRequests]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(
        Promise.all([load(true), loadRequests(true)]),
        REFRESH_TIMEOUT_MS,
        'refresh',
      );
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  };

  /** فتح الشات — الشات بيتحدد بهوية الفاتح (صارم): مجهول → شات
   *  مجهول (بينشئ لو مش موجود)، عام → الشات العام الأصلي. بلا
   *  استثناء للرسايل غير المقروءة. */
  const openRow = async (item: ChatRow) => {
    if (!me || !item.otherId) return;
    const cid = await resolveIdentityThread(item.otherId, me.identity_mode);
    if (!cid) {
      // الـ RPC فشل — افتح الشات الموجود لو فيه (مش هنمنع فتح الشات)
      if (item.conversationId) {
        if (isDesktopWeb) setSelectedId(item.conversationId);
        else router.push({ pathname: '/chat/[id]', params: { id: item.conversationId } });
      }
      return;
    }
    // الصف اتعمل له شات — حدّث الصف محليًا عشان التحديد يبان فورًا
    setRows((prev) =>
      (prev ?? []).map((r) =>
        r.otherId === item.otherId ? { ...r, conversationId: cid } : r,
      ),
    );
    if (isDesktopWeb) setSelectedId(cid);
    else router.push({ pathname: '/chat/[id]', params: { id: cid } });
  };

  /** فتح طلب محادثة — بمعرّف الشات نفسه مباشرة، مش بحلّ خيط الهوية:
   *  الطلب ليه نطاقه الخاص (اللي بعت فيه الطالب)، وresolveIdentityThread
   *  ممكن يرجّع خيط تاني بنطاق هويتي الحالية. حارس الخادم بيسمح
   *  للمستلم يقرا الطلب (الرد بس اللي محظور لحد القبول). */
  const openRequest = (item: ChatRow) => {
    if (!item.conversationId) return;
    if (isDesktopWeb) setSelectedId(item.conversationId);
    else router.push({ pathname: '/chat/[id]', params: { id: item.conversationId } });
  };

  /** ديسكتوب: الشات المضمّن اتحلّ لشات تاني — ثبّت الدالة عشان
   *  الشات ميعيدش التحميل مع كل رسم (load بيعتمد عليها). */
  const onChatResolved = useCallback((id: string) => setSelectedId(id), []);

  const removeRow = (item: ChatRow) => {
    // الصف اتشال (حذف/حظر) — فك قفل سحب التبويبات لو كان معلّق
    setTabSwipeLocked(false);
    setRows((prev) => {
      const next = (prev ?? []).filter((r) => chatRowKey(r) !== chatRowKey(item));
      // حدّث الكاش المحفوظ كمان عشان الصف ميرجعش من الكاش في الفتحة الجاية
      if (cacheKey) void writeTabCache(cacheKey, next);
      return next;
    });
  };

  const onHide = (
    item: ChatRow,
    opts?: { onCancel?: () => void; onDone?: () => void },
  ) => {
    appAlert(t('chats.hide'), t('chats.hideConfirm'), [
      {
        text: t('common.cancel'),
        style: 'cancel',
        onPress: () => {
          opts?.onDone?.();
          opts?.onCancel?.();
        },
      },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          opts?.onDone?.();
          if (item.conversationId) {
            if (await hideConversation(item.conversationId)) {
              removeRow(item);
            }
          } else {
            // صف جديد لسه متعملش — مفيش شات يتخفى على السيرفر
            removeRow(item);
          }
        },
      },
    ]);
  };

  const onBlock = (
    item: ChatRow,
    opts?: { onCancel?: () => void; onDone?: () => void },
  ) => {
    if (!me || !item.other) return;
    appAlert(t('userProfile.block'), item.other.shown_name, [
      {
        text: t('common.cancel'),
        style: 'cancel',
        onPress: () => {
          opts?.onDone?.();
          opts?.onCancel?.();
        },
      },
      {
        text: t('userProfile.block'),
        style: 'destructive',
        onPress: async () => {
          opts?.onDone?.();
          if (await blockUser(me.id, item.other!.id)) {
            if (item.conversationId) await hideConversation(item.conversationId);
            removeRow(item);
            appAlert(t('chats.blockedUser'));
          }
        },
      },
    ]);
  };

  // بداية سحبة جديدة = حالة جديدة: تصفير أقصى مسافة + إلغاء علامة التأكيد.
  const resetSwipeGesture = (rowKey: string, fromClosed: boolean) => {
    const handle = swipeHandles.current.get(rowKey);
    if (handle) handle.peakDrag.value = 0;
    confirmShown.current.delete(rowKey);
    openedFromClosed.current.set(rowKey, fromClosed);
  };

  const closeRow = (rowKey: string) => {
    swipeHandles.current.get(rowKey)?.methods.close();
  };

  const handleSwipeClose = (item: ChatRow) => {
    const key = chatRowKey(item);
    confirmShown.current.delete(key);
    openedFromClosed.current.set(key, false);
    const handle = swipeHandles.current.get(key);
    if (handle) handle.peakDrag.value = 0;
  };

  /**
   * عند الإفلات بعد سحب كامل (من صف مقفول) نسأل نافذة التأكيد المعتادة
   * قبل التنفيذ — مفيش تنفيذ من غير تأكيد. السحب القصير بيفتح الصف بس
   * والتنفيذ بيكون بالدوسة على الزرار. اتجاه RIGHT = السحب يمين = الحظر،
   * وLEFT = السحب شمال = الحذف (حسب مصدر المكتبة والسلوك الحي).
   * ملحوظة: السحب من صف مفتوح أصلًا مبيطلعش نافذة — المسافة المقاسة
   * وقتها بتبدأ من وضع الصف المفتوح فمش مقياس للسحبة الجديدة؛ في الحالة
   * دي الدوسة على الزرار هي طريق التنفيذ.
   */
  const handleSwipeWillOpen = (item: ChatRow, direction: SwipeDirection) => {
    const key = chatRowKey(item);
    if (!openedFromClosed.current.get(key)) return;
    if (confirmShown.current.get(key)) return;
    const peak = swipeHandles.current.get(key)?.peakDrag.value ?? 0;
    if (peak < FULL_SWIPE_THRESHOLD) return;
    confirmShown.current.set(key, true);
    const clearFlag = () => confirmShown.current.delete(key);
    const cancel = () => closeRow(key);
    // اتجاه السحب بيتعكس مع الواجهة: يمين = حظر في الإنجليزي،
    // شمال = حظر في العربي (والعكس للحذف/الإخفاء)
    const isBlockDir = isRTL
      ? direction === SwipeDirection.LEFT
      : direction === SwipeDirection.RIGHT;
    if (isBlockDir) {
      onBlock(item, { onCancel: cancel, onDone: clearFlag });
    } else {
      onHide(item, { onCancel: cancel, onDone: clearFlag });
    }
  };

  const onToggleFlag = async (
    item: ChatRow,
    flag: 'pinned_for' | 'muted_for',
  ) => {
    // التثبيت/الكتم على شات موجود بس — صف جديد لسه متعملش
    if (!item.conversationId) return;
    const key = chatRowKey(item);
    if (await toggleConversationFlag(item.conversationId, flag)) {
      setRows((prev) => {
        const next = (prev ?? []).map((r) =>
          chatRowKey(r) === key
            ? {
                ...r,
                pinned: flag === 'pinned_for' ? !r.pinned : r.pinned,
                muted: flag === 'muted_for' ? !r.muted : r.muted,
              }
            : r,
        );
        next.sort((a, b) => Number(b.pinned) - Number(a.pinned));
        return next;
      });
    }
  };

  const onRowLongPress = (item: ChatRow) => {
    appAlert(item.other?.shown_name ?? '', undefined, [
      {
        text: item.pinned ? `📌 ${t('chats.unpin')}` : `📌 ${t('chats.pin')}`,
        onPress: () => onToggleFlag(item, 'pinned_for'),
      },
      {
        text: item.muted ? `🔔 ${t('chats.unmute')}` : `🔇 ${t('chats.mute')}`,
        onPress: () => onToggleFlag(item, 'muted_for'),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  /** بحث بالاسم في المحادثات + فلتر الكل/غير مقروءة/الطلبات — الكتم
   *  هنا هو نفسه muted_for في القاعدة (بيتكتم من القائمة الطويلة أو
   *  من جوه الشات)، والـ 🔇 باينة جنب الاسم؛ الكتم ده هو اللي بيوقف
   *  إشعارات الدفع كمان (الخادم بيقرأه). الكل/غير مقروءة مفيهاش
   *  طلبات معلّقة موجّهة لي أصلًا (متفلترة في load) — الطلبات هنا بس. */
  const unreadTotal = useMemo(
    () => (rows ?? []).filter((r) => r.unread > 0).length,
    [rows],
  );
  const filtered = useMemo(() => {
    // الطلبات مصدرها RPC مش صفوف القايمة — بتتفلتر بالبحث زيها.
    const base = filter === 'requests' ? requestRows : (rows ?? []);
    const q = query.trim().toLowerCase();
    const byQuery = !q
      ? base
      : base.filter((r) => (r.other?.shown_name ?? '').toLowerCase().includes(q));
    if (filter === 'unread') return byQuery.filter((r) => r.unread > 0);
    return byQuery;
  }, [rows, requestRows, query, filter]);

  // جسم القايمة (هيدر + بحث + صفوف) — بيتشارك بين عرض الموبايل
  // (جوه Screen) وعرض الديسكتوب (عمود القايمة في الـ master-detail).
  const listBody = (
    <>
      {/* هيدر زي الصورة: عنوان "Messages" (آخر حرفين بنفسجي) + بحث + إنشاء */}
      <View style={styles.headerRow}>
        <Text style={styles.titleBig}>
          {t('chats.title').slice(0, -2)}
          <Text style={styles.titleBigAccent}>{t('chats.title').slice(-2)}</Text>
        </Text>
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          onPress={() => searchInputRef.current?.focus()}
          hitSlop={8}
          style={styles.headerIcon}>
          <Ionicons name="search-outline" size={24} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/(tabs)/discover')}
          hitSlop={8}
          style={styles.headerIcon}>
          <Ionicons name="create-outline" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>
      {/* بحث في المحادثات */}
      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          ref={(r) => {
            searchInputRef.current = r;
          }}
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t('chats.searchConversations')}
          placeholderTextColor={colors.faint}
          returnKeyType="search"
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {/* فلاتر: الكل / غير مقروءة / الطلبات */}
      <View style={styles.filterRow}>
        <TouchableOpacity
          style={[styles.filterPill, filter === 'all' && styles.filterPillActive]}
          onPress={() => setFilter('all')}
          activeOpacity={0.85}>
          <Ionicons
            name="chatbubbles"
            size={16}
            color={filter === 'all' ? '#fff' : colors.text}
          />
          <Text
            style={[styles.filterText, filter === 'all' && styles.filterTextActive]}>
            {t('chats.all')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterPill, filter === 'unread' && styles.filterPillActive]}
          onPress={() => setFilter('unread')}
          activeOpacity={0.85}>
          <View
            style={[
              styles.filterDot,
              { backgroundColor: filter === 'unread' ? '#fff' : colors.primaryBright },
            ]}
          />
          <Text
            style={[styles.filterText, filter === 'unread' && styles.filterTextActive]}>
            {t('chats.unread')}
            {unreadTotal > 0 ? ` (${unreadTotal})` : ''}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterPill, filter === 'requests' && styles.filterPillActive]}
          onPress={onRequestsPress}
          activeOpacity={0.85}>
          <Ionicons
            name="people"
            size={16}
            color={filter === 'requests' ? '#fff' : colors.text}
          />
          <Text
            style={[styles.filterText, filter === 'requests' && styles.filterTextActive]}>
            {t('chats.requests')}
          </Text>
          {requestsCount > 0 ? (
            <View
              style={[
                styles.requestsBadge,
                filter === 'requests' && styles.requestsBadgeActive,
              ]}>
              <Text
                style={[
                  styles.requestsBadgeText,
                  filter === 'requests' && styles.requestsBadgeTextActive,
                ]}>
                {requestsCount}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>
      </View>
      <FlatList
        data={filtered}
        keyExtractor={(r) => chatRowKey(r)}
        refreshing={refreshing}
        onRefresh={onRefresh}
        // مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
        // المحتوى، ومن غيرها آخر الصفوف بتقعد تحته. على الديسكتوب
        // الشريط السفلي مخفي أصلًا فمفيش حاجة تحتها.
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: isDesktopWeb ? 0 : Platform.OS === 'web' ? 86 : 0 }}
        ListEmptyComponent={
          filter === 'requests' ? (
            requests === null ? (
              <SkeletonList rows={6} />
            ) : (
              <Text style={styles.empty}>{t('chats.requestsEmpty')}</Text>
            )
          ) : rows === null ? (
            <SkeletonList rows={6} />
          ) : (
            <Text style={styles.empty}>
              {query ? 'لا توجد نتائج مطابقة' : t('chats.empty')}
            </Text>
          )
        }
        ListFooterComponent={
          // شريط الخصوصية أسفل القايمة — زي الصورة
          <TouchableOpacity
            style={styles.privacyBanner}
            onPress={() => router.push('/trust-center')}
            activeOpacity={0.85}>
            <Ionicons name="shield-checkmark-outline" size={26} color={colors.primaryBright} />
            <View style={{ flex: 1 }}>
              <Text style={styles.privacyTitle}>{t('chats.privacyTitle')}</Text>
              <Text style={styles.privacySub}>{t('chats.privacySub')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.muted} />
          </TouchableOpacity>
        }
        renderItem={({ item }) => (
          <Swipeable
            friction={2}
            leftThreshold={40}
            rightThreshold={40}
            overshootLeft={false}
            overshootRight={false}
            onSwipeableOpenStartDrag={() => {
              resetSwipeGesture(chatRowKey(item), true);
              setTabSwipeLocked(true);
            }}
            onSwipeableCloseStartDrag={() => {
              resetSwipeGesture(chatRowKey(item), false);
              setTabSwipeLocked(true);
            }}
            onSwipeableWillOpen={(direction) => handleSwipeWillOpen(item, direction)}
            onSwipeableClose={() => {
              handleSwipeClose(item);
              setTabSwipeLocked(false);
            }}
            renderLeftActions={(progress, dragX, methods) => (
              <SwipeAction
                progress={progress}
                dragX={dragX}
                methods={methods}
                kind={isRTL ? 'hide' : 'block'}
                item={item}
                styles={styles}
                colors={colors}
                onPress={isRTL ? onHide : onBlock}
                handles={swipeHandles}
                mirror={getDragProgress(chatRowKey(item))}
              />
            )}
            renderRightActions={(progress, dragX, methods) => (
              <SwipeAction
                progress={progress}
                dragX={dragX}
                methods={methods}
                kind={isRTL ? 'block' : 'hide'}
                item={item}
                styles={styles}
                colors={colors}
                onPress={isRTL ? onBlock : onHide}
                handles={swipeHandles}
                mirror={getDragProgress(chatRowKey(item))}
              />
            )}>
      <Pressable
        style={({ pressed }) => [
          styles.row,
          // الصف اللي فيه رسايل متقريتش بياخد تظليل بنفسجي خفيف — زي الصورة
          item.unread > 0 && styles.rowUnread,
          // على الديسكتوب: الصف المختار باين، والـ hover بيفتّح الصف (ويب بس)
          isDesktopWeb && selectedId === item.conversationId && styles.rowSelected,
          hoveredId === chatRowKey(item) && Platform.OS === 'web' && styles.rowHover,
          pressed && { opacity: 0.75 },
        ]}
        onHoverIn={() => setHoveredId(chatRowKey(item))}
        onHoverOut={() =>
          setHoveredId((cur) => (cur === chatRowKey(item) ? null : cur))
        }
        onLongPress={() => onRowLongPress(item)}
        onPress={() => void (filter === 'requests' ? openRequest(item) : openRow(item))}>
        <View style={{ alignItems: 'flex-end', gap: 5 }}>
          <Text style={styles.time}>{item.time}</Text>
          {item.unread > 0 ? (
            <LinearGradient
              colors={resolved === 'classic' ? [...gradients.classicGold] : [...gradients.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.badge}>
              <Text style={styles.badgeText}>{item.unread}</Text>
            </LinearGradient>
          ) : null}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>
            {item.other?.shown_name ?? '—'}
            {item.other?.is_vip ? ' 👑' : ''}
            {item.scope === 'anonymous' ? ' 🕶' : ''}
            {item.pinned ? ' 📌' : ''}
            {item.muted ? ' 🔇' : ''}
          </Text>
          <Text
            style={[styles.preview, !item.preview && styles.previewEmpty]}
            numberOfLines={1}>
            {item.mine && item.preview ? t('chats.you') : ''}
            {item.preview || t('chats.noMessages')}
          </Text>
        </View>
        <Avatar uri={item.avatar} name={item.other?.shown_name} size={56} />
        <RowChevron progress={getDragProgress(chatRowKey(item))} color={colors.muted} />
      </Pressable>
          </Swipeable>
        )}
      />
      {/* زرار إنشاء محادثة عائم — بنفسجي، زي الصورة */}
      {!isDesktopWeb ? (
        <TouchableOpacity
          style={styles.fab}
          onPress={() => router.push('/(tabs)/discover')}
          activeOpacity={0.85}
          accessibilityLabel={t('chats.newChat')}>
          <Ionicons name="create-outline" size={28} color="#fff" />
        </TouchableOpacity>
      ) : null}
    </>
  );

  // ويب ديسكتوب: القايمة والشات جنب بعض — الشات بيتفتح في الجزء
  // التاني بدل الدفع بملء الشاشة (key بيعيد بناء الشات مع كل محادثة
  // زي ما بيحصل في التنقل بالمسار بالظبط).
  if (isDesktopWeb) {
    return (
      <TabSwipe current="chats">
        <View style={[styles.desktopWrap, Platform.OS === 'web' && { height: winH }]}>
          <View style={styles.listPane}>{listBody}</View>
          <View style={styles.chatPane}>
            {selectedId ? (
              <ChatScreen
                key={selectedId}
                conversationId={selectedId}
                onClose={() => setSelectedId(null)}
                onConversationResolved={onChatResolved}
              />
            ) : (
              <View style={styles.emptyChat}>
                <Logo size={30} />
                <Text style={styles.emptyChatText}>
                  {t('web.selectConversation')}
                </Text>
                <NeonButton
                  title={t('web.startChat')}
                  onPress={() => router.push('/(tabs)/discover')}
                />
              </View>
            )}
          </View>
        </View>
      </TabSwipe>
    );
  }

  return (
    <TabSwipe current="chats">
      <Screen style={Platform.OS === 'web' ? { height: winH } : undefined}>{listBody}</Screen>
    </TabSwipe>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** هيدر القايمة: عنوان كبير + أيقونات — زي الصورة */
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  titleBig: {
    color: colors.text,
    fontSize: 32,
    fontWeight: fonts.weights.black,
  },
  titleBigAccent: { color: '#7C3AED' },
  headerIcon: { width: 40, alignItems: 'center' },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  filterPillActive: { backgroundColor: '#7C3AED' },
  filterText: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  filterTextActive: { color: '#fff', fontWeight: fonts.weights.bold },
  filterDot: { width: 8, height: 8, borderRadius: 4 },
  /** عدّاد الطلبات على الحبّة — دايرة بنفسجي برقم أبيض زي الصورة؛
   *  والحبّة النشطة بنفسجي فالدايرة بتقلب أبيض برقم بنفسجي عشان
   *  تفضل مقروءة. الرقم حقيقي (عدد الصفوف الراجعة من الـ RPC). */
  requestsBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#7C3AED',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  requestsBadgeActive: { backgroundColor: '#fff' },
  requestsBadgeText: { color: '#fff', fontSize: fonts.sizes.xs, fontWeight: '700' },
  requestsBadgeTextActive: { color: '#7C3AED' },
  /** زرار إنشاء محادثة عائم */
  fab: {
    position: 'absolute',
    // فوق الشريط السفلي العائم (62px + مسافاته) — زي الصورة
    bottom: 96,
    end: 16,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#7C3AED',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#7C3AED',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 6,
    zIndex: 5,
  },
  /** شريط الخصوصية أسفل القايمة */
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  privacyTitle: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  privacySub: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingVertical: 0,
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xxl,
    fontSize: fonts.sizes.md,
    lineHeight: 24,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.sm,
    marginVertical: 2,
    borderRadius: radius.lg,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  /** الصف اللي فيه رسايل متقريتش: تظليل بنفسجي خفيف — زي الصورة */
  rowUnread: {
    backgroundColor: 'rgba(124, 58, 237, 0.12)',
  },
  /** الصف المختار في الـ master-detail على الديسكتوب */
  rowSelected: {
    backgroundColor: colors.card,
    borderColor: colors.accent,
  },
  /** hover على الويب بس (بيتظبط من onHoverIn/Out) */
  rowHover: {
    backgroundColor: colors.glassStrong,
  },
  /** ويب ديسكتوب: القايمة + الشات جنب بعض بملء الارتفاع */
  desktopWrap: {
    flex: 1,
    flexDirection: 'row',
  },
  listPane: {
    width: 380,
    flexShrink: 0,
    height: '100%',
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
  },
  chatPane: {
    flex: 1,
    minWidth: 0,
  },
  emptyChat: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    padding: spacing.xxl,
  },
  emptyChatText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 24,
  },
  actions: {
    flexDirection: 'row',
    marginVertical: 4,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  actionBtn: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: spacing.sm,
  },
  actionLabel: {
    color: colors.white,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  preview: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  previewEmpty: { color: colors.faint },
  time: { color: colors.muted, fontSize: fonts.sizes.xs },
  badge: {
    borderRadius: radius.full,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeText: { color: colors.onPrimary, fontSize: fonts.sizes.xs, fontWeight: '700' },
});
