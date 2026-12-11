import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Animated as RNAnimated,
  BackHandler,
  FlatList,
  I18nManager,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type TextInputInstance,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import Swipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  makeMutable,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { Logo, NeonButton, Screen } from '../../components/ui';
import ChatScreen from '../chat/[id]';
import { SkeletonList } from '../../components/Skeleton';
import { Chip } from '../../components/Chip';
import { ActionBar, type ActionBarAction } from '../../components/ActionBar';
import { AvatarPreview } from '../../components/AvatarPreview';
import {
  ChatRow,
  chatRowKey,
  type ChatRowData,
} from '../../components/ChatRow';
import {
  registerOpenRowCloser,
  requestTabSwipe,
} from '../../lib/tabSwipeLock';
import { onTabReselect } from '../../lib/tabEvents';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { PublicProfile } from '../../lib/types';
import {
  fetchConversations,
  fetchLastMessage,
  fetchUnreadCount,
  getOrCreateConversation,
  hideConversation,
  toggleConversationFlag,
} from '../../services/chat';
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
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
/** عرض زر إجراء السحب الواحد — لازم يطابق styles.actionBtn */
const ACTION_WIDTH = 84;
/** ارتفاع الشريط العلوي العائم (عنوان + بحث) — الانكماش بيخفيه كله */
const TOP_BAR_HEIGHT = 112;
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
 * أزرار الشمال، والسحب شمال يكشف أزرار اليمين — فزرار الكتم على
 * الشمال (renderLeftActions) وزرار الحذف على اليمين (renderRightActions).
 * في العربي (RTL) الاتجاهين بيتعكسوا: الكتم على اليمين والحذف على الشمال
 * (شوف isRTL في renderLeftActions وhandleSwipeWillOpen).
 * «أرشفة» بالمعنى الحرفي مفيش ليها خدمة — الحذف/الإخفاء هو اللي
 * بيشيل المحادثة من القايمة؛ و«تعليم كمقروء» مفيش ليها خدمة برضه
 * (مفيش mark-as-unread في services/chat) فمش موجودة هنا.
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
  kind: 'hide' | 'mute';
  item: ChatRowData;
  styles: ReturnType<typeof makeStyles>;
  colors: ThemeColors;
  onPress: (item: ChatRowData) => void;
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
        style={[styles.actionBtn, { backgroundColor: isHide ? colors.dangerSoft : colors.accent }]}
        onPress={() => onPress(item)}>
        <Ionicons
          name={
            isHide
              ? 'trash-outline'
              : item.muted
                ? 'volume-high-outline'
                : 'volume-off-outline'
          }
          size={22}
          color={colors.onPrimary}
        />
        <Text style={styles.actionLabel}>
          {isHide ? t('chats.hide') : item.muted ? t('chats.unmute') : t('chats.mute')}
        </Text>
      </TouchableOpacity>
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
  const [rows, setRows] = useState<ChatRowData[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  /** فلتر القايمة: الكل / غير المقروءة. «المجموعات» مخفي عمدًا —
   *  المحادثات 1:1 بس (user_a/user_b) ومفيش حقل يميّز المجموعات
   *  في البيانات، فالشريحة كانت هتبقى مكسورة. */
  const [chatFilter, setChatFilter] = useState<'all' | 'unread'>('all');
  /** الشريط العلوي العائم (موبايل): بينكمش مع السحب لتحت وبيرجع مع
   *  السحب لفوق — نفس نمط الرئيسية/اكتشف (diffClamp على ارتفاع الشريط). */
  const [scrollY] = useState(() => new RNAnimated.Value(0));
  const headerTranslate = useMemo(
    () => RNAnimated.multiply(RNAnimated.diffClamp(scrollY, 0, TOP_BAR_HEIGHT), -1),
    [scrollY],
  );
  const listRef = useRef<FlatList | null>(null);
  /** البحث الموسّع في مكانه: الكيبورد مفتوح والنتايج بتبدّل القايمة */
  const [searchActive, setSearchActive] = useState(false);
  const searchInputRef = useRef<TextInputInstance | null>(null);
  /** وضع التحديد (نموذج واتساب): ضغطة مطوّلة على صف بتدخّله */
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectionMode = selectedIds.length > 0;
  /** معاينة أفاتار (ضغطة مطوّلة على الصورة) — مراسلة / عرض الملف */
  const [previewRow, setPreviewRow] = useState<ChatRowData | null>(null);
  /** كاش أولي + خنق إعادة الجلب (60 ثانية) — نفس نمط home. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  /** مرآة الصفوف الحالية — تحديث الرقم بيقراها من غير ما يغيّر
   *  هوية الكولباك ويعيد تشغيل تأثير التركيز. */
  const rowsRef = useRef<ChatRowData[] | null>(null);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  const cacheKey = me ? `tabcache:chats:${me.id}` : null;

  // استرجاع الكاش: الصفوف المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!me || !cacheKey) return;
    let live = true;
    readTabCache<ChatRowData[]>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setRows(
        c.data.map((r) => ({
          ...r,
          otherId: r.otherId ?? r.other?.id ?? '',
          sortTime: r.sortTime ?? '',
          // الكاش القديم (قبل إعادة التصميم) مفيهوش حقول علامات القراءة
          lastReadAt: r.lastReadAt ?? null,
          lastDeliveredAt: r.lastDeliveredAt ?? null,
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
  // الـ Pager في الـ _layout يناديه قبل أي تنقل.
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

  const load = useCallback(async (force = false) => {
    if (!me) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    const convs = await withTimeout(
      fetchConversations(me.id),
      ROW_FETCH_TIMEOUT_MS,
      'conversations',
    );
    // تجميع حسب الطرف التاني: صف واحد لكل زوج، بأحدث شات.
    const byPeer = new Map<string, typeof convs>();
    for (const c of convs) {
      const otherId = c.user_a === me.id ? c.user_b : c.user_a;
      const arr = byPeer.get(otherId) ?? [];
      arr.push(c);
      byPeer.set(otherId, arr);
    }
    const built: ChatRowData[] = [];
    for (const [otherId, threads] of byPeer) {
      const mine = threads.reduce((a, b) =>
        (a.last_message_at ?? '') >= (b.last_message_at ?? '') ? a : b,
      );
      const latestAny = mine;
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
      }
      const frozenName = !other
        ? ''
        : (other.display_name ?? other.shown_name);
      built.push({
        conversationId: mine?.id ?? null,
        otherId,
        other: other ? { ...other, shown_name: frozenName || other.shown_name } : null,
        avatar,
        preview: previewFor(last),
        time: last ? formatTimeAr(last.created_at) : '',
        sortTime: mine?.last_message_at ?? latestAny.last_message_at ?? '',
        unread,
        mine: !!last && isMyIdentityId(last.sender_id),
        pinned: mine ? (mine.pinned_for ?? []).some((x) => identityIds.includes(x)) : false,
        muted: mine ? (mine.muted_for ?? []).some((x) => identityIds.includes(x)) : false,
        // علامات القراءة من آخر رسالة نفسها (select * بيجيبها) —
        // من غير أي استعلام زيادة
        lastReadAt: last?.read_at ?? null,
        lastDeliveredAt:
          (last as unknown as { delivered_at?: string | null } | null)?.delivered_at ?? null,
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
  }, [me, activeIdentityId, identityIds, isMyIdentityId, previewFor, cacheKey]);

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

  /** فتح الشات — بينشئه لو مش موجود. */
  const openRow = async (item: ChatRowData) => {
    if (!me || !item.otherId) return;
    const cid = await getOrCreateConversation(item.otherId);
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

  const removeRow = (item: ChatRowData) => {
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
    item: ChatRowData,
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
    item: ChatRowData,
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

  const handleSwipeClose = (item: ChatRowData) => {
    const key = chatRowKey(item);
    confirmShown.current.delete(key);
    openedFromClosed.current.set(key, false);
    const handle = swipeHandles.current.get(key);
    if (handle) handle.peakDrag.value = 0;
  };

  /**
   * عند الإفلات بعد سحب كامل (من صف مقفول): جهة الحذف بتسأل نافذة
   * التأكيد المعتادة قبل التنفيذ — مفيش حذف من غير تأكيد؛ وجهة الكتم
   * بتنفذ على طول من غير تأكيد (قابلة للتراجع) وبتقفل الصف. السحب
   * القصير بيفتح الصف بس والتنفيذ بيكون بالدوسة على الزرار.
   * ملحوظة: السحب من صف مفتوح أصلًا مبيطلعش نافذة — المسافة المقاسة
   * وقتها بتبدأ من وضع الصف المفتوح فمش مقياس للسحبة الجديدة؛ في الحالة
   * دي الدوسة على الزرار هي طريق التنفيذ.
   */
  const handleSwipeWillOpen = (item: ChatRowData, direction: SwipeDirection) => {
    const key = chatRowKey(item);
    if (!openedFromClosed.current.get(key)) return;
    if (confirmShown.current.get(key)) return;
    const peak = swipeHandles.current.get(key)?.peakDrag.value ?? 0;
    if (peak < FULL_SWIPE_THRESHOLD) return;
    // اتجاه السحب بيتعكس مع الواجهة: في العربي جهة الحذف يمين
    // وجهة الكتم شمال (والعكس في الإنجليزي) — نفس منطق renderLeft/Right
    const isHideDir = isRTL
      ? direction === SwipeDirection.RIGHT
      : direction === SwipeDirection.LEFT;
    if (isHideDir) {
      confirmShown.current.set(key, true);
      const clearFlag = () => confirmShown.current.delete(key);
      const cancel = () => closeRow(key);
      onHide(item, { onCancel: cancel, onDone: clearFlag });
    } else {
      void onMuteSwipe(item);
    }
  };

  /** الكتم من زر السحب: تبديل + قفل الصف بعد التنفيذ */
  const onMuteSwipe = async (item: ChatRowData) => {
    await onToggleFlag(item, 'muted_for');
    closeRow(chatRowKey(item));
  };

  const onToggleFlag = async (
    item: ChatRowData,
    flag: 'pinned_for' | 'muted_for',
  ) => {
    // التثبيت/الكتم على شات موجود بس — صف جديد لسه متعملش
    if (!item.conversationId) return;
    // التثبيت بحد أقصى 3 محادثات (نموذج واتساب) — الرابعة بتترفض
    // برسالة بدل ما تتثبت في صمت
    if (flag === 'pinned_for' && !item.pinned) {
      const pinnedCount = (rowsRef.current ?? []).filter((r) => r.pinned).length;
      if (pinnedCount >= 3) {
        appAlert(t('chats.pinLimitTitle'), t('chats.pinLimit'));
        return;
      }
    }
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

  /** وضع التحديد (نموذج واتساب): الضغطة المطوّلة بتدخّله، والدوسة
   *  على الصفوف بتضيف/بتشيل، وX أو رجوع بيخرج منه. */
  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const toggleSelect = useCallback((item: ChatRowData) => {
    const key = chatRowKey(item);
    setSelectedIds((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }, []);

  const enterSelection = useCallback((item: ChatRowData) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    // أي صف مفتوح بالسحب بيتقفل قبل دخول وضع التحديد
    swipeHandles.current.forEach((handle) => handle.methods.close());
    setSelectedIds([chatRowKey(item)]);
  }, []);

  const selectedRows = useMemo(
    () => (rows ?? []).filter((r) => selectedIds.includes(chatRowKey(r))),
    [rows, selectedIds],
  );
  const allPinned =
    selectedRows.length > 0 && selectedRows.every((r) => r.pinned);
  const allMuted =
    selectedRows.length > 0 && selectedRows.every((r) => r.muted);

  /** تثبيت/إلغاء تثبيت المحدد — الكل أو مفيش (لو الكل مثبت يتفك،
   *  ولو فيه واحد مش مثبت يتثبت الكل)؛ مع احترام حد الـ 3 */
  const doSelectionPinToggle = async () => {
    if (selectedRows.length === 0) return;
    if (!allPinned) {
      const pinnedCount = (rows ?? []).filter((r) => r.pinned).length;
      const toPin = selectedRows.filter((r) => !r.pinned).length;
      if (pinnedCount + toPin > 3) {
        appAlert(t('chats.pinLimitTitle'), t('chats.pinLimit'));
        return;
      }
    }
    for (const r of selectedRows) {
      if (allPinned || !r.pinned) await onToggleFlag(r, 'pinned_for');
    }
    clearSelection();
  };

  /** كتم/إلغاء كتم المحدد — الكل أو مفيش */
  const doSelectionMuteToggle = async () => {
    for (const r of selectedRows) {
      if (r.muted !== !allMuted) await onToggleFlag(r, 'muted_for');
    }
    clearSelection();
  };

  /** حذف المحدد — نافذة تأكيد واحدة للكل (مش نافذة لكل صف) */
  const doSelectionHide = () => {
    if (selectedRows.length === 0) return;
    appAlert(t('chats.hide'), t('chats.hideConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          for (const r of selectedRows) {
            if (r.conversationId) {
              if (await hideConversation(r.conversationId)) removeRow(r);
            } else {
              removeRow(r);
            }
          }
          clearSelection();
        },
      },
    ]);
  };

  /** حظر المحدد — صف واحد بس (الحظر جماعي ملوش معنى) */
  const doSelectionBlock = () => {
    const first = selectedRows[0];
    if (!first) return;
    onBlock(first, { onDone: clearSelection });
  };

  const selectionActions: ActionBarAction[] = [
    {
      key: 'pin',
      icon: allPinned ? 'pin' : 'pin-outline',
      label: allPinned ? t('chats.unpin') : t('chats.pin'),
      onPress: () => void doSelectionPinToggle(),
    },
    {
      key: 'mute',
      icon: allMuted ? 'volume-high-outline' : 'volume-off-outline',
      label: allMuted ? t('chats.unmute') : t('chats.mute'),
      onPress: () => void doSelectionMuteToggle(),
    },
    {
      key: 'hide',
      icon: 'trash-outline',
      label: t('chats.hide'),
      danger: true,
      onPress: doSelectionHide,
    },
    {
      key: 'block',
      icon: 'ban-outline',
      label: t('userProfile.block'),
      danger: true,
      disabled: selectedRows.length !== 1,
      onPress: doSelectionBlock,
    },
  ];

  /** إلغاء البحث: الكيبورد بيتقفل والكلمة بتتمسح والقايمة الافتراضية بترجع */
  const cancelSearch = useCallback(() => {
    searchInputRef.current?.blur();
    setSearchActive(false);
    setQuery('');
  }, []);

  /** الضغط على تبويب المحادثات وهو نشط — رجوع لأول القايمة */
  useEffect(
    () =>
      onTabReselect('chats', () => {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }),
    [],
  );

  /** زر رجوع أندرويد: الأول بيخرج من وضع التحديد، وبعدين بيقفل البحث
   *  الموسّع، وبعدين السلوك الافتراضي */
  useEffect(() => {
    if (!selectionMode && !searchActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectionMode) {
        clearSelection();
        return true;
      }
      if (searchActive) {
        cancelSearch();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [selectionMode, searchActive, cancelSearch, clearSelection]);

  /** بحث بالاسم في المحادثات — الكتم هنا هو نفسه muted_for في القاعدة
   *  (بيتكتم من القائمة الطويلة أو من جوه الشات)، والـ 🔇 باينة جنب
   *  الاسم؛ الكتم ده هو اللي بيوقف إشعارات الدفع كمان (الخادم بيقرأه). */
  const unreadTotal = useMemo(
    () => (rows ?? []).reduce((sum, r) => sum + (r.unread ?? 0), 0),
    [rows],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows ?? [];
    if (chatFilter === 'unread') list = list.filter((r) => r.unread > 0);
    if (!q) return list;
    return list.filter((r) =>
      (r.other?.shown_name ?? '').toLowerCase().includes(q),
    );
  }, [rows, query, chatFilter]);

  // حقل البحث — حبة مملية مدوّرة (من غير حدود، زي الكومبوزر في الرئيسية)
  const searchField = (
    <View style={styles.searchBox}>
      <Ionicons name="search-outline" size={18} color={colors.muted} />
      <TextInput
        ref={searchInputRef}
        style={styles.searchInput}
        value={query}
        onChangeText={setQuery}
        onFocus={() => {
          setSearchActive(true);
          // الشريط يرجع يبان كامل أول ما البحث يتفتح
          scrollY.setValue(0);
        }}
        placeholder={t('discover.searchPlaceholder')}
        placeholderTextColor={colors.faint}
        returnKeyType="search"
      />
      {query ? (
        <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </TouchableOpacity>
      ) : null}
      {searchActive ? (
        <TouchableOpacity onPress={cancelSearch} hitSlop={8}>
          <Text style={styles.cancelText}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );

  // صف العنوان: عنوان كبير + إنشاء محادثة + ⋮
  const titleRow = (
    <View style={styles.titleRow}>
      <Text style={styles.title}>{t('chats.title')}</Text>
      <View style={{ flex: 1 }} />
      <TouchableOpacity
        onPress={() => router.push('/(tabs)/discover')}
        hitSlop={8}
        style={styles.iconBtn}
        accessibilityLabel={t('chats.newChat')}>
        <Ionicons name="create-outline" size={22} color={colors.text} />
      </TouchableOpacity>
      <TouchableOpacity onPress={onMenu} hitSlop={8} style={styles.iconBtn}>
        <Ionicons name="ellipsis-vertical" size={22} color={colors.text} />
      </TouchableOpacity>
    </View>
  );

  // شرايح الفلتر — النشطة لافندر؛ «المجموعات» مخفية (شوف chatFilter)
  const chipsContent = (
    <View style={styles.chipsRow}>
      <Chip
        label={t('timeline.filterAll')}
        active={chatFilter === 'all'}
        onPress={() => setChatFilter('all')}
      />
      <Chip
        label={`${t('chats.filterUnread')}${unreadTotal > 0 ? ` (${unreadTotal})` : ''}`}
        active={chatFilter === 'unread'}
        onPress={() => setChatFilter('unread')}
      />
    </View>
  );

  // الشريط العلوي العائم على الموبايل (عنوان + بحث) — بينكمش مع السحب
  // لتحت وبيرجع مع السحب لفوق، وبيتبدّل بشريط التحديد في وضع التحديد.
  // وبيفضل ظاهر كامل والبحث مفتوح (translateY = 0) عشان الحقل
  // ميختفيش والكيبورد مفتوح.
  const topBar = selectionMode ? (
    <View style={styles.selectionBarWrap}>
      <ActionBar
        count={selectedIds.length}
        countLabel={t('chats.selectedCount')}
        actions={selectionActions}
        onClose={clearSelection}
      />
    </View>
  ) : (
    <RNAnimated.View
      style={[styles.topBarWrap, { transform: [{ translateY: searchActive ? 0 : headerTranslate }] }]}>
      <BlurView
        intensity={resolved === 'light' ? 70 : 80}
        tint={resolved === 'light' ? 'light' : 'dark'}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.topBarInner}>
        {titleRow}
        {searchField}
      </View>
    </RNAnimated.View>
  );

  // جسم القايمة (هيدر + بحث + صفوف) — بيتشارك بين عرض الموبايل
  // (جوه Screen) وعرض الديسكتوب (عمود القايمة في الـ master-detail).
  // على الموبايل الشريط العلوي عائم وبينكمش، والشرايح في هيدر القايمة
  // (بتسكرول مع المحتوى)؛ على الويب الهيدر كله في مكانه الطبيعي.
  const listBody = (
    <>
      {Platform.OS === 'web' ? (
        <View style={styles.webHeader}>
          {titleRow}
          {searchField}
          {chipsContent}
        </View>
      ) : (
        topBar
      )}
      <RNAnimated.FlatList
        ref={listRef}
        data={filtered}
        keyExtractor={(r) => chatRowKey(r)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.accent]}
            tintColor={colors.accent}
          />
        }
        // مساحة سفلية على الويب بس: الشريط السفلي position:fixed فوق
        // المحتوى، ومن غيرها آخر الصفوف بتقعد تحته. على الديسكتوب
        // الشريط السفلي مخفي أصلًا فمفيش حاجة تحتها. والمساحة العلوية
        // على الموبايل بتعدّي الشريط العائم (112) أو شريط التحديد (56).
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop:
            Platform.OS === 'web' ? 0 : selectionMode ? 64 : TOP_BAR_HEIGHT + spacing.sm,
          paddingBottom: isDesktopWeb ? 0 : Platform.OS === 'web' ? 86 : 0,
        }}
        ListHeaderComponent={
          Platform.OS === 'web' ? undefined : (
            <View style={styles.listHeader}>{chipsContent}</View>
          )
        }
        onScroll={RNAnimated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        scrollEventThrottle={16}
        ListEmptyComponent={
          rows === null ? (
            <SkeletonList rows={6} />
          ) : (
            <View style={styles.emptyWrap}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  name="chatbubbles-outline"
                  size={44}
                  color={colors.primaryBright}
                />
              </View>
              <Text style={styles.empty}>
                {query ? t('chats.noResults') : t('chats.empty')}
              </Text>
              {query ? null : (
                <NeonButton
                  title={t('chats.findPeople')}
                  icon="compass-outline"
                  onPress={() => router.push('/(tabs)/discover')}
                />
              )}
            </View>
          )
        }
        renderItem={({ item }) => (
          <Swipeable
            friction={2}
            leftThreshold={40}
            rightThreshold={40}
            overshootLeft={false}
            overshootRight={false}
            enabled={!selectionMode}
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
                kind={isRTL ? 'hide' : 'mute'}
                item={item}
                styles={styles}
                colors={colors}
                onPress={isRTL ? onHide : onMuteSwipe}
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
                kind={isRTL ? 'mute' : 'hide'}
                item={item}
                styles={styles}
                colors={colors}
                onPress={isRTL ? onMuteSwipe : onHide}
                handles={swipeHandles}
                mirror={getDragProgress(chatRowKey(item))}
                velocity={getSwipeVelocity(chatRowKey(item))}
              />
            )}>
            <ChatRow
              item={item}
              selected={selectedIds.includes(chatRowKey(item))}
              desktopSelected={isDesktopWeb && selectedId === item.conversationId}
              hovered={hoveredId === chatRowKey(item) && Platform.OS === 'web'}
              dragProgress={getDragProgress(chatRowKey(item))}
              onPress={() => {
                if (selectionMode) toggleSelect(item);
                else void openRow(item);
              }}
              onLongPress={() => {
                if (selectionMode) toggleSelect(item);
                else enterSelection(item);
              }}
              onAvatarLongPress={
                isDesktopWeb ? undefined : () => setPreviewRow(item)
              }
              onHoverIn={() => setHoveredId(chatRowKey(item))}
              onHoverOut={() =>
                setHoveredId((cur) => (cur === chatRowKey(item) ? null : cur))
              }
            />
          </Swipeable>
        )}
      />
      <AvatarPreview
        visible={previewRow !== null}
        onClose={() => setPreviewRow(null)}
        name={previewRow?.other?.shown_name}
        avatarUrl={previewRow?.avatar}
        userId={previewRow?.otherId ?? ''}
      />
    </>
  );

  // ويب ديسكتوب: القايمة والشات جنب بعض — الشات بيتفتح في الجزء
  // التاني بدل الدفع بملء الشاشة (key بيعيد بناء الشات مع كل محادثة
  // زي ما بيحصل في التنقل بالمسار بالظبط).
  if (isDesktopWeb) {
    return (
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
    );
  }

  return (
    <Screen style={Platform.OS === 'web' ? { height: winH } : undefined}>{listBody}</Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** الشريط العلوي العائم على الموبايل (عنوان + بحث) — 112px */
  topBarWrap: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: TOP_BAR_HEIGHT,
    zIndex: 10,
  },
  /** شريط التحديد العائم — 56px (نفس ارتفاع الـ ActionBar) */
  selectionBarWrap: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 56,
    zIndex: 10,
  },
  topBarInner: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** هيدر الويب في مكانه الطبيعي (عنوان + بحث + شرايح) */
  webHeader: {
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  /** حقل البحث — حبة مملية مدوّرة من غير حدود (زي الكومبوزر) */
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    height: 44,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
    paddingVertical: 0,
  },
  cancelText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
    fontFamily: fonts.family.arabic,
  },
  /** شرايح فلتر القايمة */
  chipsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  /** هيدر القايمة على الموبايل (الشرايح بتسكرول مع المحتوى) */
  listHeader: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  emptyWrap: {
    alignItems: 'center',
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  emptyIcon: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
    fontFamily: fonts.family.arabic,
    lineHeight: 24,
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
    color: colors.onPrimary,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
});
