import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Dimensions, Modal, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
 * - تجمّع جسيمات ثابت 48 بس، بيتركّب وقت الاحتفال وبيتفك بعده.
 * - الطبقة كلها pointerEvents="none" فلا التمرير ولا أي دوسة
 *   بتتعطل أثناء الاحتفال.
 * - معاملات كل جسيم بتتحسب مرة واحدة لحظة الاحتفال في JS.
 */

export type LikeCelebrationHandle = {
  /** x/y إحداثيات الصفحة (pageX/pageY) لمكان الصباع */
  celebrate: (x: number, y: number) => void;
};

/** 15 شكل قلب: ميل (درجة)، سماكة أفقية/عمودية، حجم، درجة بنفسجي */
const HEART_VARIANTS = [
  { tilt: -6, scaleX: 1.0, scaleY: 1.0, size: 118, color: '#C4B5FD' },
  { tilt: 5, scaleX: 1.12, scaleY: 1.04, size: 128, color: '#A855F7' },
  { tilt: -10, scaleX: 0.9, scaleY: 0.94, size: 108, color: '#F0ABFC' },
  { tilt: 8, scaleX: 1.16, scaleY: 1.08, size: 132, color: '#7C3AED' },
  { tilt: -4, scaleX: 0.96, scaleY: 1.06, size: 116, color: '#C084FC' },
  { tilt: 7, scaleX: 1.08, scaleY: 0.98, size: 124, color: '#E879F9' },
  { tilt: 0, scaleX: 0.94, scaleY: 0.92, size: 110, color: '#DDD6FE' },
  { tilt: -12, scaleX: 1.2, scaleY: 1.1, size: 136, color: '#9333EA' },
  { tilt: 11, scaleX: 0.88, scaleY: 0.9, size: 104, color: '#F5D0FE' },
  { tilt: -8, scaleX: 1.14, scaleY: 1.02, size: 130, color: '#A78BFA' },
  { tilt: 4, scaleX: 1.02, scaleY: 1.1, size: 120, color: '#D8B4FE' },
  { tilt: 13, scaleX: 1.1, scaleY: 0.96, size: 126, color: '#8B5CF6' },
  { tilt: -14, scaleX: 0.98, scaleY: 0.95, size: 112, color: '#E9D5FF' },
  { tilt: 6, scaleX: 1.22, scaleY: 1.12, size: 140, color: '#7E22CE' },
  { tilt: -3, scaleX: 0.92, scaleY: 0.88, size: 106, color: '#FAE8FF' },
] as const;

const PARTICLE_COLORS = [
  '#C4B5FD',
  '#A855F7',
  '#7C3AED',
  '#F0ABFC',
  '#7DD3FC',
  '#FFFFFF',
] as const;

const PARTICLE_COUNT = 48;
const DURATION_MS = 1650;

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
  variant: (typeof HEART_VARIANTS)[number];
  particles: ParticleParams[];
};

function makeParticles(): ParticleParams[] {
  const { width, height } = Dimensions.get('window');
  const maxDistance = Math.hypot(width, height) * 0.62;
  const particles: ParticleParams[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    // انتشار في كل الاتجاهات مع ميل لفوق، ومسافات متفاوتة
    // عشان الاحتفال يغطي الشاشة من غير ما يبقى دايرة منتظمة.
    const angle = Math.random() * Math.PI * 2;
    const reach = 0.25 + Math.random() * 0.75;
    particles.push({
      angle,
      distance: maxDistance * reach,
      size: 8 + Math.random() * 16,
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
}: {
  params: ParticleParams;
  originX: number;
  originY: number;
  progress: SharedValue<number>;
}) {
  const { angle, distance, size, delay, spin } = params;
  const style = useAnimatedStyle(() => {
    // تقدم الجسيم بعد تأخيره الصغير، مقصوص بين 0 و1
    const raw = (progress.value - delay) / (1 - delay);
    const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    // خروج سريع ثم تباطؤ، وبعدين جاذبية تنزّله
    const ease = 1 - (1 - t) * (1 - t);
    const x = Math.cos(angle) * distance * ease;
    const y =
      Math.sin(angle) * distance * ease - 120 * ease + 340 * t * t;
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

export const LikeCelebration = forwardRef<LikeCelebrationHandle>(
  function LikeCelebration(_props, ref) {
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

    useImperativeHandle(
      ref,
      () => ({
        celebrate: (x: number, y: number) => {
          keyRef.current += 1;
          setBurst({
            key: keyRef.current,
            x,
            y,
            variant: HEART_VARIANTS[nextVariantIndex()],
            particles: makeParticles(),
          });
          cancelAnimation(progress);
          progress.value = 0;
          progress.value = withTiming(
            1,
            { duration: DURATION_MS, easing: Easing.linear },
            (done) => {
              if (done) runOnJS(finish)();
            },
          );
          // أمان: لو كولباك النهاية ضاع لأي سبب، الطبقة تتفك
          // لوحدها بعد مدة الاحتفال — مفيش طبقة معلّقة أبدًا.
          if (safetyTimer.current) clearTimeout(safetyTimer.current);
          safetyTimer.current = setTimeout(finish, DURATION_MS + 250);
        },
      }),
      [finish, progress],
    );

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

    return (
      <Modal
        visible
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={finish}>
        <View pointerEvents="none" style={styles.layer}>
          {burst.particles.map((params, i) => (
            <Particle
              key={`${burst.key}-${i}`}
              params={params}
              originX={burst.x}
              originY={burst.y}
              progress={progress}
            />
          ))}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.bigHeart,
              {
                left: burst.x - variant.size / 2,
                top: burst.y - variant.size / 2,
                width: variant.size,
                height: variant.size,
              },
              heartStyle,
            ]}>
            <Ionicons name="heart" size={variant.size} color={variant.color} />
          </Animated.View>
        </View>
      </Modal>
    );
  },
);

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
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
