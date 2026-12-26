import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';

/**
 * عجلات تاريخ الميلاد — مكوّن واحد لإنشاء الحساب وتعديل البروفايل
 * بنفس الشكل والحركة بالضبط (نموذج
 * darklink-birthdate-wheels-fixed-preview.html):
 * - كل رقم في خانة ثابتة ٥٦، والشريط في النص بالضبط (١١٢..١٦٨ من
 *   ارتفاع ٢٨٠)، فالمحاذاة دقيقة وما فيش تداخل أرقام أبدًا — مفيش
 *   تغيير حجم خط، بس شفافية وتكبير مستمرين مع المسافة من النص.
 * - السحب ١:١ مع الصباع ومقاومة مطاطية عند الطرفين، والإفلات
 *   بيكمل بزخم محسوب وبعدين يستقر بنابض شبه حرج التخميد على أقرب
 *   رقم — بلا قفز وبلا اهتزاز حول الهدف.
 * - دوسة على رقم بتحرّكه للنص بنفس النابض.
 * - اليوم مقيد بأيام الشهر: أرقام ٢٩..٣١ بتفضل ظاهرة دايمًا (ما
 *   بتختفيش) بس ما بتستقرش في النص لو الشهر أقصر، واليوم بيتحرك
 *   منزلقًا لآخر يوم صحيح. لو رجعت لشهر أطول بيرجع يومك الأصلي.
 * - القيمة اللي بتطلع دايمًا تاريخ حقيقي مقيّد، فالحفظ ما يقدرش
 *   يبعت ٣١ فبراير أبدًا.
 * - السحب بـ Gesture Handler (Pan) مش Responder عادي: في إنشاء
 *   الحساب العجلات جوه ScrollView رأسي، وأندرويد بيخطف السحب
 *   الرأسي للصفحة (terminate) مهما رجّعنا false في
 *   onResponderTerminationRequest، فالعجلة ما كانتش بتسحب أصلًا
 *   والصفحة هي اللي بتتحرك. الـ Pan بيمنع اعتراض الأب من أول
 *   لمسة. وGestureHandlerRootView حوالين العجلات نفسها عشان
 *   السحب يشتغل كمان جوه Modal ورقة تعديل البروفايل (جذر
 *   التطبيق بره الـ Modal ما بيوصلهاش على أندرويد).
 * - ترتيب الأعمدة يوم/شهر/سنة بترتيب القراءة: في العربي الصف
 *   بينعكس تلقائيًا فيبقى يوم يمين، شهر نص، سنة شمال؛ وفي
 *   الإنجليزي يوم شمال، شهر نص، سنة يمين — وسطر التاريخ تحت
 *   بنفس الترتيب يوم/شهر/سنة، فمفيش تداخل اتجاهات.
 */

export interface BirthdateValue {
  day: number;
  month: number;
  year: number;
}

/** حالة مرة التغيير الوحيدة (الخادم: أول ضبط حر، تغيير واحد إجمالًا) */
export type BirthdateChangeState = 'first' | 'one' | 'locked' | 'unknown';

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function clampBirthdate(v: BirthdateValue): BirthdateValue {
  const month = Math.max(1, Math.min(12, Math.round(v.month) || 1));
  const year = Math.round(v.year) || new Date().getFullYear();
  const day = Math.max(
    1,
    Math.min(daysInMonth(year, month), Math.round(v.day) || 1),
  );
  return { day, month, year };
}

/** ISO لتاريخ مقيّد دايمًا — صالح للحفظ مباشرة */
export function birthdateIso(v: BirthdateValue): string {
  const c = clampBirthdate(v);
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
}

export function ageOfBirthdate(v: BirthdateValue, now = new Date()): number {
  const c = clampBirthdate(v);
  let age = now.getFullYear() - c.year;
  const m = now.getMonth() + 1 - c.month;
  if (m < 0 || (m === 0 && now.getDate() < c.day)) age -= 1;
  return age;
}

export function parseBirthdateIso(
  iso: string | null | undefined,
): BirthdateValue | null {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  return clampBirthdate({ day: d, month: m, year: y });
}

