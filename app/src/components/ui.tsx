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
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../contexts/ThemeContext';
import {
  fonts,
  gradients,
  lightShadowGlow,
  lightShadowGlowSoft,
  lightTextGlow,
  radius,
  shadowGlow,
  shadowGlowSoft,
  spacing,
  textGlow,
  type ThemeColors,
} from '../theme';

function FadeIn({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [translate] = useState(() => new Animated.Value(8));
  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 280, useNativeDriver: true }),
      Animated.timing(translate, { toValue: 0, duration: 280, useNativeDriver: true }),
    ]).start();
  }, [opacity, translate]);
  return (
    <Animated.View
      style={[{ flex: 1, opacity, transform: [{ translateY: translate }] }, style]}>
      {children}
    </Animated.View>
  );
}

/** الشاشة الموحّدة: خلفية + دخول متدرّج. `title` اختياري — لو اتمرّر
 *  بيظهر شريط علوي فيه زر رجوع + العنوان (للصفحات اللي برّه التبويبات
 *  زي الإعدادات والمتجر وبروفايل المستخدم — كانت بلا رجوع ولا شريط).
 *  الخلفية: صورة الأورورا (غامقة/فاتحة حسب الثيم) ورا كل حاجة،
 *  والحاوية نفسها شفافة عشان الصورة تبان. */
export function Screen({
  children,
  style,
  title,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  title?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <SafeAreaView style={[styles.screen, style]}>
      <FadeIn>
        {title ? (
          <View style={styles.header}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              style={styles.backBtn}
              accessibilityLabel="back">
              <Ionicons
                name={I18nManager.isRTL ? 'chevron-forward' : 'chevron-back'}
                size={26}
                color={colors.text}
              />
            </Pressable>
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

export function Logo({ size = 40 }: { size?: number }) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={[styles.logo, { fontSize: size }]}>
        DARK<Text style={[styles.logoAccent, resolved === 'light' ? lightTextGlow : textGlow]}>LINK</Text>
      </Text>
      <LinearGradient
        colors={[...gradients.neon]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.logoLine}
      />
    </View>
  );
}

/** هيكل تحميل (skeleton): مستطيل نابض بدل الشاشة الفارغة أثناء
 *  تحميل البيانات — بلا مكتبات جديدة (Animated مدمجة). */
export function Skeleton({
  width,
  height,
  circle,
  style,
}: {
  width?: number | string;
  height: number;
  circle?: boolean;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.35));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.7, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.35, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={[
        {
          width: width ?? '100%',
          height,
          borderRadius: circle ? height / 2 : radius.md,
          backgroundColor: colors.card,
          opacity,
        },
        style,
      ]}
    />
  );
}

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
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const off = disabled || loading;
  const [scale] = useState(() => new Animated.Value(1));
  const pressIn = () =>
    Animated.spring(scale, { toValue: 0.96, useNativeDriver: true, speed: 60, bounciness: 4 }).start();
  const pressOut = () =>
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 60, bounciness: 6 }).start();

  const iconColor =
    variant === 'ghost' ? colors.text : variant === 'danger' ? colors.danger : colors.onPrimary;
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
        ]}>
        {title}
      </Text>
    </View>
  );

  const content = loading ? <ActivityIndicator color={colors.onPrimary} /> : label;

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
            variant === 'danger' && { borderColor: colors.danger },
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
        <LinearGradient
          colors={
            variant === 'gold'
              ? [...gradients.gold]
              : [...gradients.button]
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.btn,
            variant === 'gold'
              ? resolved === 'light'
                ? lightShadowGlowSoft
                : shadowGlowSoft
              : resolved === 'light'
                ? lightShadowGlow
                : shadowGlow,
          ]}>
          <LinearGradient
            colors={[...gradients.glassSheen]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={styles.btnSheen}
            pointerEvents="none"
          />
          {content}
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}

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
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.faint}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.input,
          focused && styles.inputFocused,
          error ? { borderBottomColor: colors.danger } : null,
        ]}
        {...props}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

export function GlowCard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  /** متوافق مع الاستدعاءات القديمة — الستايل الهادي مسطّح من غير بلور */
  strong?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return <View style={[styles.card, style]}>{children}</View>;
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
        trackColor={{ false: colors.surfaceLight, true: colors.primary }}
        thumbColor={colors.white}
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
    color: colors.accent,
    ...textGlow,
  },
  logoLine: {
    marginTop: 6,
    width: 64,
    height: 3,
    borderRadius: 2,
  },
  btn: {
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  btnSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '55%',
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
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
    backgroundColor: colors.glassStrong,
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
  // خانة نص من غير صندوق/حدود — المؤشر بس وخط سفلي هادي (قاعدة ثابتة)
  input: {
    backgroundColor: 'transparent',
    borderBottomWidth: 1.5,
    borderBottomColor: colors.surfaceLight,
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingHorizontal: 2,
    paddingVertical: 10,
    textAlign: rtl ? 'right' : 'left',
  },
  inputFocused: {
    borderBottomColor: colors.accent,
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
