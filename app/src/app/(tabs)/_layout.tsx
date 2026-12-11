import React, { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, usePathname } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import PagerView from 'react-native-pager-view';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, gradients, radius, spacing } from '../../theme';
import {
  closeOpenRows,
  isTabSwipeLocked,
  registerTabSwipeGo,
} from '../../lib/tabSwipeLock';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
} from 'react-native-reanimated';
import {
  setTabBarHeight,
  showTabBar,
  tabBarHeightSV,
  tabBarVisibleSV,
} from '../../lib/tabBarVisibility';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import type { ThemeColors } from '../../theme';
import HomeScreen from './home';
import DiscoverScreen from './discover';
import ChatsScreen from './chats';
import ProfileScreen from './profile';

// 4 تبويبات (المجتمع اتدمج في الرئيسية — item 25): الترتيب RTL
// (البند 12) والرئيسية في أقصى اليمين دايمًا زي فيسبوك.
const TABS = [
  { name: 'home', href: '/(tabs)/home', icon: 'home-outline', iconFocused: 'home', labelKey: 'tabs.home' },
  { name: 'discover', href: '/(tabs)/discover', icon: 'compass-outline', iconFocused: 'compass', labelKey: 'tabs.discover' },
  { name: 'chats', href: '/(tabs)/chats', icon: 'chatbubbles-outline', iconFocused: 'chatbubbles', labelKey: 'tabs.chats' },
  { name: 'profile', href: '/(tabs)/profile', icon: 'person-outline', iconFocused: 'person', labelKey: 'tabs.profile' },
] as const;
const TAB_NAMES = TABS.map((t) => t.name);

// قفل سحب الـ Pager — على مستوى الموديول عشان أي شاشة تقدر تقفله
// (عارض الستوري، الشات، كاروسيل الصور) وهو مفتوح:
//   setPagerSwipeLocked(true) عند الفتح، و(false) عند القفل.
// شاشات الوكيلين G/D بتناديه؛ الـ _layout بيسمع التغيير وبيحدّث
// scrollEnabled. كاروسيل PostCard بيستخدم القفل القديم
// (setTabSwipeLocked) — الـ layout بيزامنه بفحص دوري خفيف (شوف أدناه).
const pagerLockListeners = new Set<(locked: boolean) => void>();
let pagerSwipeLocked = false;
export function setPagerSwipeLocked(locked: boolean) {
  if (pagerSwipeLocked === locked) return;
  pagerSwipeLocked = locked;
  pagerLockListeners.forEach((fn) => fn(locked));
}
export function isPagerSwipeLocked() {
  return pagerSwipeLocked;
}

const TabButton = forwardRef<
  any,
  TabTriggerSlotProps & { icon: string; iconFocused: string; label: string; badge?: number }
>(function TabButton({ icon, iconFocused, label, badge, isFocused, ...props }, ref) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      ref={ref}
      {...props}
      onPress={(e) => {
        Haptics.selectionAsync().catch(() => {});
        props.onPress?.(e);
      }}
      style={styles.tab}>
      <View style={styles.iconWrap}>
        {isFocused ? (
          <LinearGradient
            colors={
              [...gradients.primary]
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.activeIcon}>
            <Ionicons name={iconFocused as never} size={22} color={colors.onPrimary} />
          </LinearGradient>
        ) : (
          <Ionicons name={icon as never} size={24} color={colors.muted} />
        )}
        {badge != null && badge > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[
          styles.label,
          { color: isFocused ? colors.primaryBright : colors.muted },
        ]}>
        {label}
      </Text>
    </Pressable>
  );
});

