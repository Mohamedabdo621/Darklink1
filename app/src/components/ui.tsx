import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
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
import { isAppRTL } from '../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useOncePress } from '../lib/guards/actionGuard';
import { useTheme } from '../contexts/ThemeContext';
import i18n from '../i18n';
import { fonts, radius, spacing, type ThemeColors } from '../theme';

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
 *  الخلفية سادة من الثيم (ليل هادي/فاتح هادي) — بلا صورة ولا تدرج. */
export function Screen({
  children,
  style,
  title,
  edgeToEdge,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  title?: string;
  /** بلا حشو أفقي: ميديا المنشورات توصل لحافة الشاشة فعلًا (الهامش
   *  السالب كان بيتقصّ عند حدود الـ ScrollView). الشاشة نفسها مسؤولة
   *  عن هوامش نصوصها وهيدرها. */
  edgeToEdge?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <SafeAreaView
      style={[styles.screen, edgeToEdge && { paddingHorizontal: 0 }, style]}>
      <FadeIn>
        {title ? (
          <View
            style={[
              styles.header,
              edgeToEdge && { paddingHorizontal: spacing.lg },
            ]}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              style={styles.backBtn}
              accessibilityLabel={i18n.t('misc.a11yBack')}>
              <Ionicons
                name={isAppRTL() ? 'chevron-forward' : 'chevron-back'}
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
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={[styles.logo, { fontSize: size }]}>
        DARK<Text style={styles.logoAccent}>LINK</Text>
      </Text>
      <View style={[styles.logoLine, { backgroundColor: colors.primary }]} />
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
          backgroundColor: colors.surfaceLight,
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
  testID,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'gold' | 'ghost' | 'danger';
  /** أيقونة vector قبل العنوان (بدل الإيموجي) */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** معرّف ثابت لاختبارات Maestro */
  testID?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const off = disabled || loading;
  // دوسة واحدة = مرة واحدة: قفل متزامن ضد الإرسال/النشر المزدوج
  const guardedPress = useOncePress(onPress, 800);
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
          testID={testID}
          accessibilityLabel={title}
          onPress={guardedPress}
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
        testID={testID}
        accessibilityLabel={title}
        onPress={guardedPress}
        onPressIn={pressIn}
        onPressOut={pressOut}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        disabled={off}
        style={{ opacity: hovered && Platform.OS === 'web' ? 0.92 : 1 }}>
        {/* زر أساسي مصمت هادي — بلا تدرج ولا لمعة ولا توهج */}
        <View style={[styles.btn, { backgroundColor: colors.primary }]}>
          {content}
        </View>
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
  // نبضة حبر هادية حوالين المفتاح عند التبديل — المفتاح نفسه
  // أصلي زي ما هو بسلوكه وإمكانية الوصول
  const [ink] = useState(() => new Animated.Value(0));
  useEffect(() => {
    ink.setValue(0);
    Animated.timing(ink, { toValue: 1, duration: 320, useNativeDriver: true }).start();
  }, [value, ink]);
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.toggleTitle}>{title}</Text>
        {desc ? <Text style={styles.toggleDesc}>{desc}</Text> : null}
      </View>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: 52,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.primary,
            opacity: ink.interpolate({ inputRange: [0, 1], outputRange: [0.22, 0] }),
            transform: [
              { scale: ink.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.25] }) },
            ],
          }}
        />
        <Switch
          value={value}
          onValueChange={onChange}
          trackColor={{ false: colors.surfaceLight, true: colors.primary }}
          thumbColor={colors.white}
        />
      </View>
    </View>
  );
}

/** حالة فراغ/خطأ صادقة موحّدة: أيقونة خط رفيع + نص + زر إعادة
 *  محاولة (≥44). النص بييجي من الشاشة: فراغ مؤكد بنصه، وفشل
 *  تحميل بنص common.loadFailed — الفشل ما يتلبّسش فراغ/خصوصية. */
export function RetryState({
  icon,
  text,
  onRetry,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
  onRetry: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.retryStateWrap}>
      <Ionicons name={icon} size={36} color={colors.faint} />
      <Text style={styles.retryStateText}>{text}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel={i18n.t('common.retry')}
        style={({ pressed }) => [
          styles.retryStateBtn,
          { opacity: pressed ? 0.6 : 1 },
        ]}>
        <Text style={styles.retryStateBtnText}>{i18n.t('common.retry')}</Text>
      </Pressable>
    </View>
  );
}

export function Chip({ label, gold }: { label: string; gold?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.chip}>
      <Text style={[styles.chipText, gold && { color: colors.gold }]}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => {
  // اتجاه الواجهة وقت إنشاء الستايلات (بيتعاد مع كل ريندر)
  const rtl = isAppRTL();
  return StyleSheet.create({
  // خلفية سادة من الثيم في كل مكان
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
    backgroundColor: colors.surfaceLight,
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
  // بطاقة هادية بسطح صلب من الثيم — بلا إطار ولا توهج
  // (الاسم GlowCard باقي للتوافق مع الاستدعاءات)
  card: {
    backgroundColor: colors.sheet,
    borderRadius: radius.lg,
    padding: spacing.lg,
    overflow: 'hidden',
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
    backgroundColor: colors.surfaceLight,
  },
  chipText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: fonts.weights.bold },
  retryStateWrap: {
    alignItems: 'center',
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  retryStateText: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
  },
  retryStateBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryStateBtnText: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  });
};
