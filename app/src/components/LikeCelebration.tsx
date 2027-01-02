import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

/**
 * احتفال اللايك بالدوسة المزدوجة — قرار Alex 2027-01-01:
 * احتفال على الشاشة كلها، القلب يطلع من مكان الصباع بالظبط،
 * وكل ضغطة شكل قلب مختلف من 15 شكل (ميل بسيط، سماكة وحجم
 * ودرجة بنفسجي مختلفة)، وقصاصات وقلوب تنفجر من نقطة اللمس.
 *
 * الأداء (شرط Alex: ما يهنّجش):
 * - قيمة تقدم واحدة مشتركة (progress) بتتحرك على خيط الواجهة
 *   بـ Reanimated worklets — مفيش setState ولا حسابات JS لكل فريم.
 * - تجمّع جسيمات ثابت 26 بس، بيتركّب وقت الاحتفال وبيتفك بعده.
 *   (Alex 2027-01-01: الاحتفال المصاحب للقلب كان كتير وكبير —
 *   العدد قلّ من 48 والحجم والانتشار صغّروا حوالي 40%.)
 * - الطبقة كلها pointerEvents="none" فلا التمرير ولا أي دوسة
 *   بتتعطل أثناء الاحتفال. مهم: ممنوع Modal هنا — نافذة المودال
 *   نفسها بتحجز اللمس على أندرويد حتى لو اللي جواها
 *   pointerEvents="none"، فكان الفيد بيقف ثابت لحد ما الاحتفال
 *   يخلص (بلاغ Alex 2027-01-01). عشان كده الاحتفال بيترسم في
 *   طبقة عامة واحدة (LikeCelebrationHost) في جذر التطبيق، في
 *   نفس النافذة، واللمس بيعدّي من خلالها للفيد تحته والتمرير
 *   شغال عادي والاحتفال ثابت على الشاشة فوق المحتوى المتحرك.
 * - معاملات كل جسيم بتتحسب مرة واحدة لحظة الاحتفال في JS.
 */

type CelebrateListener = (x: number, y: number, small?: boolean) => void;

// المضيف العام الوحيد المركّب في جذر التطبيق بيسجّل نفسه هنا،
// وأي منشور يقدر يطلق الاحتفال من غير ما يركّب طبقة خاصة بيه
// جوه قائمة التمرير.
let hostListener: CelebrateListener | null = null;

/** إطلاق احتفال اللايك من مكان الصباع (pageX/pageY). */
export function celebrateLike(x: number, y: number, small = false): void {
  hostListener?.(x, y, small);
}

/** 15 شكل قلب: ميل (درجة)، سماكة أفقية/عمودية، حجم، درجة بنفسجي */
const HEART_VARIANTS = [
  { tilt: -6, scaleX: 1.0, scaleY: 1.0, size: 73, color: '#C4B5FD' },
  { tilt: 5, scaleX: 1.12, scaleY: 1.04, size: 79, color: '#A855F7' },
  { tilt: -10, scaleX: 0.9, scaleY: 0.94, size: 67, color: '#F0ABFC' },
  { tilt: 8, scaleX: 1.16, scaleY: 1.08, size: 82, color: '#7C3AED' },
  { tilt: -4, scaleX: 0.96, scaleY: 1.06, size: 72, color: '#C084FC' },
  { tilt: 7, scaleX: 1.08, scaleY: 0.98, size: 77, color: '#E879F9' },
  { tilt: 0, scaleX: 0.94, scaleY: 0.92, size: 68, color: '#DDD6FE' },
  { tilt: -12, scaleX: 1.2, scaleY: 1.1, size: 84, color: '#9333EA' },
  { tilt: 11, scaleX: 0.88, scaleY: 0.9, size: 64, color: '#F5D0FE' },
  { tilt: -8, scaleX: 1.14, scaleY: 1.02, size: 81, color: '#A78BFA' },
  { tilt: 4, scaleX: 1.02, scaleY: 1.1, size: 74, color: '#D8B4FE' },
  { tilt: 13, scaleX: 1.1, scaleY: 0.96, size: 78, color: '#8B5CF6' },
  { tilt: -14, scaleX: 0.98, scaleY: 0.95, size: 69, color: '#E9D5FF' },
  { tilt: 6, scaleX: 1.22, scaleY: 1.12, size: 87, color: '#7E22CE' },
  { tilt: -3, scaleX: 0.92, scaleY: 0.88, size: 66, color: '#FAE8FF' },
] as const;

