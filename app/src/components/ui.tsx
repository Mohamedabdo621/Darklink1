import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  I18nManager,
  Image,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  Pressable,
  View,
  useWindowDimensions,
  type ImageStyle,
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
  classicShadowGlow,
  classicShadowGlowSoft,
  classicTextGlow,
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
 *  زي الإعدادات والمتجر وبروفايل المستخدم — كانت بلا رجوع ولا شريط). */
export function Screen({
  children,
  style,
  title,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  title?: string;
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // ملء كامل + زحزحة شمال: نفس الصورة (من غير أي ملف جديد) — تكبير
  // خفيف (15%) وإزاحة 5% من عرض الشاشة شمال، فالزاوية الشمال فوق
  // تبقى مغطية بالصورة نفسها والقص يبقى من اليمين بس؛ والتكبير
  // بيضمن مفيش أي فراغ أسود على أي طرف (شريط الحالة/الإيماءات/الجوانب).
  const { width: winW } = useWindowDimensions();
  const BG_ZOOM = 1.15;
  const BG_SHIFT_X = winW * 0.05;
  return (
    <SafeAreaView style={[styles.screen, style]}>
      {/* الخلفية الموحّدة لكل التطبيق (فاتحة/غامقة حسب الثيم) — الصورة
          نفسها فيها التوهّج والدوائر الخافتة، فمفيش أي طبقات فوقها.
          الكلاسيك: لون سادة من غير أي صورة خلفية. */}
      {resolved === 'classic' ? null : (
      <Image
        source={
          resolved === 'light'
            ? require('../assets/chat-bg-light.jpg')
            : require('../assets/chat-bg-dark.jpg')
        }
        // زخرفية بس — مينفعش تاكل أي كليك: على الويب هي position:fixed
        // وبتغطي الشاشة كلها، فلو اترسمت فوق أي عنصر (زي الشريط الجانبي)
        // الكليك بيروح لها بدل العنصر.
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            width: '100%',
            height: '100%',
            transform: [{ scale: BG_ZOOM }, { translateX: -BG_SHIFT_X }],
          },
          // على الويب الخلفية ثابتة في الشاشة (position:fixed) فالمحتوى
          // بيسكرول فوقها زي ما كان؛ من غيرها كانت هتتمدد بطول الصفحة
          // كلها وتتكبّر ~2x على الصفحات الطويلة.
          Platform.OS === 'web'
            ? ({ position: 'fixed' } as unknown as ImageStyle)
            : null,
        ]}
        resizeMode="cover"
      />
      )}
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
        DARK<Text style={[styles.logoAccent, resolved === 'light' ? lightTextGlow : resolved === 'classic' ? classicTextGlow : textGlow]}>LINK</Text>
      </Text>
      <LinearGradient
        colors={resolved === 'classic' ? [...gradients.classicGold] : [...gradients.neon]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.logoLine}
      />
    </View>
  );
}

// حلقة تدرج Vibely حول الصورة الرمزية — وردي ساخن ممزوج مع
// تدرج DARKLINK البنفسجي (قرار أليكس: الوردي ثانوي بس).
// الكلاسيك: ذهبي زي ما هو.
export function GradientRing({
  children,
  size = 88,
}: {
  children: React.ReactNode;
  size?: number;
}) {
  const { colors, resolved } = useTheme();
  return (
    <LinearGradient
      colors={resolved === 'classic' ? [...gradients.classicGold] : [...gradients.storyRing]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        padding: 3,
        alignItems: 'center',
        justifyContent: 'center',
        ...(resolved === 'light'
          ? lightShadowGlow
          : resolved === 'classic'
            ? classicShadowGlow
            : shadowGlow),
      }}>
      <View
        style={{
          width: size - 6,
          height: size - 6,
          borderRadius: (size - 6) / 2,
          backgroundColor: colors.bg,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}>
        {children}
      </View>
    </LinearGradient>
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
            resolved === 'classic'
              ? [...gradients.classicGold]
              : variant === 'gold'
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
                : resolved === 'classic'
                  ? classicShadowGlowSoft
                  : shadowGlowSoft
              : resolved === 'light'
                ? lightShadowGlow
                : resolved === 'classic'
                  ? classicShadowGlow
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
          error ? { borderColor: colors.danger } : null,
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
  strong,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  /** بلور أقوى بوضوح من المعتاد (40 فاتح / 64 غامق بدل 20/32) —
   *  للكروت اللي لازم تبان مميزة عن باقي الإزاز (بوستات المجتمع). */
  strong?: boolean;
}) {
  const { colors, resolved } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const intensity = resolved === 'light' ? (strong ? 40 : 20) : (strong ? 64 : 32);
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
        trackColor={{ false: '#3b2358', true: colors.primary }}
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
  screen: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: spacing.lg },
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
    borderWidth: 1,
    borderColor: colors.stroke,
  },
  headerTitle: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontFamily: fonts.families.jakartaBold,
  },
  logo: {
    color: colors.text,
    fontFamily: fonts.families.jakartaExtraBold,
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
    fontFamily: fonts.families.jakartaBold,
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
    borderWidth: 1,
    borderColor: colors.glassBorder,
    backgroundColor: colors.glass,
  },
  ghostBtnText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakartaSemiBold,
  },
  label: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.interMedium,
    marginBottom: 6,
    textAlign: rtl ? 'right' : 'left',
  },
  input: {
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    textAlign: rtl ? 'right' : 'left',
  },
  inputFocused: {
    borderColor: colors.accent,
    backgroundColor: colors.glassStrong,
    ...shadowGlowSoft,
  },
  errorText: { color: colors.danger, fontSize: fonts.sizes.xs, fontFamily: fonts.families.inter, marginTop: 4 },
  card: {
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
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
  toggleTitle: { color: colors.text, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakartaSemiBold },
  toggleDesc: { color: colors.muted, fontSize: fonts.sizes.sm, fontFamily: fonts.families.inter, marginTop: 2 },
  chip: {
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
    backgroundColor: colors.glass,
  },
  chipText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontFamily: fonts.families.jakartaBold },
  });
};
