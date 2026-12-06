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
import { BlurView } from 'expo-blur';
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
import {
  registerOpenRowCloser,
  requestTabSwipe,
} from '../../lib/tabSwipeLock';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { PublicProfile } from '../../lib/types';
import {
  fetchConversations,
  fetchLastMessage,
  fetchUnreadCount,
  hideConversation,
  listGhostConversations,
  resolveIdentityThread,
  toggleConversationFlag,
} from '../../services/chat';
import { avatarSignedUrl, fetchGhostPeerDisplay } from '../../services/profile';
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
  scope: 'public' | 'ghost';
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
/** السحبة السريعة = سرعة لوحة الصف (بعد الاحتكاك friction=2) فوق
 *  500 نقطة/ثانية — دي اللي بتقلب التبويب بدل ما تفتح الصف.
 *  السرعة بتتقاس على نافذة 32ms في ووركلت (شوف SwipeAction).
 *  الرقم تقريبي وقابل للضبط من تجربة الموبايل. */
const FAST_SWIPE_VELOCITY = 500;
const FAST_SWIPE_MIN_WINDOW_MS = 32;

type SwipeRowHandle = {
  peakDrag: SharedValue<number>;
  methods: SwipeableMethods;
};

/** حالة قياس سرعة السحب لصف واحد — بتتعمل imperatively (makeMutable)
 *  زي dragProgressById عشان الـ renderItem مش كومبوننت.
 *  fired = السحبة دي كانت سريعة (تتقرا عند الإفلات)،
 *  lastDirection = اتجاهها (1 شمال / ‎-1 يمين، زي فلينج التبويبات)،
 *  dragging = الصباع لسه على الصف (عشان حركة النابض بعد الإفلات
 *  متتقاسش سرعة). */