const PARTICLE_COLORS = [
  '#C4B5FD',
  '#A855F7',
  '#7C3AED',
  '#F0ABFC',
  '#7DD3FC',
  '#FFFFFF',
] as const;

const PARTICLE_COUNT = 26;
const DURATION_MS = 1450;

// آخر شكل ظهر — على مستوى التطبيق كله عشان الشكل ما يتكررش
// مرتين ورا بعض حتى لو الاحتفال من منشور تاني.
let lastVariantIndex = -1;

function nextVariantIndex(): number {
  let idx = Math.floor(Math.random() * HEART_VARIANTS.length);
  if (idx === lastVariantIndex) {
    idx = (idx + 1 + Math.floor(Math.random() * (HEART_VARIANTS.length - 1))) %
      HEART_VARIANTS.length;
  }
  lastVariantIndex = idx;
  return idx;
}

type ParticleParams = {
  angle: number;
  distance: number;
  size: number;
  color: string;
  delay: number;
  spin: number;
  heart: boolean;
};

type Burst = {
  key: number;
  x: number;
  y: number;
  small: boolean;
  variant: (typeof HEART_VARIANTS)[number];
  particles: ParticleParams[];
};

function makeParticles(small = false): ParticleParams[] {
  const { width, height } = Dimensions.get('window');
  const maxDistance = small ? 122 : Math.hypot(width, height) * 0.38;
  const particles: ParticleParams[] = [];
  for (let i = 0; i < (small ? 10 : PARTICLE_COUNT); i++) {
    // انتشار في كل الاتجاهات مع ميل لفوق، ومسافات متفاوتة
    // عشان الاحتفال يغطي الشاشة من غير ما يبقى دايرة منتظمة.
    const angle = Math.random() * Math.PI * 2;
    const reach = 0.25 + Math.random() * 0.75;
    particles.push({
      angle,
      distance: maxDistance * reach,
      size: small ? 3 + Math.random() * 4 : 3.6 + Math.random() * 7.2,
      color: PARTICLE_COLORS[i % PARTICLE_COLORS.length],
      delay: Math.random() * 0.12,
      spin: (Math.random() - 0.5) * 540,
      heart: i % 2 === 0,
    });
  }
  return particles;
}