/** نص حالة مرة التغيير — نفس النص في الشاشتين */
export function birthdateChangeText(
  state: BirthdateChangeState,
  ar: boolean,
): string {
  switch (state) {
    case 'first':
      return ar
        ? 'أول ضبط حر — وبعد الحفظ فاضل لك تغيير واحد بس'
        : 'First set is free — after saving you get one change';
    case 'one':
      return ar
        ? 'فاضل لك مرة واحدة — التغيير بيتحسب لما تحفظ'
        : 'One change left — it counts when you save';
    case 'locked':
      return ar
        ? 'استخدمت مرة التغيير — تاريخ الميلاد مقفول'
        : 'You used your one change — birthdate is locked';
    default:
      return ar
        ? 'تقدر تغيّره مرة واحدة بس — التغيير بيتحسب لما تحفظ'
        : 'You can change it once — it counts when you save';
  }
}

const ITEM = 56;
const HEIGHT = 280;
const PAD = (HEIGHT - ITEM) / 2; // 112 — الشريط 112..168، النص 140 بالضبط
const DAYS = Array.from({ length: 31 }, (_, i) => 31 - i);
const MONTHS = Array.from({ length: 12 }, (_, i) => 12 - i);

function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduce(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduce,
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * رقم واحد: شفافية وتكبير مستمرين مع بعده عن النص (١ → ٠٫١٠ و
 * ١ → ٠٫٨٣٥ على ٣ خانات) — مفيش قفزة حجم/وزن أبدًا. طبقة الشريط
 * البيضاء فوقه مقصوصة على الشريط نفسه، فالرقم بيبيضّ تدريجيًا وهو
 * داخل الشريط ويرجع لونه وهو خارج، من غير تبديل لون مفاجئ.
 */
const WheelItem = memo(function WheelItem({
  value,
  index,
  pos,
  color,
}: {
  value: number;
  index: number;
  pos: Animated.Value;
  color: string;
}) {
  const center = index * ITEM;
  const opacity = pos.interpolate({
    inputRange: [
      center - 3 * ITEM,
      center - ITEM,
      center,
      center + ITEM,
      center + 3 * ITEM,
    ],
    outputRange: [0.1, 0.7, 1, 0.7, 0.1],
    extrapolate: 'clamp',
  });
  const scale = pos.interpolate({
    inputRange: [
      center - 3 * ITEM,
      center - ITEM,
      center,
      center + ITEM,
      center + 3 * ITEM,
    ],
    outputRange: [0.835, 0.945, 1, 0.945, 0.835],
    extrapolate: 'clamp',
  });
  return (
    <Animated.View
      style={[styles.item, { opacity, transform: [{ scale }] }]}>
      <Text maxFontSizeMultiplier={1.3} style={[styles.itemText, { color }]}>
        {value}
      </Text>
    </Animated.View>
  );
});

interface WheelState {
  currentPos: number;
  targetIndex: number;
  prevPropIndex: number;
  dragging: boolean;
  pendingGrant: boolean;
  /** آخر إزاحة صباع وصلت قبل ما stopAnimation يرد — بتتطبق فورًا بعده */
  latestTranslationY: number;
  startPos: number;
  moved: number;
  pendingRelease: {
    locationY: number;
    terminated: boolean;
    velocityY: number;
  } | null;
  anim: Animated.CompositeAnimation | null;
}

function Wheel({
  values,
  value,
  minIndex,
  maxIndex,
  onChange,
  flex,
  label,
  disabled,
  colors,
  reduceMotion,
}: {
  values: number[];
  value: number;
  minIndex: number;
  maxIndex: number;
  onChange: (v: number) => void;
  flex: number;
  label: string;
  disabled: boolean;
  colors: ThemeColors;
  reduceMotion: boolean;
}) {
  const rawIndex = values.indexOf(value);
  const index = Math.max(
    minIndex,
    Math.min(maxIndex, rawIndex < 0 ? minIndex : rawIndex),
  );
  const [pos] = useState(() => new Animated.Value(index * ITEM));
  const stateRef = useRef<WheelState>({
    currentPos: index * ITEM,
    targetIndex: index,
    prevPropIndex: index,
    dragging: false,
    pendingGrant: false,
    latestTranslationY: 0,
    startPos: index * ITEM,
    moved: 0,
    pendingRelease: null,
    anim: null,
  });
  const propsRef = useRef({ values, value, minIndex, maxIndex, onChange, disabled, reduceMotion });
  useEffect(() => {
    propsRef.current = { values, value, minIndex, maxIndex, onChange, disabled, reduceMotion };
  });

  const clampIndex = useCallback((i: number) => {
    const p = propsRef.current;
    return Math.max(p.minIndex, Math.min(p.maxIndex, i));
  }, []);

  // آخر قيمة اتبعتت فعلًا — الحارس عليها مش على قيمة الأب، عشان
  // سحبة سريعة رايحة جاية قبل ما الأب يحدّث ما تضيّعش آخر اختيار.
  const lastEmittedRef = useRef<number | null>(null);
  const emitIndex = useCallback((i: number) => {
    const p = propsRef.current;
    const v = p.values[i];
    if (v !== undefined && v !== lastEmittedRef.current) {
      lastEmittedRef.current = v;
      p.onChange(v);
    }
  }, []);

  /**
   * استقرار بنابض شبه حرج التخميد (نفس فيزياء النموذج: صلابة ١٦٥،
   * تخميد ٠٫٩٨ من الحرج) — يوصل بسرعة من غير ما يعدّي الهدف ويهتز.
   * الهدف دايمًا مضاعف صحيح لـ٥٦، وفي النهاية الموضع بيتثبت عليه
   * بالضبط فالمحاذاة ما تنحرفش ولو بكسل.
   */
  const springTo = useCallback(
    (targetIdx: number, velocity: number, emitLive: boolean) => {
      const idx = clampIndex(targetIdx);
      const target = idx * ITEM;
      stateRef.current.targetIndex = idx;
      stateRef.current.anim?.stop();
      stateRef.current.anim = null;
      if (Math.abs(stateRef.current.currentPos - target) < 0.25 && velocity === 0) {
        stateRef.current.currentPos = target;
        pos.setValue(target);
        if (emitLive) emitIndex(idx);
        return;
      }
      const reduce = propsRef.current.reduceMotion;
      const anim = Animated.spring(pos, {
        toValue: target,
        velocity: reduce ? 0 : velocity,
        stiffness: reduce ? 420 : 165,
        damping: reduce ? 40 : 25,
        mass: 1,
        restDisplacementThreshold: 0.25,
        restSpeedThreshold: 5,
        useNativeDriver: true,
      });
      stateRef.current.anim = anim;
      anim.start(({ finished }) => {
        if (!finished) return;
        stateRef.current.anim = null;
        stateRef.current.currentPos = target;
        pos.setValue(target);
        if (emitLive) emitIndex(idx);
      });
    },
    [clampIndex, emitIndex, pos],
  );

  // نطاق السنين ممكن يكبر من فوق (تاريخ محفوظ أقدم/أحدث من النطاق
  // الابتدائي): إزاحة الموضع بنفس مقدار إزاحة الفهارس عشان الرقم
  // اللي في النص يفضل في مكانه بالضبط — بلا قفزة مرئية.
  const prevValuesRef = useRef(values);
  const prevValueRef = useRef(value);
  useEffect(() => {
    if (prevValuesRef.current !== values) {
      const oldIdx = prevValuesRef.current.indexOf(prevValueRef.current);
      const newIdx = values.indexOf(prevValueRef.current);
      if (oldIdx >= 0 && newIdx >= 0 && newIdx !== oldIdx) {
        const shift = (newIdx - oldIdx) * ITEM;
        stateRef.current.anim?.stop();
        stateRef.current.anim = null;
        stateRef.current.currentPos += shift;
        stateRef.current.targetIndex += newIdx - oldIdx;
        stateRef.current.prevPropIndex += newIdx - oldIdx;
        pos.setValue(stateRef.current.currentPos);
      }
      prevValuesRef.current = values;
    }
    prevValueRef.current = value;
  }, [values, value, pos]);

  // مزامنة خارجية (تقييد اليوم، إعادة ضبط المسودة): انزلاق بالنابض
  // للموضع الجديد، من غير ما نحارب سحب المستخدم ولا نلغي نابض إفلات
  // شغال — بتتحرك بس لما قيمة الأب تتغير فعلًا.
  useEffect(() => {
    if (index === stateRef.current.prevPropIndex) return;
    stateRef.current.prevPropIndex = index;
    if (!stateRef.current.dragging && index !== stateRef.current.targetIndex) {
      springTo(index, 0, false);
    }
  }, [index, springTo]);

  useEffect(
    () => () => {
      stateRef.current.anim?.stop();
      pos.stopAnimation();
    },
    [pos],
  );

  const processRelease = useCallback(
    (locationY: number, terminated: boolean, velocityY: number) => {
      stateRef.current.dragging = false;
      if (!terminated && stateRef.current.moved <= 6) {
        // دوسة على رقم: ينزلق للنص (مقيّد بالنطاق المسموح)
        const offset = Math.round((locationY - HEIGHT / 2) / ITEM);
        const nearest = Math.round(stateRef.current.currentPos / ITEM);
        springTo(nearest + offset, 0, true);
        return;
      }
      // زخم من سرعة الصباع عند الإفلات (Gesture Handler بيحسبها،
      // وبتتصفّر لو الصباع وقف قبل ما يسيب)، وإسقاط لمكان ما
      // الاحتكاك كان هيوصّله، وبعدين نابض لأقرب رقم مسموح بنفس
      // السرعة. إشارة السرعة معكوسة: الصباع طالع = الموضع بيزيد.
      let velocity = terminated ? 0 : -velocityY;
      velocity = Math.max(-2600, Math.min(2600, velocity));
      if (Math.abs(velocity) < 40 || propsRef.current.reduceMotion) {
        velocity = 0;
      }
      const projected =
        stateRef.current.currentPos + (velocity === 0 ? 0 : velocity * 0.16);
      springTo(Math.round(projected / ITEM), velocity, true);
    },
    [springTo],
  );

  // تطبيق إزاحة الصباع من نقطة اللمس الأولى — ١:١ بالضبط،
  // بمقاومة مطاطية ناعمة بره النطاق المسموح (اليوم الأكبر من
  // الشهر بيبان بس ما بيستقرش)
  const applyMove = useCallback(
    (translationY: number) => {
      stateRef.current.latestTranslationY = translationY;
      stateRef.current.moved = Math.max(
        stateRef.current.moved,
        Math.abs(translationY),
      );
      if (stateRef.current.pendingGrant) return;
      const minPos = propsRef.current.minIndex * ITEM;
      const maxPos = propsRef.current.maxIndex * ITEM;
      let p = stateRef.current.startPos - translationY;
      const rubber = (d: number) => 90 * (1 - Math.exp(-d / 90));
      if (p < minPos) p = minPos - rubber(minPos - p);
      else if (p > maxPos) p = maxPos + rubber(p - maxPos);
      stateRef.current.currentPos = p;
      pos.setValue(p);
      // اختيار حي أثناء السحب: التاريخ والعمر يتحدثوا مع الصباع
      const idx = clampIndex(Math.round(p / ITEM));
      if (idx !== stateRef.current.targetIndex) {
        stateRef.current.targetIndex = idx;
        emitIndex(idx);
      }
    },
    [clampIndex, emitIndex, pos],
  );

  const handleGrant = useCallback(() => {
    stateRef.current.dragging = true;
    stateRef.current.pendingGrant = true;
    stateRef.current.pendingRelease = null;
    stateRef.current.latestTranslationY = 0;
    stateRef.current.moved = 0;
    // إمساك العجلة وهي بتنزلق: نوقف النابض وناخد موضعها الحالي
    // الحقيقي من الناتيف، فالسحب يكمل من مكانها بلا قفزة. أي
    // حركة وصلت قبل الرد بتتطبق فورًا من نقطة اللمس الأولى.
    pos.stopAnimation((v) => {
      stateRef.current.currentPos = v;
      stateRef.current.startPos = v;
      stateRef.current.pendingGrant = false;
      const pending = stateRef.current.pendingRelease;
      stateRef.current.pendingRelease = null;
      if (pending) {
        processRelease(pending.locationY, pending.terminated, pending.velocityY);
      } else if (stateRef.current.latestTranslationY !== 0) {
        applyMove(stateRef.current.latestTranslationY);
      }
    });
  }, [applyMove, pos, processRelease]);

  const handleRelease = useCallback(
    (locationY: number, velocityY: number) => {
      if (stateRef.current.pendingGrant) {
        stateRef.current.pendingRelease = {
          locationY,
          terminated: false,
          velocityY,
        };
        return;
      }
      processRelease(locationY, false, velocityY);
    },
    [processRelease],
  );

  const handleTerminate = useCallback(() => {
    if (stateRef.current.pendingGrant) {
      stateRef.current.pendingRelease = {
        locationY: HEIGHT / 2,
        terminated: true,
        velocityY: 0,
      };
      return;
    }
    processRelease(HEIGHT / 2, true, 0);
  }, [processRelease]);

  // Pan من أول لمسة (minDistance 0): بيمنع ScrollView الصفحة من
  // خطف السحب الرأسي، والدوسة القصيرة بتفضل دوسة تمركز. الدوال
  // ثابتة وبتقرأ من refs، فإعادة الرندر أثناء السحب ما تقطعوش.
  /* eslint-disable react-hooks/refs -- المعالجات ثابتة وبتقرأ refs
     وقت اللمس بس، مش وقت الرندر */
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .onBegin(() => {
          runOnJS(handleGrant)();
        })
        .onUpdate((e) => {
          runOnJS(applyMove)(e.translationY);
        })
        .onEnd((e, success) => {
          if (success) runOnJS(handleRelease)(e.y, e.velocityY);
          else runOnJS(handleTerminate)();
        }),
    [applyMove, disabled, handleGrant, handleRelease, handleTerminate],
  );
  /* eslint-enable react-hooks/refs */

  const trackY = pos.interpolate({
    inputRange: [0, 1],
    outputRange: [PAD, PAD - 1],
    extrapolate: 'extend',
  });
  const bandY = pos.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -1],
    extrapolate: 'extend',
  });

  return (
    <GestureDetector gesture={pan}>
      <View
        style={{ flex, height: HEIGHT, overflow: 'hidden' }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: String(value) }}
        accessibilityState={{ disabled }}
        accessibilityActions={[
          { name: 'increment' },
          { name: 'decrement' },
        ]}
        onAccessibilityAction={(e) => {
          if (disabled || stateRef.current.dragging) return;
          // القيم نازلة: زيادة الرقم = فهرس أصغر
          const step = e.nativeEvent.actionName === 'increment' ? -1 : 1;
          springTo(stateRef.current.targetIndex + step, 0, true);
        }}>
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ transform: [{ translateY: trackY }] }}>
          {values.map((v, i) => (
            <WheelItem key={v} value={v} index={i} pos={pos} color={colors.muted} />
          ))}
        </Animated.View>
        {/* طبقة الشريط: نفس الأرقام بيضاء، مقصوصة على الشريط بالضبط */}
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.bandClip}>
          <Animated.View style={{ transform: [{ translateY: bandY }] }}>
            {values.map((v, i) => (
              <WheelItem
                key={v}
                value={v}
                index={i}
                pos={pos}
                color={colors.onPrimary}
              />
            ))}
          </Animated.View>
        </View>
      </View>
    </GestureDetector>
  );
}

