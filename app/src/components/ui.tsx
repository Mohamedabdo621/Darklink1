import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  I18nManager,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  Pressable,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../contexts/ThemeContext';
import {
  fonts,
  gradients,
  radius,
  spacing,
  type ThemeColors,
} from '../theme';

function FadeIn({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [translate] = useState(() => new Animated.Value(8));
  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 120, useNativeDriver: true }),
      Animated.timing(translate, { toValue: 0, duration: 120, useNativeDriver: true }),
    ]).start();
  }, [opacity, translate]);
  return (
    <Animated.View
      style={[{ flex: 1, opacity, transform: [{ translateY: translate }] }, style]}>
      {children}
    </Animated.View>
  );
}

/** زر رجوع موحّد (ع5): السهم بيتقلب مع اتجاه اللغة (يمين في العربي)،
 *  وهدف اللمس 44px كامل — بدل `chevron-back` المثبّت (بيشاور غلط
 *  في RTL) ونص «‹» الصغير في شاشات الستوري. من غير onPress بيرجع
 *  للخلف عادي. */
export function BackButton({ onPress }: { onPress?: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => (onPress ? onPress() : router.back())}
      hitSlop={12}
      style={{
        minWidth: 44,
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      accessibilityLabel="back">
      <Ionicons
        name={I18nManager.isRTL ? 'chevron-forward' : 'chevron-back'}
        size={26}
        color={colors.text}
      />
    </Pressable>
  );
}

/** الشاشة الموحّدة: خلفية + دخول متدرّج. `title` اختياري — لو اتمرّر
 *  بيظهر شريط علوي فيه زر رجوع + العنوان (للصفحات اللي برّه التبويبات
 *  زي الإعدادات والمتجر وبروفايل المستخدم — كانت بلا رجوع ولا شريط).
 *  `onBack` اختياري — لو اتمرّر، زر الرجوع بينفّذه بدل router.back()
 *  (مثلاً فحص تغييرات غير محفوظة قبل الخروج). الخلفية: صورة
 *  الأورورا (غامقة/فاتحة حسب الثيم) ورا كل حاجة، والحاوية نفسها
 *  شفافة عشان الصورة تبان. */
export function Screen({
  children,
  style,
  title,
  onBack,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  title?: string;
  onBack?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <SafeAreaView style={[styles.screen, style]}>
      <FadeIn>
        {title ? (
          <View style={styles.header}>
            <BackButton onPress={onBack} />
            <Text style={styles.headerTitle} numberOfLines={1}>
              {title}
            </Text>
          </View>
        ) : null}
        {children}
      </FadeIn>
    </SafeAreaView>
  );
}

/** اللوجو: مسطّح بلون لافندر هادي (primaryCalm) — من غير توهج نص
 *  ومن غير خط النيون اللي تحته. */
export function Logo({ size = 40 }: { size?: number }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={[styles.logo, { fontSize: size }]}>
        DARK<Text style={styles.logoAccent}>LINK</Text>
      </Text>
    </View>
  );
}

/** هيكل تحميل (skeleton) — المكوّن الموحّد من `components/Skeleton.tsx`
 *  (نفس الاسم والتوقيت في كل الشاشات) — يُعاد تصديره من هنا للتوافق. */
export { Skeleton } from './Skeleton';

/** زر مسطّح: بنفسجي هادي مصمت (primaryCalm) للأساسي، دهبي مصمت
 *  للـ gold — من غير تدرّج ولا توهج ولا لمعة. الـ ghost/danger سطح
 *  مسطّح من غير حدود. اللون بيتحل من لون التمييز المختار. */
