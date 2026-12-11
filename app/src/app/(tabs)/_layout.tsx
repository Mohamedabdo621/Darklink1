import React, { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router, usePathname } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import PagerView from 'react-native-pager-view';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, radius, spacing } from '../../theme';
import {
  closeOpenRows,
  isTabSwipeLocked,
  registerTabSwipeGo,
  subscribeTabSwipeLock,
} from '../../lib/tabSwipeLock';
import { emitTabReselect } from '../../lib/tabEvents';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import type { ThemeColors } from '../../theme';
import HomeScreen from './home';
import DiscoverScreen from './discover';
import ChatsScreen from './chats';
import ProfileScreen from './profile';

// 4 تبويبات (المجتمع اتدمج في الرئيسية — item 25): الترتيب RTL
// والرئيسية في أقصى اليمين. زر + في النص اختصار Nova AI (مش إنشاء).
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
// scrollEnabled. كاروسيل PostCard بيستخدم القفل التفاعلي
// (setTabSwipeLocked + subscribeTabSwipeLock) — التغيير بيوصل
// للـ layout في نفس لحظة اللمسة، من غير فحص دوري.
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
  TabTriggerSlotProps & { icon: string; iconFocused: string; label: string; badge?: number; name: string }
>(function TabButton({ icon, iconFocused, label, badge, isFocused, name, ...props }, ref) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      ref={ref}
      {...props}
      onPress={(e) => {
        Haptics.selectionAsync().catch(() => {});
        // إعادة الضغط على التبويب النشط — رجوع لأول الصفحة
        if (isFocused) emitTabReselect(name);
        props.onPress?.(e);
      }}
      style={styles.tab}>
      <View style={styles.iconWrap}>
        <Ionicons
          name={(isFocused ? iconFocused : icon) as never}
          size={24}
          color={isFocused ? colors.accent : colors.muted}
        />
        {badge != null && badge > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[
          styles.label,
          { color: isFocused ? colors.accent : colors.muted },
        ]}>
        {label}
      </Text>
    </Pressable>
  );
});

/** زر Nova في نص الشريط — دايرة لافندر مملية بأيقونة شرارات،
 *  بيفتح مساعد Nova AI. مش زر إنشاء (قرار أليكس 2026-12-11). */
function NovaTabButton() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        router.push('/ai-chat');
      }}
      style={styles.novaTab}
      accessibilityLabel="Nova AI">
      <View style={styles.novaCircle}>
        <Ionicons name="sparkles" size={24} color={colors.onPrimary} />
      </View>
    </Pressable>
  );
}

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

  // قفل الكاروسيل (PostCard) — اشتراك تفاعلي: التغيير بيوصل في نفس
  // لحظة اللمسة، فالسحبة السريعة مبتسرقش الإيماءة من الكاروسيل.
  useEffect(() => {
    if (isWeb) return;
    return subscribeTabSwipeLock((locked) => setCarouselLocked(locked));
  }, [isWeb]);

  const goToTab = useCallback((i: number) => {
    const next = Math.max(0, Math.min(TABS.length - 1, i));
    if (isTabSwipeLocked()) return;
    // صف شات مفتوح مستقر: السحبة دي تقفله بس، متقلبش التبويب
    if (closeOpenRows()) return;
    pendingIndexRef.current = next;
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
  }, [routeIndex, isWeb]);

  // الحالة النشطة للشريط بتتحدد من onPageSelected بس (لما الصفحة
  // تستقر): onPageScroll كان بيقلّب الأيقونة عند نص السحبة من
  // position/offset، وده مش آمن في RTL — ممكن يثبّت تبويب غلط
  // في نص السحبة.
  const onPageSelected = useCallback((e: { nativeEvent: { position: number } }) => {
    const pos = e.nativeEvent.position;
    pagerIndexRef.current = pos;
    pendingIndexRef.current = null;
    setActiveIndex(pos);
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
              {TABS.slice(0, 2).map((tab) => (
                <TabTrigger
                  key={tab.name}
                  name={tab.name}
                  href={tab.href}
                  asChild>
                  <TabButton
                    name={tab.name}
                    icon={tab.icon}
                    iconFocused={tab.iconFocused}
                    label={t(tab.labelKey)}
                    badge={tab.name === 'chats' ? unreadChats : 0}
                  />
                </TabTrigger>
              ))}
              <NovaTabButton />
              {TABS.slice(2).map((tab) => (
                <TabTrigger
                  key={tab.name}
                  name={tab.name}
                  href={tab.href}
                  asChild>
                  <TabButton
                    name={tab.name}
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
  const renderTab = (tab: (typeof TABS)[number], i: number) => {
    const focused = activeIndex === i;
    return (
      <Pressable
        key={tab.name}
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          // إعادة الضغط على التبويب النشط — رجوع لأول الصفحة
          if (focused) emitTabReselect(tab.name);
          else goToTab(i);
        }}
        style={styles.flatTab}>
        <View style={styles.iconWrap}>
          <Ionicons
            name={(focused ? tab.iconFocused : tab.icon) as never}
            size={24}
            color={focused ? colors.accent : colors.muted}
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
          <Text style={[styles.label, { color: colors.accent }]}>
            {t(tab.labelKey)}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <PagerView
        ref={pagerRef}
        style={{ flex: 1 }}
        initialPage={routeIndex}
        offscreenPageLimit={3}
        overdrag={false}
        scrollEnabled={!pagerLocked && !carouselLocked}
        onPageSelected={onPageSelected}>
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
        <View style={styles.flatBar}>
          {TABS.slice(0, 2).map((tab, i) => renderTab(tab, i))}
          <NovaTabButton />
          {TABS.slice(2).map((tab, i) => renderTab(tab, i + 2))}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomInset = 0) => StyleSheet.create({
  /** شريط زجاجي مستدير عايم — الويب بس (الموبايل بقى مسطّح) */
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.tabBar,
    borderWidth: 1,
    borderColor: colors.glassBorder,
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
  /** شريط سفلي مسطّح بعرض الشاشة — سطح التطبيق + خط شعري فوقه،
   *  والأيقونة النشطة مملية لافندر واسمها تحتها. */
  flatBar: {
    flexDirection: 'row',
    backgroundColor: colors.tabBar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.stroke,
    paddingTop: 8,
    paddingBottom: 8 + bottomInset,
    minHeight: 56 + bottomInset,
  },
  flatTab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  /** زر Nova في نص الشريط */
  novaTab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  novaCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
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
  label: {
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.medium,
    fontFamily: fonts.family.arabic,
  },
});