const Particle = memo(function Particle({
  params,
  originX,
  originY,
  progress,
  small = false,
}: {
  params: ParticleParams;
  originX: number;
  originY: number;
  progress: SharedValue<number>;
  small?: boolean;
}) {
  const { angle, distance, size, delay, spin } = params;
  const style = useAnimatedStyle(() => {
    // تقدم الجسيم بعد تأخيره الصغير، مقصوص بين 0 و1
    const raw = (progress.value - delay) / (1 - delay);
    const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    // خروج سريع ثم تباطؤ، وبعدين جاذبية تنزّله
    const ease = 1 - (1 - t) * (1 - t);
    const x = Math.cos(angle) * distance * ease;
    // النسخة البسيطة (ستوري): طلوع وسقوط أقصر بكتير من احتفال
    // المنشور الكامل، فالجسيمات تفضل حوالين القلب.
    const y = small
      ? Math.sin(angle) * distance * ease - 34 * ease + 84 * t * t
      : Math.sin(angle) * distance * ease - 70 * ease + 200 * t * t;
    const opacity = t <= 0 ? 0 : t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
    const scale = t < 0.15 ? 0.4 + (t / 0.15) * 0.6 : 1;
    return {
      opacity,
      transform: [
        { translateX: x },
        { translateY: y },
        { rotate: `${spin * t}deg` },
        { scale },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particle,
        {
          left: originX - size / 2,
          top: originY - size / 2,
          width: size,
          height: size,
        },
        style,
      ]}>
      {params.heart ? (
        <Ionicons name="heart" size={size} color={params.color} />
      ) : (
        <View
          style={{
            width: size,
            height: Math.max(3, size / 2),
            borderRadius: 2,
            backgroundColor: params.color,
          }}
        />
      )}
    </Animated.View>
  );
});

/**
 * طبقة الاحتفال العامة — تتركّب مرة واحدة في جذر التطبيق
 * (_layout) فوق التنقّل، absoluteFill وpointerEvents="none":
 * الشاشة كلها احتفال، والتمرير والدوس تحتها شغالين عادي.
 */
export function LikeCelebrationHost() {
  const [burst, setBurst] = useState<Burst | null>(null);
  const progress = useSharedValue(0);
  const keyRef = useRef(0);
  const safetyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = useCallback(() => {
    if (safetyTimer.current) {
      clearTimeout(safetyTimer.current);
      safetyTimer.current = null;
    }
    setBurst(null);
  }, []);

  useEffect(
    () => () => {
      if (safetyTimer.current) clearTimeout(safetyTimer.current);
      cancelAnimation(progress);
    },
    [progress],
  );

  const celebrate = useCallback(
    (x: number, y: number, small = false) => {
      keyRef.current += 1;
      setBurst({
        key: keyRef.current,
        x,
        y,
        small,
        variant: HEART_VARIANTS[nextVariantIndex()],
        particles: makeParticles(small),
      });
      cancelAnimation(progress);
      // eslint-disable-next-line react-hooks/immutability -- قيمة Reanimated مشتركة، الكتابة عليها هي آلية الحركة المقصودة
      progress.value = 0;
      progress.value = withTiming(
        1,
        { duration: small ? 900 : DURATION_MS, easing: Easing.linear },
        (done) => {
          if (done) runOnJS(finish)();
        },
      );
      // أمان: لو كولباك النهاية ضاع لأي سبب، الطبقة تتفك
      // لوحدها بعد مدة الاحتفال — مفيش طبقة معلّقة أبدًا.
      if (safetyTimer.current) clearTimeout(safetyTimer.current);
      safetyTimer.current = setTimeout(finish, (small ? 900 : DURATION_MS) + 250);
    },
    [finish, progress],
  );

  useEffect(() => {
    hostListener = celebrate;
    return () => {
      if (hostListener === celebrate) hostListener = null;
    };
  }, [celebrate]);

  const variant = burst?.variant;
  const heartStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const scale = interpolate(
      p,
      [0, 0.16, 0.28, 0.72, 1],
      [0.3, 1.16, 1, 1, 1.32],
    );
    const opacity = interpolate(p, [0, 0.1, 0.68, 1], [0, 1, 1, 0]);
    const translateY = interpolate(p, [0, 0.68, 1], [0, 0, -52]);
    const rotate = interpolate(
      p,
      [0, 0.28, 1],
      [(variant?.tilt ?? 0) * 1.8, variant?.tilt ?? 0, (variant?.tilt ?? 0) * 1.5],
    );
    return {
      opacity,
      transform: [
        { translateY },
        { rotate: `${rotate}deg` },
        { scaleX: scale * (variant?.scaleX ?? 1) },
        { scaleY: scale * (variant?.scaleY ?? 1) },
      ],
    };
  });

  if (!burst || !variant) return null;
  // بسيط في الجسيمات والمدة، والقلب نفسه كبير وواضح زي المنشور
  const heartSize = variant.size;

  return (
    <View pointerEvents="none" style={styles.layer}>
      {burst.particles.map((params, i) => (
        <Particle
          key={`${burst.key}-${i}`}
          params={params}
          originX={burst.x}
          originY={burst.y}
          progress={progress}
          small={burst.small}
        />
      ))}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.bigHeart,
          {
            left: burst.x - heartSize / 2,
            top: burst.y - heartSize / 2,
            width: heartSize,
            height: heartSize,
          },
          heartStyle,
        ]}>
        <Ionicons name="heart" size={heartSize} color={variant.color} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    // إحداثيات اللمس (pageX) فيزيائية من الشمال دايمًا، لكن Yoga
    // في RTL بيقلب left بتاع العناصر المطلقة فالقلب كان بيظهر
    // معكوس (دوسة يمين تطلع شمال — بلاغ Alex 2027-01-01).
    // direction:'ltr' على الطبقة بيخلي left فيزيائي زي pageX
    // بالظبط في العربي والإنجليزي، والقلب والجسيمات نفس النقطة.
    direction: 'ltr',
    // فوق التنقّل والمحتوى، من غير ما تحجز أي لمس
    zIndex: 999,
    elevation: 999,
  },
  particle: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigHeart: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    // ظل بنفسجي ناعم حوالين القلب — ثابت، مش بيتحرك مع الفريمات
    shadowColor: '#A855F7',
    shadowOpacity: 0.55,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
});