type RowSwipeVelocity = {
  lastX: SharedValue<number>;
  lastT: SharedValue<number>;
  fired: SharedValue<boolean>;
  lastDirection: SharedValue<1 | -1>;
  dragging: SharedValue<boolean>;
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
  velocity,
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
  /** حالة قياس سرعة السحب بتاعة الصف ده (مشتركة بين زراري الشمال
   *  واليمين عشان السحبة الواحدة متتقاسش مرتين) */
  velocity: RowSwipeVelocity;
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
  // قياس سرعة السحب في الووركلت: لو الصف اتسحب بسرعة، دي سحبة تبويب
  // مش فتح صف — بنسجّلها بس (fired + الاتجاه) والتنقّل نفسه بيتم
  // عند الإفلات من onSwipeableWillOpen/onSwipeableClose (شوف renderItem).
  // الكتابة في velocity (prop) من الووركلت مقصودة زي mirror بالظبط.
  useAnimatedReaction(
    () => dragX.value,
    // eslint-disable-next-line react-hooks/immutability
    (x) => {
      if (!velocity.dragging.value) return;
      const now = Date.now();
      if (now - velocity.lastT.value < FAST_SWIPE_MIN_WINDOW_MS) return;
      const dt = now - velocity.lastT.value;
      const v = dt > 0 ? ((x - velocity.lastX.value) / dt) * 1000 : 0;
      // eslint-disable-next-line react-hooks/immutability
      velocity.lastX.value = x;
      velocity.lastT.value = now;
      if (Math.abs(v) > FAST_SWIPE_VELOCITY) {
        velocity.fired.value = true;
        velocity.lastDirection.value = v > 0 ? -1 : 1;
      }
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
  const { profile: me, activeIdentityId, identityIds, isMyIdentityId } = useAuth();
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
  /** كاش أولي + خنق إعادة الجلب (60 ثانية) — نفس نمط home. */
  const lastLoadRef = useRef(0);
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
  /** الصف المفتوح حاليًا + وقت فتحه — سحبة التبويب بتقفله بدل ما
   *  تنقّل لو مفتوح بقاله أكتر من 300ms (مستقر)؛ لو اتفتح من السحبة
   *  دي نفسها (أقل من 300ms) السحبة بتنقّل وبتقفله معاها. */
  const openRowRef = useRef<{ key: string; at: number } | null>(null);
  /** كتم نافذة تأكيد السحب الكامل لفترة قصيرة بعد سحبة تبويب —
   *  عشان النافذة متطلعش فوق التبويب الجديد لو الـ willOpen اتنفذ
   *  بعد تنقّل التبويب. */
  const suppressRowConfirmUntilRef = useRef(0);
  // سحبة تبويب جاية: اقفل كل الصفوف. بترجّع true لو كان فيه صف مفتوح
  // مستقر (السحبة تقفله بس) وfalse لو مفيش أو الصف اتفتح من السحبة
  // دي نفسها (السحبة بتنقّل). التسجيل على مستوى الموديول عشان
  // TabSwipe (الأب) يناديه قبل أي تنقل.
  useEffect(() => {
    registerOpenRowCloser(() => {
      const open = openRowRef.current;
      const settledOpen = open !== null && Date.now() - open.at > 300;
      suppressRowConfirmUntilRef.current = Date.now() + 500;
      swipeHandles.current.forEach((handle) => handle.methods.close());
      return settledOpen;
    });
    return () => registerOpenRowCloser(null);
  }, []);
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
  /** حالة قياس سرعة السحب لكل صف — نفس النمط (imperative + makeMutable). */
  const swipeVelocityById = useRef(new Map<string, RowSwipeVelocity>());
  const getSwipeVelocity = (rowKey: string): RowSwipeVelocity => {
    let v = swipeVelocityById.current.get(rowKey);
    if (!v) {
      v = {
        lastX: makeMutable(0),
        lastT: makeMutable(0),
        fired: makeMutable(false),
        lastDirection: makeMutable<1 | -1>(1),
        dragging: makeMutable(false),
      };
      swipeVelocityById.current.set(rowKey, v);
    }
    return v;
  };

  const previewFor = useCallback(
    (m: Awaited<ReturnType<typeof fetchLastMessage>>): string => {
      if (!m) return '';
      if (m.is_deleted) return t('chats.deleted');
      // الرسالة المشفرة معاينتها نص عام — الظرف مبيظهرش في القايمة.
      if ((m.enc_version ?? 0) === 1 && m.type === 'text') {
        return t('chats.encryptedMessage');
      }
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
                fetchUnreadCount(r.conversationId, activeIdentityId),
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
  }, [me, activeIdentityId]);

  /** بناء صف محادثة شبح من صف الـ RPC المقنّع — الطرف التاني ممكن
   *  يكون ملف حقيقي (أنا الطرف الشبح) أو ghost_id (أنا الطرف الحقيقي،
   *  والطرف الشبح بيظهر باسمه المستعار بس عبر ghost_peer_display). */
  const buildGhostRow = useCallback(
    async (
      g: Awaited<ReturnType<typeof listGhostConversations>>[number],
      flagsById: Map<string, Awaited<ReturnType<typeof fetchConversations>>[number]>,
    ): Promise<ChatRow> => {
      let other: PublicProfile | null = null;
      let avatar: string | null = null;
      try {
        other = await withTimeout(
          fetchPublicProfile(g.other_user_id),
          ROW_FETCH_TIMEOUT_MS,
          'profile',
        );
        if (other) {
          avatar = await withTimeout(
            avatarSignedUrl(other?.avatar_url ?? null),
            ROW_FETCH_TIMEOUT_MS,
            'avatar',
          ).catch(() => null);
        } else {
          // الطرف التاني شبح — الاسم المستعار من ghost_peer_display
          // (من غير أي معرّف حقيقي)؛ الأفاتار مولّد من الاسم.
          const disp = await withTimeout(
            fetchGhostPeerDisplay(g.other_user_id),
            ROW_FETCH_TIMEOUT_MS,
            'ghost-peer',
          );
          if (disp) {
            other = {
              id: g.other_user_id,
              shown_name: disp.ghost_alias,
              username: null,
              avatar_url: null,
              bio: null,
              identity_mode: 'ghost',
              created_at: '',
            };
          }
        }
      } catch {
        other = null;
        avatar = null;
      }
      const flags = flagsById.get(g.id);
      return {
        conversationId: g.id,
        otherId: g.other_user_id,
        scope: 'ghost',
        other: other ? { ...other, shown_name: other.display_name ?? other.shown_name } : null,
        avatar,
        preview: g.last_preview ?? '',
        time: g.last_message_at ? formatTimeAr(g.last_message_at) : '',
        sortTime: g.last_message_at ?? '',
        unread: g.unread_count ?? 0,
        mine: false,
        pinned: flags ? (flags.pinned_for ?? []).some((x) => identityIds.includes(x)) : false,
        muted: flags ? (flags.muted_for ?? []).some((x) => identityIds.includes(x)) : false,
      };
    },
    [identityIds],
  );

  const load = useCallback(async (force = false) => {
    if (!me) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    // نطاق هوية الفاتح الحالية — صف واحد لكل زوج، والصف بيعرض شات
    // الهوية دي بس (صارم): مجهول → شات مجهول، عام → الشات العام.
    const myScope = me.identity_mode === 'ghost' ? 'ghost' : 'public';
    // وضع الشبح: القايمة من الـ RPC المقنّع list_ghost_conversations
    // (الطرف التاني بـ id الحقيقي، وأنا بـ ghost_id + alias بس) —
    // محادثات الشبح القديمة اتمسحت عند آخر رجوع للعام، فالقايمة
    // بتبدأ فاضية وبتتبني من جديد. الأعلام (تثبيت/كتم) بتتقرا من
    // الصفوف الخام (بياناتي أنا، مش هوية الطرف).
    if (myScope === 'ghost') {
      try {
        const [ghostRows, rawConvs] = await withTimeout(
          Promise.all([listGhostConversations(), fetchConversations(me.id)]),
          ROW_FETCH_TIMEOUT_MS,
          'ghost-conversations',
        );
        const flagsById = new Map(rawConvs.map((c) => [c.id, c]));
        const built: ChatRow[] = [];
        for (const g of ghostRows) {
          built.push(await buildGhostRow(g, flagsById));
        }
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
        // فشل التحميل — الصفوف القديمة بتفضل زي ما هي
      } finally {
        loadingRef.current = false;
      }
      return;
    }
    try {
    const [convs, ghostRows] = await withTimeout(
      Promise.all([fetchConversations(me.id), listGhostConversations()]),
      ROW_FETCH_TIMEOUT_MS,
      'conversations',
    );
    // تجميع حسب الطرف التاني: شات الهوية الحالية هو اللي بيتعرض؛
    // لو لسه متعملش، الصف بيظهر فاضي والضغطة بتنشئه.
    const byPeer = new Map<string, typeof convs>();
    for (const c of convs) {
      // الطرف التاني = الطرف اللي مش هويتي الفعّالة (الظل في الوضع
      // المجهول) — ولو مفيش طرف مطابق (محادثة قديمة قبل الظل) الطرف
      // اللي مش معرّف ملفي.
      const otherId =
        c.user_a === activeIdentityId || c.user_b === activeIdentityId
          ? c.user_a === activeIdentityId
            ? c.user_b
            : c.user_a
          : c.user_a === me.id
            ? c.user_b
            : c.user_a;
      const arr = byPeer.get(otherId) ?? [];
      arr.push(c);
      byPeer.set(otherId, arr);
    }
    const built: ChatRow[] = [];
    for (const [otherId, threads] of byPeer) {
      // مجموعة مفيهاش شات عام (شبح بس) — صفها بييجي من الـ RPC تحت،
      // مش صف عام فاضي باسم مجهول.
      if (!threads.some((c) => c.scope === 'public')) continue;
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
              fetchUnreadCount(mine.id, activeIdentityId),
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
      // الاسم مثبّت على نطاق الهوية الحالية — في وضع الشبح الطرف
      // التاني ظاهر باسمه العام (أنا عارف بكلم مين)؛ الشبح هو أنا.
      const frozenName = !other
        ? ''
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
        mine: !!last && isMyIdentityId(last.sender_id),
        pinned: mine ? (mine.pinned_for ?? []).some((x) => identityIds.includes(x)) : false,
        muted: mine ? (mine.muted_for ?? []).some((x) => identityIds.includes(x)) : false,
      });
    }
    // محادثات الشبح اللي أنا فيها الطرف الحقيقي بتظهر هنا كصفوف
    // مستقلة باسم الشبح المستعار (وإلا الطرف الحقيقي ميقدرش يرد).
    {
      const flagsById = new Map(convs.map((c) => [c.id, c]));
      for (const g of ghostRows) {
        built.push(await buildGhostRow(g, flagsById));
      }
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
  }, [me, activeIdentityId, identityIds, isMyIdentityId, previewFor, cacheKey, buildGhostRow]);

  useFocusEffect(
    useCallback(() => {
      load();
      // الرقم بيتحدث حتى لو القايمة نفسها جاية من الكاش (60 ثانية):
      // القراية حصلت من جوه الشات والكاش لسه فيه الرقم القديم.
      void refreshUnreadCounts();
    }, [load, refreshUnreadCounts]),
  );

  useEffect(() => {
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في شاشة الشات (قناة بنفس الاسم
    // ولسه مشتركة بتضرب خطأ عند إعادة الاشتراك)
    const channel = supabase
      .channel(`chats-list-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        // رسالة جديدة = تحديث مقصود: لازم يعدّي الخنق فورًا
        () => load(true),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, load]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(load(true), REFRESH_TIMEOUT_MS, 'refresh');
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

  /** ديسكتوب: الشات المضمّن اتحلّ لشات تاني — ثبّت الدالة عشان
   *  الشات ميعيدش التحميل مع كل رسم (load بيعتمد عليها). */
  const onChatResolved = useCallback((id: string) => setSelectedId(id), []);

  const removeRow = (item: ChatRow) => {
    // الصف اتشال (حذف/حظر) — امسح علامة الصف المفتوح لو كان هو
    if (openRowRef.current?.key === chatRowKey(item)) {
      openRowRef.current = null;
    }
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

  // بداية سحبة جديدة = حالة جديدة: تصفير أقصى مسافة + إلغاء علامة التأكيد
  // + تسليح كشف السرعة (dragging + تصفير fired).
  const resetSwipeGesture = (rowKey: string, fromClosed: boolean) => {
    const handle = swipeHandles.current.get(rowKey);
    if (handle) handle.peakDrag.value = 0;
    confirmShown.current.delete(rowKey);
    openedFromClosed.current.set(rowKey, fromClosed);
    const v = getSwipeVelocity(rowKey);
    v.dragging.value = true;
    v.fired.value = false;
  };

  const closeRow = (rowKey: string) => {
    swipeHandles.current.get(rowKey)?.methods.close();
  };

  /** صف واحد مفتوح في المرة: لما سحب صف يبدأ (أو صف يتفتح)، اقفل
   *  كل الصفوف التانية — الصفوف المفتوحة مع بعض كانت بتسد سحب التبويبات. */
  const closeOtherRows = (exceptKey: string) => {
    swipeHandles.current.forEach((handle, key) => {
      if (key !== exceptKey) handle.methods.close();
    });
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

  const onMenu = () => {
    appAlert('', undefined, [
      { text: t('home.settings'), onPress: () => router.push('/settings') },
      { text: t('tabs.profile'), onPress: () => router.push('/(tabs)/profile') },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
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

  /** بحث بالاسم في المحادثات — الكتم هنا هو نفسه muted_for في القاعدة
   *  (بيتكتم من القائمة الطويلة أو من جوه الشات)، والـ 🔇 باينة جنب
   *  الاسم؛ الكتم ده هو اللي بيوقف إشعارات الدفع كمان (الخادم بيقرأه). */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows ?? [];
    return (rows ?? []).filter((r) =>
      (r.other?.shown_name ?? '').toLowerCase().includes(q),
    );
  }, [rows, query]);

  // جسم القايمة (هيدر + بحث + صفوف) — بيتشارك بين عرض الموبايل
  // (جوه Screen) وعرض الديسكتوب (عمود القايمة في الـ master-detail).
  const listBody = (
    <>
      {/* هيدر زجاجي زي الصورة المرجعية: بيت + DARKLINK + بحث + ⋮ */}
      <View style={styles.headerPill}>
        <BlurView
          intensity={resolved === 'light' ? 20 : 32}
          tint={resolved === 'light' ? 'light' : 'dark'}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <TouchableOpacity onPress={() => router.push('/(tabs)/home')} hitSlop={8}>
          <Ionicons name="home-outline" size={22} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Logo size={18} />
        </View>
        <TouchableOpacity onPress={() => router.push('/(tabs)/discover')} hitSlop={8}>
          <Ionicons name="search-outline" size={22} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity onPress={onMenu} hitSlop={8}>
          <Ionicons name="ellipsis-vertical" size={22} color={colors.text} />
        </TouchableOpacity>
      </View>
      {/* بحث في المحادثات */}
      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t('discover.searchPlaceholder')}
          placeholderTextColor={colors.faint}
          returnKeyType="search"
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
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
          rows === null ? (
            <SkeletonList rows={6} />
          ) : (
            <Text style={styles.empty}>
              {query ? 'لا توجد نتائج مطابقة' : t('chats.empty')}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <Swipeable
            friction={2}
            leftThreshold={40}
            rightThreshold={40}
            overshootLeft={false}
            overshootRight={false}
            // سرعة السحب بتتقاس في SwipeAction (ووركلت): السحبة السريعة
            // من صف مقفول بتقلب التبويب عند الإفلات، والبطيئة بتفتح الصف
            onSwipeableOpenStartDrag={() => {
              closeOtherRows(chatRowKey(item));
              resetSwipeGesture(chatRowKey(item), true);
            }}
            onSwipeableCloseStartDrag={() => {
              closeOtherRows(chatRowKey(item));
              resetSwipeGesture(chatRowKey(item), false);
            }}
            onSwipeableWillOpen={(direction) => {
              const key = chatRowKey(item);
              const v = getSwipeVelocity(key);
              // الإفلات: الصباع اترفع فالقياس يقف (حركة النابض مش سرعة سحب)
              v.dragging.value = false;
              if (v.fired.value && openedFromClosed.current.get(key)) {
                // سحبة سريعة من صف مقفول — دي سحبة تبويب مش فتح صف:
                // انقّل ومتفتحش الصف ولا تطلع نافذة التأكيد
                v.fired.value = false;
                requestTabSwipe('chats', v.lastDirection.value);
                return;
              }
              // سحبة تبويب لسه قافلة الصفوف — متطلعش نافذة التأكيد
              // فوق التبويب الجديد لو الـ willOpen اتنفذ بعد التنقّل
              const suppressed =
                Date.now() < suppressRowConfirmUntilRef.current;
              openRowRef.current = { key, at: Date.now() };
              closeOtherRows(key);
              if (!suppressed) handleSwipeWillOpen(item, direction);
            }}
            onSwipeableClose={() => {
              const key = chatRowKey(item);
              const v = getSwipeVelocity(key);
              v.dragging.value = false;
              const wasFromClosed = openedFromClosed.current.get(key);
              if (openRowRef.current?.key === key) openRowRef.current = null;
              handleSwipeClose(item);
              // سحبة سريعة من صف مقفول رجعت للراحة من غير ما تفتح
              // الصف (موصلتش للحد) — انقّل التبويب
              if (v.fired.value && wasFromClosed) {
                v.fired.value = false;
                requestTabSwipe('chats', v.lastDirection.value);
              }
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
                velocity={getSwipeVelocity(chatRowKey(item))}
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
                velocity={getSwipeVelocity(chatRowKey(item))}
              />
            )}>
      <Pressable
        style={({ pressed }) => [
          styles.row,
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
        onPress={() => void openRow(item)}>
        {/* صف إزاز: البلور تحت والمحتوى فوقه — من غير elevation
            (الـ elevation مع خلفية شفافة بيرسم مستطيل معتم على أندرويد).
            زراير السحب اللي ورا الصف مخفية عند الراحة (opacity = progress)
            فمبتظهرش من خلال الإزاز. */}
        <BlurView
          intensity={resolved === 'light' ? 20 : 32}
          tint={resolved === 'light' ? 'light' : 'dark'}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View style={{ alignItems: 'flex-end', gap: 5 }}>
          <Text style={styles.time}>{item.time}</Text>
          {item.unread > 0 ? (
            <LinearGradient
              colors={[...gradients.primary]}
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
            {item.scope === 'ghost' ? ' 🕶' : ''}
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
  /** هيدر زجاجي مستدير زي الصورة المرجعية */
  headerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginVertical: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.glassBorderStrong,
    backgroundColor: colors.tabBar,
    overflow: 'hidden',
  },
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
    paddingHorizontal: spacing.md,
    marginVertical: 6,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.glassBorderStrong,
    // إزاز خفيف — البلور نفسه عنصر BlurView جوه الصف. آمن دلوقتي
    // لأن زراير السحب مخفية عند الراحة (opacity = progress) فمش
    // بتبان من خلال الصف؛ ومفيش elevation (بيرسم مستطيل معتم).
    backgroundColor: colors.glass,
    overflow: 'hidden',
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