export function NeonButton({
  title,
  onPress,
  loading,
  disabled,
  variant = 'primary',
  icon,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'gold' | 'ghost' | 'danger';
  /** أيقونة vector قبل العنوان (بدل الإيموجي) */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const off = disabled || loading;
  const [scale] = useState(() => new Animated.Value(1));
  const pressIn = () =>
    Animated.spring(scale, { toValue: 0.96, useNativeDriver: true, speed: 60, bounciness: 4 }).start();
  const pressOut = () =>
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 60, bounciness: 6 }).start();

  const iconColor =
    variant === 'ghost'
      ? colors.text
      : variant === 'danger'
        ? colors.danger
        : variant === 'gold'
          ? '#111111'
          : colors.onPrimary;
  // hover على الويب بس — onHoverIn/Out هما الطريقة المكتوبة في أنواع
  // RN 0.88 (حالة hovered مش موجودة في PressableStateCallbackType).
  const [hovered, setHovered] = useState(false);
  const label = (
    <View style={styles.btnContent}>
      {icon ? <Ionicons name={icon} size={19} color={iconColor} /> : null}
      <Text
        style={[
          styles.btnText,
          variant === 'ghost' && styles.ghostBtnText,
          variant === 'danger' && { color: colors.danger },
          variant === 'gold' && { color: '#111111' },
        ]}>
        {title}
      </Text>
    </View>
  );

  const content = loading ? (
    <ActivityIndicator color={variant === 'gold' ? '#111111' : colors.onPrimary} />
  ) : (
    label
  );

  if (variant === 'ghost' || variant === 'danger') {
    return (
      <Animated.View style={{ transform: [{ scale }], opacity: off ? 0.5 : 1 }}>
        <Pressable
          onPress={onPress}
          onPressIn={pressIn}
          onPressOut={pressOut}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          disabled={off}
          style={[
            styles.ghostBtn,
            hovered && Platform.OS === 'web' && { opacity: 0.88 },
          ]}>
          {loading ? <ActivityIndicator color={colors.text} /> : label}
        </Pressable>
      </Animated.View>
    );
  }
  return (
    <Animated.View style={{ transform: [{ scale }], opacity: off ? 0.5 : 1 }}>
      <Pressable
        onPress={onPress}
        onPressIn={pressIn}
        onPressOut={pressOut}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        disabled={off}
        style={{ opacity: hovered && Platform.OS === 'web' ? 0.92 : 1 }}>
        <View
          style={[
            styles.btn,
            {
              backgroundColor:
                variant === 'gold' ? colors.gold : colors.primaryCalm,
            },
          ]}>
          {content}
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** حقل إدخال من غير صندوق: شفاف تمامًا — من غير خلفية ولا حدود
 *  ولا زجاج ولا توهج — النص على خلفية الشاشة مباشرة والمؤشر (|)
 *  بس، زي كاتب الشات (قاعدة أليكس: مفيش صندوق حوالين أي حقل نص).
 *  الخطأ = نص أحمر بس، من غير حدود حمرا. */
export function NeonInput({
  label,
  error,
  ...props
}: TextInputProps & { label?: string; error?: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ marginBottom: spacing.md }}>
      {label ? (
        <Text style={[styles.label, focused && { color: colors.primaryBright }]}>{label}</Text>
      ) : null}
      <TextInput
        placeholderTextColor={colors.faint}
        selectionColor={colors.primaryBright}
        cursorColor={colors.primaryBright}
        style={styles.input}
        {...props}
        onFocus={(e) => {
          setFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

export function GlowCard({
  children,
  style,
  strong,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  /** بلور أقوى بوضوح من المعتاد — للكروت اللي لازم تبان مميزة عن باقي
   *  الإزاز (بوستات المجتمع). الشدة متعمدة واطية: على أندرويد BlurView
   *  من غير blurTarget بيرسم طبقة لون بس (DARK: شفافيتها = الشدة ×
   *  0.69) — شدة 64 كانت بتخلي الكروت سودا معتمة وبتخفي الأورورا. */
  strong?: boolean;
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const intensity = resolved === 'light' ? (strong ? 28 : 14) : (strong ? 36 : 20);
  return (
    <View style={[styles.card, style]}>
      <BlurView intensity={intensity} tint={resolved === 'light' ? 'light' : 'dark'} style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={[...gradients.glassSheen]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={styles.cardSheen}
        pointerEvents="none"
      />
      <View style={{ position: 'relative' }}>{children}</View>
    </View>
  );
}

export function ToggleRow({
  title,
  desc,
  value,
  onChange,
}: {
  title: string;
  desc?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.toggleTitle}>{title}</Text>
        {desc ? <Text style={styles.toggleDesc}>{desc}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.faint, true: colors.primary }}
        thumbColor={value ? colors.primaryBright : colors.muted}
      />
    </View>
  );
}

export function Chip({ label, gold }: { label: string; gold?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[styles.chip, gold && { borderColor: colors.gold }]}>
      <Text style={[styles.chipText, gold && { color: colors.gold }]}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => {
  // اتجاه الواجهة وقت إنشاء الستايلات (بيتعاد مع كل ريندر)
  const rtl = I18nManager.isRTL;
  return StyleSheet.create({
  // شفافة عشان خلفية الأورورا (AppBackground) تبان من ورا المحتوى
  screen: { flex: 1, backgroundColor: 'transparent', paddingHorizontal: spacing.lg },
  /** شريط علوي (زر رجوع + عنوان) — بيظهر بس لما Screen يتستدعى بـ title */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  headerTitle: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
  },
  logo: {
    color: colors.text,
    fontWeight: fonts.weights.black,
    letterSpacing: 3,
  },
  logoAccent: {
    color: colors.primaryCalm,
  },
  btn: {
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** صف محتوى الزر: أيقونة + عنوان */
  btnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  ghostBtn: {
    borderRadius: radius.md,
    paddingVertical: 13,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  ghostBtnText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
  },
  label: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    marginBottom: 6,
    textAlign: rtl ? 'right' : 'left',
  },
  input: {
    backgroundColor: 'transparent',
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    textAlign: rtl ? 'right' : 'left',
    // على الويب: من غير الإطار المستطيل اللي المتصفح بيرسمه حوالين
    // حقل الكتابة لما ياخد تركيز — نفس نمط كاتب الشات (chat/[id].tsx):
    // outlineWidth: 0 لوحده ما شالوش، فلازم outlineStyle: 'none'.
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
  },
  errorText: { color: colors.danger, fontSize: fonts.sizes.xs, marginTop: 4 },
  card: {
    backgroundColor: colors.glass,
    borderRadius: radius.lg,
    padding: spacing.lg,
    overflow: 'hidden',
  },
  cardSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 48,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
    gap: spacing.md,
  },
  toggleTitle: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  toggleDesc: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
  chip: {
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
    backgroundColor: colors.glass,
  },
  chipText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
  });
};
