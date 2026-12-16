import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, usePathname } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import {
  reportTabBarScroll,
  showTabBar,
  useTabBarHidden,
} from '../../lib/tabBarScroll';
import type { ThemeColors } from '../../theme';
// شريط تبويبات سفلي عايم هادي بأيقونات خط رفيع (ليل هادي/فاتح هادي)
// (مبني على Tabs المدمج في expo-router/ui — بديل material-top-tabs الذي كان
// يفشل عند التسجيل: Couldn't register the navigator)
// أربع خانات فقط (معتمد 2026-12-15): الرئيسية (التايم لاين) ·
// المحادثات · البحث · البروفايل. شاشة المجتمع (timeline) مخفية من
// الشريط فقط ولسه موجودة وقابلة للوصول من الرئيسية — لا حذف.
const TABS = [
  { name: 'home', href: '/(tabs)/home', icon: 'home-outline', iconFocused: 'home', labelKey: 'tabs.home' },
  { name: 'chats', href: '/(tabs)/chats', icon: 'paper-plane-outline', iconFocused: 'paper-plane', labelKey: 'tabs.chats' },
  { name: 'discover', href: '/(tabs)/discover', icon: 'search-outline', iconFocused: 'search', labelKey: 'tabs.discover' },
  { name: 'profile', href: '/(tabs)/profile', icon: 'person-outline', iconFocused: 'person', labelKey: 'tabs.profile' },
] as const;

const TabButton = forwardRef<
  any,
  TabTriggerSlotProps & { icon: string; iconFocused: string; label: string; badge?: number; active: boolean }
