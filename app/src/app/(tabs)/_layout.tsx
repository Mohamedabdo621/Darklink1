import React, { forwardRef, useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ImageStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, gradients, radius, shadowGlow, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import type { ThemeColors } from '../../theme';
// شريط تبويبات سفلي زجاجي بأيقونات خطية متوهجة (ستايل Muse)
// (مبني على Tabs المدمج في expo-router/ui — بديل material-top-tabs الذي كان
// يفشل عند التسجيل: Couldn't register the navigator)
// الشريط السفلي — 5 عناصر بس (إعادة تصميم 2026-12-04): الرئيسية،
// بحث، + في النص (إنشاء منشور/قصة)، المحادثات، حسابي. المجتمع
// اتدمج في الرئيسية والمحفظة اتنقلت للبروفايل.
const TABS = [
  { name: 'home', href: '/(tabs)/home', icon: 'home-outline', iconFocused: 'home', labelKey: 'tabs.home' },
  { name: 'discover', href: '/(tabs)/discover', icon: 'search-outline', iconFocused: 'search', labelKey: 'tabs.search' },
  { name: 'create', href: '/(tabs)/create', icon: 'add', iconFocused: 'add', labelKey: '' },
  { name: 'chats', href: '/(tabs)/chats', icon: 'chatbubbles-outline', iconFocused: 'chatbubbles', labelKey: 'tabs.chats' },
  { name: 'profile', href: '/(tabs)/profile', icon: 'person-outline', iconFocused: 'person', labelKey: 'tabs.profile' },
] as const;

const TabButton = forwardRef<
  any,
  TabTriggerSlotProps & { icon: string; iconFocused: string; label: string; badge?: number }
>(function TabButton({ icon, iconFocused, label, badge, isFocused, ...props }, ref) {
  const { colors, resolved } = useTheme();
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
              resolved === 'classic' ? [...gradients.classicGold] : [...gradients.primary]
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

/** زر + في نص الشريط: دايرة بتدرج بنفسجي كبيرة، من غير نص —
 *  بيفتح شاشة الإنشاء (منشور/قصة). */
const CreateTabButton = forwardRef<any, TabTriggerSlotProps>(function CreateTabButton(
  props,
  ref,
) {
  const { colors, resolved } = useTheme();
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
      <LinearGradient
        colors={
          resolved === 'classic' ? [...gradients.classicGold] : [...gradients.button]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.createBtn}>
        <Ionicons name="add" size={30} color={colors.onPrimary} />
      </LinearGradient>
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
  // نفس خلفية Screen بالظبط (تكبير 15% + إزاحة 5% شمال) — مرسومة
  // ورا الـ Tabs كله، فالشريط اللي تحت الشريط العايم (خارج الـ TabSlot)
  // بيبقى خلفية مش لون الجذر الفاضي.
  const { width: winW } = useWindowDimensions();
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
  // الجلب فشل (شبكة/قاعدة) — شاشة إعادة محاولة بدل التحويل لصفحة
  // إكمال البيانات (بتغطي كمان الدخول من لينك تأكيد الإيميل).
  if (!loading && session && profileError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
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
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* الكلاسيك: لون سادة من غير أي صورة خلفية */}
      {resolved === 'classic' ? null : (
        <Image
          source={
            resolved === 'light'
              ? require('../../assets/chat-bg-light.jpg')
              : require('../../assets/chat-bg-dark.jpg')
          }
        // زخرفية بس — مينفعش تاكل أي كليك (نفس سبب Screen: على الويب
        // هي position:fixed وبتغطي الشاشة كلها).
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            width: '100%',
            height: '100%',
            transform: [{ scale: 1.15 }, { translateX: -winW * 0.05 }],
          },
          // على الويب الخلفية ثابتة في الشاشة (position:fixed) — نفس
          // سبب خلفية Screen: من غيرها بتتمدد بطول الصفحة وتتكبّر.
          Platform.OS === 'web'
            ? ({ position: 'fixed' } as unknown as ImageStyle)
            : null,
        ]}
        resizeMode="cover"
        />
      )}
      <Tabs>
        <TabSlot />
        {isDesktopWeb ? null : (
          <TabList style={styles.bar}>
            {TABS.map((tab) =>
              tab.name === 'create' ? (
                <TabTrigger key={tab.name} name={tab.name} href={tab.href} asChild>
                  <CreateTabButton />
                </TabTrigger>
              ) : (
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
              ),
            )}
          </TabList>
        )}
      </Tabs>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomInset = 0) => StyleSheet.create({
  /** شريط زجاجي مستدير عايم — زي الصورة المرجعية */
  bar: {
    flexDirection: 'row',
    // اتجاه ثابت LTR للشريط نفسه — الرئيسية في أقصى الشمال دايمًا
    // (TABS أصلًا مرتبة كده: home, discover, create, chats, profile)
    direction: 'ltr',
    backgroundColor: colors.tabBar,
    borderWidth: 1,
    borderColor: colors.glassBorderStrong,
    borderRadius: radius.full,
    marginHorizontal: spacing.md,
    // على الموبايل: الشريط بيعوم فوق شريط إيماءات أندرويد بمسافة
    // الأمان السفلية؛ على الويب الـ inset صفر وبيفضل زي ما هو.
    marginBottom: spacing.sm + bottomInset,
    height: 62,
    paddingBottom: 8,
    paddingTop: 6,
    // على الويب: الشريط لازم يبقى مثبّت في أسفل الشاشة — من غيره
    // بيتقص تحت في المحفظة وبيختفي مع السكرول في المتجر (الصفحة
    // نفسها هي اللي بتسكرول، مش الـ TabSlot). على الموبايل بيفضل
    // في التدفق الطبيعي زي ما هو.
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
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  // زر + في النص: دايرة بنفسجي أكبر من باقي الأيقونات
  createBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowGlow,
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
  badgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: fonts.weights.bold },
  label: { fontSize: fonts.sizes.xs, fontWeight: fonts.weights.medium },
  // الأيقونة النشطة: كبسولة بتدرج السلسلة البنفسجي + توهج — هوية التطبيق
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