export default function TabsLayout() {
  const { colors, resolved } = useTheme();
  const { t } = useTranslation();
  const { session, profile, loading, profileError, suspended, refreshProfile, signOut } =
    useAuth();
  // شارة عدد الرسايل غير المقروءة على تبويب المحادثات — بتظهر وانت في
  // أي تبويب تاني، وبتختفي لما مفيش رسايل متقريتش.
  const unreadChats = useUnreadChatsTotal();
  // على الديسكتوب الشريط الجانبي (WebShell) بيحل محل شريط التبويبات
  // السفلي — فالشريط السفلي بيختفي على الويب العريض بس.
  const isDesktopWeb = useIsDesktopWeb();
  // مسافة أمان سفلية على الموبايل — الشريط كان قاعد على حافة الشاشة
  // وبيتداخل مع شريط إيماءات أندرويد.
  const insets = useSafeAreaInsets();
  const styles = useMemo(
    () => makeStyles(colors, Platform.OS === 'web' ? 0 : insets.bottom),
    [colors, insets.bottom],
  );
  // تاريخ الميلاد المحفوظ محليًا من آخر جلب ناجح — احتياطي للبوابة
  // (نفس المنطق في src/app/index.tsx): لو الجلب الحالي فشل/اتأخر
  // والنسخة المحفوظة فيها تاريخ ميلاد، مفيش تحويل لصفحة إكمال البيانات.
  const [cachedBirthdate, setCachedBirthdate] = useState<string | null>(null);
  const [cacheReady, setCacheReady] = useState(false);

  useEffect(() => {
    let live = true;
    getCachedProfile().then((p) => {
      if (!live) return;
      setCachedBirthdate(p?.birthdate ?? null);
      setCacheReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  // --- Pager (موبايل — items 22 + 28) ---
  const isWeb = Platform.OS === 'web';
  const pathname = usePathname();
  const routeIndex = useMemo(() => {
    const seg = pathname.split('/').filter(Boolean).pop() ?? 'home';
    const i = TAB_NAMES.indexOf(seg as (typeof TAB_NAMES)[number]);
    return i >= 0 ? i : 0;
  }, [pathname]);
  const pagerRef = useRef<PagerView>(null);
  const [activeIndex, setActiveIndex] = useState(routeIndex);
  const pagerIndexRef = useRef(routeIndex);
  const activeIndexRef = useRef(routeIndex);
  /** تنقّل بالدوسة لسه بيتحرك — مزامنة المسار متتدخلش لحد ما يخلص */
  const pendingIndexRef = useRef<number | null>(null);
  /** قفل السحب: من setPagerSwipeLocked + مزامنة القفل القديم */
  const [pagerLocked, setPagerLocked] = useState(false);
  const [carouselLocked, setCarouselLocked] = useState(false);

  // البند 107: الشريط السفلي بيختفي مع النزول ويرجع مع الطلوع (زي فيسبوك).
  // translateY بيتأنمّ على خيط الـ UI؛ وpointerEvents حالة React لأنها
  // مبتتأنمّش بالستايل — بتتحدّث بس لما القيمة تستقر على 0 أو 1.
  const [barHidden, setBarHidden] = useState(false);
  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - tabBarVisibleSV.value) * tabBarHeightSV.value }],
  }));
  useAnimatedReaction(
    () => tabBarVisibleSV.value,
    (v) => {
      if (v === 0) runOnJS(setBarHidden)(true);
      else if (v === 1) runOnJS(setBarHidden)(false);
    },
  );

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    const fn = (locked: boolean) => setPagerLocked(locked);
    pagerLockListeners.add(fn);
    return () => {
      pagerLockListeners.delete(fn);
    };
  }, []);

  // جسر القفل القديم (كاروسيل PostCard بيستدعي setTabSwipeLocked):
  // مفيش اشتراك فيه، ففحص خفيف كل 300ms — السحبة بتطوّل أكتر من كده.
  useEffect(() => {
    if (isWeb) return;
    const id = setInterval(() => {
      setCarouselLocked((prev) => {
        const now = isTabSwipeLocked();
        return now === prev ? prev : now;
      });
    }, 300);
    return () => clearInterval(id);
  }, [isWeb]);

  const goToTab = useCallback((i: number) => {
    const next = Math.max(0, Math.min(TABS.length - 1, i));
    if (isTabSwipeLocked()) return;
    // صف شات مفتوح مستقر: السحبة دي تقفله بس، متقلبش التبويب
    if (closeOpenRows()) return;
    // البند 107: تبديل التبويب بالدوسة بيرجّع الشريط لو كان مخفي
    showTabBar();
    pendingIndexRef.current = next;
    // البند 10: اللون النشط يتغير فوراً مع الدوسة — مش لما تستقر الصفحة
    setActiveIndex(next);
    pagerRef.current?.setPage(next);
    setTimeout(() => {
      if (pendingIndexRef.current === next) pendingIndexRef.current = null;
    }, 800);
  }, []);

  // سحبة سريعة على صف شات بتنادي requestTabSwipe — سجّل go() بتاع
  // الـ Pager لكل تبويب (بدل TabSwipe اللي اتشال من الشاشات).
  useEffect(() => {
    if (isWeb) return;
    TAB_NAMES.forEach((name) => {
      registerTabSwipeGo(name, (dir: 1 | -1) => {
        goToTab(activeIndexRef.current + dir);
      });
    });
  }, [isWeb, goToTab]);

  // مزامنة المسار → الـ Pager (ديب لينك / شريط جانبي / router.push):
  // بس لما المسار يختلف عن الصفحة المستقرة ومفيش تنقّل بالدوسة شغال.
  useEffect(() => {
    if (isWeb) return;
    if (routeIndex === pagerIndexRef.current) return;
    if (pendingIndexRef.current != null) return;
    pagerRef.current?.setPageWithoutAnimation(routeIndex);
    pagerIndexRef.current = routeIndex;
    setActiveIndex(routeIndex);
    // البند 107: تبديل التبويب برمجياً (ديب لينك) بيرجّع الشريط برضه
    showTabBar();
  }, [routeIndex, isWeb]);

  // الحالة النشطة للشريط (البند 10): عند الدوسة بتتغير فوراً في
  // goToTab؛ وعند السحبة بتتغير عند نص الطريق (onPageScroll فوق 0.5)
  // وبتتأكد عند الاستقرار في onPageSelected — وبترجع لو السحبة اتلغت.
  const onPageScroll = useCallback((e: { nativeEvent: { position: number; offset: number } }) => {
    const { position, offset } = e.nativeEvent;
    if (pendingIndexRef.current != null) return;
    const preview = offset > 0.5 ? position + 1 : position;
    const clamped = Math.max(0, Math.min(TABS.length - 1, preview));
    if (clamped !== activeIndexRef.current) setActiveIndex(clamped);
  }, []);

  const onPageSelected = useCallback((e: { nativeEvent: { position: number } }) => {
    const pos = e.nativeEvent.position;
    pagerIndexRef.current = pos;
    pendingIndexRef.current = null;
    setActiveIndex(pos);
    // البند 107: تبديل التبويب بالسحبة بيرجّع الشريط لو كان مخفي
    showTabBar();
    // الـ Pager نفسه هو الملاح — السحبة/الدوسة مبتغيّرش المسار.
    // router.replace(href) هنا كان بيعمل Stack replace بأنيميشن
    // slide_from_right، فكل سحبة كانت بتعيد تركيب كل شاشات
    // التبويبات (الصفحة المزاحة/المقطوعة + الإطار الأسود الفاضي
    // + الشريط اللي باين بيلف في تسجيل vc10).
  }, []);

  // الجلب فشل (شبكة/قاعدة) — شاشة إعادة محاولة بدل التحويل لصفحة
  // إكمال البيانات (بتغطي كمان الدخول من لينك تأكيد الإيميل).
  if (!loading && session && profileError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          paddingHorizontal: 24,
        }}>
        <Text
          style={{ color: colors.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
          تعذّر تحميل ملفك
        </Text>
        <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 }}>
          اتأكد من النت وحاول تاني
        </Text>
        <NeonButton title="حاول تاني" onPress={() => void refreshProfile()} />
        <Pressable onPress={() => void signOut()} style={{ paddingVertical: 12 }}>
          <Text style={{ color: colors.faint, fontSize: 14 }}>تسجيل خروج</Text>
        </Pressable>
      </View>
    );
  }
  // حساب موقوف من الإدارة — شاشة الإيقاف (قبل بوابة إكمال البيانات)
  if (!loading && session && suspended) {
    return <Redirect href="/suspended" />;
  }
  // ملفه ناقص تاريخ الميلاد → صفحة إكمال البيانات (بتغطي كمان الدخول من لينك تأكيد الإيميل)
  // — بس لما الجلب يكون نجح (profile موجود من غير birthdate، أو مفيش صف من غير خطأ)،
  // ولو النسخة المحفوظة محليًا فيها تاريخ ميلاد، مفيش تحويل أصلًا.
  if (!loading && cacheReady && session && !profile?.birthdate && !cachedBirthdate) {
    return <Redirect href="/complete-profile" />;
  }

  // الويب: PagerView ملهوش تنفيذ ويب — المسار القديم (Tabs + Slot)
  // زي ما هو، بس من غير تبويب المجتمع (اتدمج في الرئيسية).
  if (isWeb) {
    return (
      <View style={{ flex: 1, backgroundColor: 'transparent' }}>
        <Tabs>
          <TabSlot />
          {isDesktopWeb ? null : (
            <TabList style={styles.bar}>
              <BlurView
                intensity={resolved === 'light' ? 40 : 50}
                tint={resolved === 'light' ? 'light' : 'dark'}
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
              />
              {TABS.map((tab) => (
                <TabTrigger
                  key={tab.name}
                  name={tab.name}
                  href={tab.href}
                  asChild>
                  <TabButton
                    icon={tab.icon}
                    iconFocused={tab.iconFocused}
                    label={t(tab.labelKey)}
                    badge={tab.name === 'chats' ? unreadChats : 0}
                  />
                </TabTrigger>
              ))}
            </TabList>
          )}
        </Tabs>
      </View>
    );
  }

  // الموبايل: PagerView فيه الـ 4 شاشات + شريط سفلي مسطّح (items 22+28).
  // الشاشات بتتركّب مباشرة (مش Slot) — الـ Pager نفسه هو الملاح،
  // والمسار مبيتغيّرش مع السحبة/الدوسة (شوف onPageSelected)؛
  // المزامنة اتجاه واحد بس: ديب لينك / router.push لتبويب → الـ Pager
  // (مزامنة routeIndex أعلاه).
  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <PagerView
        ref={pagerRef}
        style={{ flex: 1 }}
        initialPage={routeIndex}
        offscreenPageLimit={3}
        overdrag={false}
        scrollEnabled={!pagerLocked && !carouselLocked}
        onPageSelected={onPageSelected}
        onPageScroll={onPageScroll}>
        <View key="home" style={{ flex: 1 }} collapsable={false}>
          <HomeScreen />
        </View>
        <View key="discover" style={{ flex: 1 }} collapsable={false}>
          <DiscoverScreen />
        </View>
        <View key="chats" style={{ flex: 1 }} collapsable={false}>
          <ChatsScreen />
        </View>
        <View key="profile" style={{ flex: 1 }} collapsable={false}>
          <ProfileScreen />
        </View>
      </PagerView>
      {isDesktopWeb ? null : (
        <Animated.View
          style={[styles.flatBar, barStyle]}
          pointerEvents={barHidden ? 'none' : 'auto'}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            tabBarHeightSV.value = h;
            setTabBarHeight(h);
          }}>
          {TABS.map((tab, i) => {
            const focused = activeIndex === i;
            return (
              <Pressable
                key={tab.name}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  goToTab(i);
                }}
                style={styles.flatTab}>
                <View style={styles.iconWrap}>
                  <Ionicons
                    name={(focused ? tab.iconFocused : tab.icon) as never}
                    size={24}
                    color={focused ? colors.primaryBright : colors.muted}
                  />
                  {tab.name === 'chats' && unreadChats > 0 ? (
                    <View style={styles.flatBadge}>
                      <Text style={styles.badgeText}>
                        {unreadChats > 99 ? '99+' : String(unreadChats)}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {focused ? (
                  <Text style={[styles.label, { color: colors.primaryBright }]}>
                    {t(tab.labelKey)}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </Animated.View>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomInset = 0) => StyleSheet.create({
  /** شريط زجاجي مستدير عايم — الويب بس (الموبايل بقى مسطّح) */
  bar: {
    flexDirection: 'row',
    // البند 12: RTL زي فيسبوك — الرئيسية في أقصى اليمين
    direction: 'rtl',
    backgroundColor: colors.tabBar,
    borderWidth: 1,
    borderColor: colors.glassBorderStrong,
    borderRadius: radius.full,
    overflow: 'hidden',
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm + bottomInset,
    height: 62,
    paddingBottom: 8,
    paddingTop: 6,
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          left: spacing.md,
          right: spacing.md,
          bottom: spacing.sm,
          marginHorizontal: 0,
          marginBottom: 0,
          zIndex: 10,
        } as unknown as ViewStyle)
      : {}),
  },
  /** شريط سفلي مسطّح بعرض الشاشة — بلا حدود/بلور/طفو (item 28):
   *  خلفية من توكن tabBar + خط علوي رفيع (البند 6) — داكن 0.35 /
   *  فاتح أبيض 0.45 — واسم التبويب تحت الأيقونة النشطة بس.
   *  البند 107: عايم فوق الـ Pager (absolute) عشان لما ينزلق لتحت
   *  ويختفي المحتوى يكسب مساحته بدل ما يفضل شريط فاضي. */
  flatBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
    flexDirection: 'row',
    direction: 'rtl',
    backgroundColor: colors.tabBar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
    paddingTop: 8,
    paddingBottom: 8 + bottomInset,
    minHeight: 56 + bottomInset,
  },
  flatTab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  iconWrap: { position: 'relative' },
  // شارة عدد الرسايل غير المقروءة على أيقونة المحادثات — نص أبيض على
  // بنفسجي التطبيق (ذهبي + نص غامق في الثيم الكلاسيك)، بحد من لون
  // الشريط عشان يبان على الزجاج في كل الثيمات.
  badge: {
    position: 'absolute',
    top: -6,
    right: -10,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.primary,
    borderWidth: 1.5,
    borderColor: colors.tabBar,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  /** شارة الشريط المسطّح — مسطّحة من غير حد */
  flatBadge: {
    position: 'absolute',
    top: -6,
    right: -10,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  badgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: fonts.weights.bold },
  label: { fontSize: fonts.sizes.xs, fontWeight: fonts.weights.medium },
  // الأيقونة النشطة: كبسولة بتدرج السلسلة البنفسجي + توهج — الويب بس
  activeIcon: {
    borderRadius: 999,
    padding: 7,
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 10,
    elevation: 5,
  },
});
