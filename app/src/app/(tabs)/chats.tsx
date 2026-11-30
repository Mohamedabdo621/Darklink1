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
import { setTabSwipeLocked } from '../../lib/tabSwipeLock';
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
import { fonts, gradients, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
interface ChatRow {
  conversationId: string;
  /** نطاق المحادثة — نفس الزوج ممكن يكون عنده صفين بنطاقين مختلفين */
  scope: 'public' | 'anonymous';
  other: PublicProfile | null;
  avatar: string | null;
  preview: string;
  time: string;
  unread: number;
  mine: boolean;
  pinned: boolean;
  muted: boolean;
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
    map.set(item.conversationId, { peakDrag, methods });
    return () => {
      if (map.get(item.conversationId)?.peakDrag === peakDrag) {
        map.delete(item.conversationId);
      }
    };
  }, [handles, item.conversationId, methods, peakDrag]);
  const isHide = kind === 'hide';
  return (
    <Animated.View style={[styles.actions, fade]}>
      <TouchableOpacity
        style={[styles.actionBtn, { backgroundColor: isHide ? colors.dangerSoft : colors.primary }]}
        onPress={() => onPress(item)}>
        <Ionicons
          name={isHide ? 'trash-outline' : 'ban-outline'}
          size={22}
          color={colors.white}
        />
        <Text style={styles.actionLabel}>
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
  /** كاش أولي + خنق إعادة الجلب (60 ثانية) — نفس نمط home. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const cacheKey = me ? `tabcache:chats:${me.id}` : null;

  // استرجاع الكاش: الصفوف المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!me || !cacheKey) return;
    let live = true;
    readTabCache<ChatRow[]>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      // كاش قديم من قبل نطاق المحادثات ممكن ميكونش فيه scope
      setRows(c.data.map((r) => ({ ...r, scope: r.scope ?? 'public' })));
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

  const load = useCallback(async (force = false) => {
    if (!me) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    try {
    const convs = await fetchConversations(me.id);
    const built: ChatRow[] = [];
    for (const c of convs) {
      const otherId = c.user_a === me.id ? c.user_b : c.user_a;
      const [other, last, unread] = await Promise.all([
        fetchPublicProfile(otherId),
        fetchLastMessage(c.id),
        fetchUnreadCount(c.id, me.id),
      ]);
      // الاسم مثبّت على نطاق المحادثة: get_public_profile بيرجع display_name
      // و anonymous_alias، فبنحسب الاسم المثبّت هنا مرة واحدة وكل العرض
      // (الصف، البحث، التنبيهات) بيستخدمه. محادثة anonymous بتظهر الـ alias
      // حتى لو الطرف بقى public بعد إنشائها.
      const frozenName = !other
        ? ''
        : c.scope === 'anonymous'
          ? (other.anonymous_alias ?? other.shown_name)
          : (other.display_name ?? other.shown_name);
      built.push({
        conversationId: c.id,
        scope: c.scope ?? 'public',
        other: other ? { ...other, shown_name: frozenName || other.shown_name } : null,
        avatar: other ? await avatarSignedUrl(other.avatar_url) : null,
        preview: previewFor(last),
        time: last ? formatTimeAr(last.created_at) : '',
        unread,
        mine: last?.sender_id === me.id,
        pinned: (c.pinned_for ?? []).includes(me.id),
        muted: (c.muted_for ?? []).includes(me.id),
      });
    }
    // المثبتة أولًا مع الحفاظ على ترتيب آخر رسالة داخل كل مجموعة
    built.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    setRows(built);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) await writeTabCache(cacheKey, built);
    } finally {
      loadingRef.current = false;
    }
  }, [me, previewFor, cacheKey]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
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
    await load(true);
    setRefreshing(false);
  };

  const removeRow = (conversationId: string) => {
    // الصف اتشال (حذف/حظر) — فك قفل سحب التبويبات لو كان معلّق
    setTabSwipeLocked(false);
    setRows((prev) => {
      const next = (prev ?? []).filter((r) => r.conversationId !== conversationId);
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
          if (await hideConversation(item.conversationId)) {
            removeRow(item.conversationId);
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
            await hideConversation(item.conversationId);
            removeRow(item.conversationId);
            appAlert(t('chats.blockedUser'));
          }
        },
      },
    ]);
  };

  // بداية سحبة جديدة = حالة جديدة: تصفير أقصى مسافة + إلغاء علامة التأكيد.
  const resetSwipeGesture = (conversationId: string, fromClosed: boolean) => {
    const handle = swipeHandles.current.get(conversationId);
    if (handle) handle.peakDrag.value = 0;
    confirmShown.current.delete(conversationId);
    openedFromClosed.current.set(conversationId, fromClosed);
  };

  const closeRow = (conversationId: string) => {
    swipeHandles.current.get(conversationId)?.methods.close();
  };

  const handleSwipeClose = (item: ChatRow) => {
    confirmShown.current.delete(item.conversationId);
    openedFromClosed.current.set(item.conversationId, false);
    const handle = swipeHandles.current.get(item.conversationId);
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
    if (!openedFromClosed.current.get(item.conversationId)) return;
    if (confirmShown.current.get(item.conversationId)) return;
    const peak = swipeHandles.current.get(item.conversationId)?.peakDrag.value ?? 0;
    if (peak < FULL_SWIPE_THRESHOLD) return;
    confirmShown.current.set(item.conversationId, true);
    const clearFlag = () => confirmShown.current.delete(item.conversationId);
    const cancel = () => closeRow(item.conversationId);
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
    if (await toggleConversationFlag(item.conversationId, flag)) {
      setRows((prev) => {
        const next = (prev ?? []).map((r) =>
          r.conversationId === item.conversationId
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
        keyExtractor={(r) => r.conversationId}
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
            onSwipeableOpenStartDrag={() => {
              resetSwipeGesture(item.conversationId, true);
              setTabSwipeLocked(true);
            }}
            onSwipeableCloseStartDrag={() => {
              resetSwipeGesture(item.conversationId, false);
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
                mirror={getDragProgress(item.conversationId)}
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
                mirror={getDragProgress(item.conversationId)}
              />
            )}>
      <Pressable
        style={({ pressed }) => [
          styles.row,
          // على الديسكتوب: الصف المختار باين، والـ hover بيفتّح الصف (ويب بس)
          isDesktopWeb && selectedId === item.conversationId && styles.rowSelected,
          hoveredId === item.conversationId && Platform.OS === 'web' && styles.rowHover,
          pressed && { opacity: 0.75 },
        ]}
        onHoverIn={() => setHoveredId(item.conversationId)}
        onHoverOut={() =>
          setHoveredId((cur) => (cur === item.conversationId ? null : cur))
        }
        onLongPress={() => onRowLongPress(item)}
        onPress={() => {
          if (isDesktopWeb) setSelectedId(item.conversationId);
          else
            router.push({ pathname: '/chat/[id]', params: { id: item.conversationId } });
        }}>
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
        <RowChevron progress={getDragProgress(item.conversationId)} color={colors.muted} />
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
  badgeText: { color: colors.white, fontSize: fonts.sizes.xs, fontWeight: '700' },
});