>(function TabButton({ icon, iconFocused, label, badge, active, isFocused: _isFocused, ...props }, ref) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      ref={ref}
      {...props}
      accessibilityState={{ selected: active }}
      onPress={(e) => {
        Haptics.selectionAsync().catch(() => {});
        props.onPress?.(e);
      }}
      style={({ pressed }) => [
        styles.tab,
        // رد فعل الدوسة محسوس: انكماش بسيط + شفافية لحظية
        pressed ? styles.tabPressed : null,
      ]}>
      <View style={styles.iconWrap}>
        <Ionicons
          name={(active ? iconFocused : icon) as never}
          size={22}
          color={active ? colors.tabActiveFg : colors.muted}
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
          active ? styles.labelActive : null,
          { color: active ? colors.tabActiveFg : colors.muted },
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
  // هامش سفلي عايم واضح (المعاينة المعتمدة: 16 على الأقل) — حتى لو
  // inset الإيماءات صفر على موبايل Alex، الشريط ميلزقش تحت.
  const bottomMargin = Math.max(16, spacing.sm + (Platform.OS === 'web' ? 0 : insets.bottom));
  const styles = useMemo(
    () => makeStyles(colors, bottomMargin),
    [colors, bottomMargin],
  );
  // الشريط بيختفي مع التمرير لتحت ويرجع مع الطلوع (زي Nova):
  // الشاشات بتبلّغ موضعها في lib/tabBarScroll، وهنا الحركة بس.
  // الغلاف بيتحرك لتحت وارتفاعه بيصغر بنفس التوقيت، فالمحتوى
  // بيتمدّد بنعومة من غير قفزة. على الويب الشريط fixed أصلًا،
  // فالانزلاق لوحده بيطلّعه بره الشاشة.
  const tabBarHidden = useTabBarHidden();
  const [tabBarAnim] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(tabBarAnim, {
      toValue: tabBarHidden ? 0 : 1,
      duration: 220,
      // ارتفاع الغلاف خاصية تخطيط — المحرك JS للحركة كلها
      useNativeDriver: false,
    }).start();
  }, [tabBarHidden, tabBarAnim]);
  // تبديل التبويب بيظهر الشريط دايمًا — شاشة لسه مبلّغتش (محادثات/
  // بحث على الموبايل، الليست بتاعتهم خاصة ومفيش مكوّن مشترك
  // يبلّغ عنهم) مينفعش تستقبل شريط مختفي من الشاشة اللي قبلها.
  const pathname = usePathname();
  useEffect(() => {
    showTabBar();
  }, [pathname]);
  // كبسولة التبويب النشط المنزلقة (زي المعاينة المعتمدة): بنفسجي
  // شفاف خلف الأيقونة والتسمية، تنزلق بين المواضع في 340ms.
  // الموضع بيتحسب من عرض الشريط المقاس فعليًا واتجاه الواجهة:
  // في العربي أول تبويب (الرئيسية) على اليمين، وفي الإنجليزي شمال.
  // شاشة مش في الشريط (المجتمع) = مفيش كبسولة.
  const activeTabIndex = TABS.findIndex((tab) => pathname.endsWith(`/${tab.name}`));
  const [barWidth, setBarWidth] = useState(0);
  const [capsuleX] = useState(() => new Animated.Value(0));
  const [capsuleOpacity] = useState(() => new Animated.Value(0));
  const capsulePlaced = useRef(false);
  const tabWidth = barWidth / TABS.length;
  const capsuleWidth = Math.max(0, Math.min(tabWidth - 6, 84));
  useEffect(() => {
    if (barWidth <= 0) return;
    if (activeTabIndex < 0) {
      Animated.timing(capsuleOpacity, {
        toValue: 0,
        duration: 180,
        useNativeDriver: false,
      }).start();
      return;
    }
    const slotLeft = isAppRTL()
      ? barWidth - (activeTabIndex + 1) * tabWidth
      : activeTabIndex * tabWidth;
    const x = slotLeft + (tabWidth - capsuleWidth) / 2;
    if (!capsulePlaced.current) {
      // أول موضع بيتحط فورًا من غير انزلاق من الصفر
      capsuleX.setValue(x);
      capsuleOpacity.setValue(1);
      capsulePlaced.current = true;
    } else {
      Animated.timing(capsuleX, {
        toValue: x,
        duration: 340,
        easing: Easing.bezier(0.3, 0.9, 0.3, 1.05),
        useNativeDriver: false,
      }).start();
    }
    Animated.timing(capsuleOpacity, {
      toValue: 1,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [activeTabIndex, barWidth, tabWidth, capsuleWidth, capsuleX, capsuleOpacity]);
  // الويب: الصفحة نفسها بتسكرول في كل التبويبات (بما فيها
  // المحادثات والبحث)، فبنرصد سكرول النافذة هنا مرة واحدة.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onScroll = () =>
      reportTabBarScroll(
        window.scrollY ||
          document.documentElement.scrollTop ||
          document.body.scrollTop ||
          0,
      );
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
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
          style={{ color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold, textAlign: 'center' }}>
          {t('misc.profileLoadFailed')}
        </Text>
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center', lineHeight: 20 }}>
          {t('misc.checkNetRetry')}
        </Text>
        <NeonButton title={t('common.retry')} onPress={() => void refreshProfile()} />
        <Pressable onPress={() => void signOut()} style={{ paddingVertical: 12 }}>
          <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>{t('misc.logout')}</Text>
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
  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* الخلفية الهادية بتيجي من الـ root layout ورا كل حاجة. */}
      <Tabs>
        <TabSlot />
        {isDesktopWeb ? null : (
          <Animated.View
            style={{
              height: tabBarAnim.interpolate({
                inputRange: [0, 1],
                // 56 ارتفاع الشريط + هامشه السفلي (spacing.sm + أمان)
                outputRange: [0, 56 + bottomMargin],
              }),
              opacity: tabBarAnim,
              transform: [
                {
                  translateY: tabBarAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [56 + bottomMargin + 24, 0],
                  }),
                },
              ],
            }}>
          <TabList
            style={styles.bar}
            onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}>
            {/* بلور خفيف ورا الأيقونات فوق لون الشريط شبه المعتم
                (حبة عايمة زي المعاينة المعتمدة). */}
            <BlurView
              intensity={resolved === 'light' ? 40 : 50}
              tint={resolved === 'light' ? 'light' : 'dark'}
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
            />
            {/* كبسولة النشط المنزلقة — فوق البلور وتحت الأيقونات */}
            {barWidth > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.capsule,
                  {
                    width: capsuleWidth,
                    opacity: capsuleOpacity,
                    transform: [{ translateX: capsuleX }],
                  },
                ]}
              />
            ) : null}
            {TABS.map((tab, tabIndex) => (
              <TabTrigger
                key={tab.name}
                name={tab.name}
                href={tab.href}
                asChild>
                <TabButton
                  active={tabIndex === activeTabIndex}
                  icon={tab.icon}
                  iconFocused={tab.iconFocused}
                  label={t(tab.labelKey)}
                  badge={tab.name === 'chats' ? unreadChats : 0}
                />
              </TabTrigger>
            ))}
          </TabList>
          </Animated.View>
        )}
      </Tabs>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomMargin = 16) => StyleSheet.create({
  /** شريط مستدير عايم هادي — زي المعاينة المعتمدة */
  bar: {
    flexDirection: 'row',
    // الشريط بينعكس مع اللغة: الرئيسية يمين في العربي وشمال في
    // الإنجليزي (ترتيب TABS منطقي، والانعكاس من اتجاه الواجهة)
    backgroundColor: colors.tabBar,
    shadowColor: '#17141F',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 6,
    borderRadius: radius.full,
    // قصّ البلور على شكل الحبة — من غيره الـ BlurView بيطلع مربع من الأطراف
    overflow: 'hidden',
    marginHorizontal: spacing.md,
    // على الموبايل: الشريط بيعوم فوق شريط إيماءات أندرويد بمسافة
    // الأمان السفلية؛ على الويب الـ inset صفر وبيفضل زي ما هو.
    marginBottom: bottomMargin,
    height: 56,
    paddingBottom: 4,
    paddingTop: 4,
    // على الويب: الشريط لازم يبقى مثبّت في أسفل الشاشة — من غيره
    // بيتقص تحت في المحفظة وبيختفي مع السكرول في المتجر (الصفحة
    // نفسها هي اللي بتسكرول، مش الـ TabSlot). على الموبايل بيفضل
    // في التدفق الطبيعي زي ما هو.
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          left: spacing.md,
          right: spacing.md,
          bottom: 16,
          marginHorizontal: 0,
          marginBottom: 0,
          zIndex: 10,
        } as unknown as ViewStyle)
      : {}),
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 1, zIndex: 1 },
  tabPressed: { opacity: 0.75, transform: [{ scale: 0.92 }] },
  // كبسولة النشط: ارتفاع 46 في نص الشريط (56) زي المعاينة
  capsule: {
    position: 'absolute',
    top: 5,
    left: 0,
    height: 46,
    borderRadius: radius.full,
    backgroundColor: colors.tabActiveBg,
    borderWidth: 1,
    borderColor: colors.tabActiveBorder,
  },
  iconWrap: { position: 'relative' },
  // شارة عدد الرسايل غير المقروءة — نص أبيض على بنفسجي التطبيق،
  // بحلقة من لون الشريط تفصلها عن الأيقونة.
  badge: {
    position: 'absolute',
    top: -6,
    end: -10,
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
  badgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: fonts.weights.bold },
  label: { fontSize: 10, fontWeight: fonts.weights.medium },
  labelActive: { fontWeight: '800' },
});