export function BirthdateWheels({
  value,
  onChange,
  disabled = false,
  fadeColor,
  changeState,
}: {
  value: BirthdateValue;
  onChange: (v: BirthdateValue) => void;
  disabled?: boolean;
  /** لون السطح اللي ورا الصندوق — لتلاشي الطرفين فوقه */
  fadeColor: string;
  changeState: BirthdateChangeState;
}) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const reduceMotion = useReduceMotion();
  const [nowYear] = useState(() => new Date().getFullYear());
  // نطاق السنين بيكبر بس (ما بيصغرش) لو التاريخ المحفوظ بره النطاق
  // الابتدائي، ففهارس العجلة ما تتحركش تحت صباع المستخدم.
  const [bounds, setBounds] = useState(() => ({
    top: Math.max(nowYear, value.year),
    bottom: Math.min(nowYear - 80, value.year),
  }));
  if (value.year > bounds.top || value.year < bounds.bottom) {
    setBounds({
      top: Math.max(bounds.top, value.year),
      bottom: Math.min(bounds.bottom, value.year),
    });
  }
  const years = useMemo(
    () =>
      Array.from(
        { length: bounds.top - bounds.bottom + 1 },
        (_, i) => bounds.top - i,
      ),
    [bounds],
  );

  // اليوم اللي المستخدم اختاره فعلًا: لو الشهر قصر بيتحفظ هنا ويرجع
  // لما الشهر يطول، بدل ما يضيع نهائيًا عند المرور بفبراير.
  const desiredDayRef = useRef(value.day);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const lastEmittedRef = useRef<BirthdateValue | null>(null);
  useEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
    const last = lastEmittedRef.current;
    if (
      last &&
      (value.day !== last.day ||
        value.month !== last.month ||
        value.year !== last.year)
    ) {
      // تغيير خارجي (إعادة ضبط مسودة/تاريخ محفوظ وصل): اليوم المطلوب
      // بيبقى هو المحفوظ نفسه.
      desiredDayRef.current = value.day;
      lastEmittedRef.current = null;
    }
  }, [value, onChange]);

  const emit = useCallback((next: BirthdateValue) => {
    const clamped = clampBirthdate(next);
    lastEmittedRef.current = clamped;
    valueRef.current = clamped;
    onChangeRef.current(clamped);
  }, []);
  const handleYear = useCallback(
    (year: number) => {
      const cur = valueRef.current;
      emit({
        year,
        month: cur.month,
        day: Math.min(desiredDayRef.current, daysInMonth(year, cur.month)),
      });
    },
    [emit],
  );
  const handleMonth = useCallback(
    (month: number) => {
      const cur = valueRef.current;
      emit({
        year: cur.year,
        month,
        day: Math.min(desiredDayRef.current, daysInMonth(cur.year, month)),
      });
    },
    [emit],
  );
  const handleDay = useCallback(
    (day: number) => {
      const cur = valueRef.current;
      // دوسة على اليوم اللي في النص أصلًا مش اختيار جديد — اليوم
      // المطلوب (٣١ مثلًا) يفضل محفوظ لما الشهر يطول.
      if (day === cur.day) return;
      desiredDayRef.current = day;
      emit({ year: cur.year, month: cur.month, day });
    },
    [emit],
  );

  const maxDay = daysInMonth(value.year, value.month);
  const age = ageOfBirthdate(value);
  const locked = changeState === 'locked';

  return (
    <View>
      <View style={styles.counter}>
        <View
          style={[
            styles.counterDot,
            locked
              ? { borderWidth: 2, borderColor: colors.faint }
              : { backgroundColor: colors.accent },
          ]}
        />
        <Text
          style={[
            styles.counterText,
            { color: locked ? colors.muted : colors.primaryBright },
          ]}>
          {birthdateChangeText(changeState, !!ar)}
        </Text>
      </View>
      {/* التسميات بنفس حشو الصندوق وفجواته — مركز كل تسمية فوق مركز
          عجلتها بالضبط */}
      <View style={styles.labels}>
        <Text style={[styles.label, { flex: 1, color: colors.muted }]}>
          {t('completeProfile.day')}
        </Text>
        <Text style={[styles.label, { flex: 1, color: colors.muted }]}>
          {t('completeProfile.month')}
        </Text>
        <Text style={[styles.label, { flex: 1.35, color: colors.muted }]}>
          {t('completeProfile.year')}
        </Text>
      </View>
      <View style={[styles.box, { backgroundColor: colors.glass }]}>
        {/* جذر خاص بالعجلات: السحب يشتغل جوه ScrollView إنشاء
            الحساب وجوه Modal ورقة تعديل البروفايل على السواء */}
        <GestureHandlerRootView style={styles.gestureRoot}>
          <View
            style={[styles.wheels, disabled && styles.wheelsDisabled]}
            pointerEvents={disabled ? 'none' : 'auto'}>
            <LinearGradient
              colors={[colors.primary, colors.accent]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.band}
              pointerEvents="none"
            />
            <Wheel
              values={DAYS}
              value={value.day}
              minIndex={31 - maxDay}
              maxIndex={30}
              onChange={handleDay}
              flex={1}
              label={t('completeProfile.day')}
              disabled={disabled}
              colors={colors}
              reduceMotion={reduceMotion}
            />
            <Wheel
              values={MONTHS}
              value={value.month}
              minIndex={0}
              maxIndex={11}
              onChange={handleMonth}
              flex={1}
              label={t('completeProfile.month')}
              disabled={disabled}
              colors={colors}
              reduceMotion={reduceMotion}
            />
            <Wheel
              values={years}
              value={value.year}
              minIndex={0}
              maxIndex={years.length - 1}
              onChange={handleYear}
              flex={1.35}
              label={t('completeProfile.year')}
              disabled={disabled}
              colors={colors}
              reduceMotion={reduceMotion}
            />
            <LinearGradient
              colors={[fadeColor, 'transparent']}
              style={styles.fadeTop}
              pointerEvents="none"
            />
            <LinearGradient
              colors={['transparent', fadeColor]}
              style={styles.fadeBottom}
              pointerEvents="none"
            />
          </View>
        </GestureHandlerRootView>
      </View>
      <Text style={[styles.dateLine, { color: colors.text }]}>
        {value.day} / {value.month} / {value.year}
      </Text>
      <View style={[styles.ageCapsule, { backgroundColor: colors.glass }]}>
        <Text style={[styles.ageText, { color: colors.text }]}>
          {ar ? 'عمرك ' : 'You are '}
          <Text style={{ color: colors.primaryBright, fontSize: 22 }}>
            {age}
          </Text>
          {ar ? ' سنة' : ' years old'}
        </Text>
      </View>
      {age < 16 ? (
        <Text style={[styles.under16, { color: colors.danger }]}>
          {t('completeProfile.underage')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  counter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  counterDot: { width: 10, height: 10, borderRadius: 5 },
  counterText: {
    fontSize: fonts.sizes.sm,
    fontWeight: '800',
    textAlign: 'center',
    flexShrink: 1,
  },
  labels: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.sm,
  },
  label: {
    fontSize: fonts.sizes.sm,
    fontWeight: '800',
    textAlign: 'center',
  },
  box: {
    height: HEIGHT,
    flexShrink: 0,
    borderRadius: 24,
    paddingHorizontal: spacing.sm,
    overflow: 'hidden',
  },
  gestureRoot: { height: HEIGHT, flexShrink: 0 },
  wheels: {
    height: HEIGHT,
    flexShrink: 0,
    flexDirection: 'row',
    gap: 12,
    position: 'relative',
  },
  wheelsDisabled: { opacity: 0.42 },
  band: {
    position: 'absolute',
    top: PAD,
    start: 0,
    end: 0,
    height: ITEM,
    borderRadius: 18,
  },
  bandClip: {
    position: 'absolute',
    top: PAD,
    start: 0,
    end: 0,
    height: ITEM,
    overflow: 'hidden',
  },
  fadeTop: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 70,
    zIndex: 3,
  },
  fadeBottom: {
    position: 'absolute',
    bottom: 0,
    start: 0,
    end: 0,
    height: 70,
    zIndex: 3,
  },
  item: { height: ITEM, alignItems: 'center', justifyContent: 'center' },
  itemText: {
    fontSize: 22,
    fontWeight: '800',
    lineHeight: ITEM,
    textAlign: 'center',
    includeFontPadding: false,
  },
  dateLine: {
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
    writingDirection: 'ltr',
    marginTop: spacing.md,
  },
  ageCapsule: {
    alignSelf: 'center',
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    marginTop: spacing.md,
  },
  ageText: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
  under16: {
    fontSize: fonts.sizes.md,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.md,
  },
});
