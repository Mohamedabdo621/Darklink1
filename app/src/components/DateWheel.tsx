// DARKLINK — عجلة تاريخ ميلاد ناعمة بلا نطة (2026-12-17، النموذج المعتمد):
// - الشكل بيتغير باستمرار مع موضع السكرول (شفافية وحجم متدرجين من
//   Animated scrollY) — مفيش قفزة خط/وزن لما القيمة «تتختار».
// - مفيش settle بيحارب الزخم: الـ snap هو اللي بيستقر، والقيمة بتتثبت
//   مرة واحدة لما الحركة تقف (momentum end / drag end من غير زخم).
// - دوسة على رقم = انزلاق ناعم له (scrollToOffset animated)، وتقييد
//   اليوم بأيام الشهر بينزلق برضه — عمره ما بينط.
// - القيمة الحية أثناء اللف بتتحدث بس لما الرقم المركزي يتغير فعلًا،
//   من غير إعادة رسم العجلة كلها (الصفوف memo والحركة على الـ native driver).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  type FlatList,
  StyleSheet,
  TouchableOpacity,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import type { ThemeColors } from '../theme';

export const WHEEL_ITEM = 56;
export const WHEEL_HEIGHT = 280;
const WHEEL_PAD = (WHEEL_HEIGHT - WHEEL_ITEM) / 2;

const WheelItem = React.memo(function WheelItem({
  item,
  index,
  scrollY,
  colors,
  onPress,
}: {
  item: number;
  index: number;
  scrollY: Animated.Value;
  colors: ThemeColors;
  onPress: (index: number) => void;
}) {
  // مسافة الرقم عن المركز بالبكسل → شفافية وحجم ولون متدرجين باستمرار
  // (نفس منحنى النموذج: opacity 1→.10 و scale 1→.835 على 3 خطوات).
  const inputRange = useMemo(
    () => [
      (index - 3) * WHEEL_ITEM,
      (index - 2) * WHEEL_ITEM,
      (index - 1) * WHEEL_ITEM,
      index * WHEEL_ITEM,
      (index + 1) * WHEEL_ITEM,
      (index + 2) * WHEEL_ITEM,
      (index + 3) * WHEEL_ITEM,
    ],
    [index],
  );
  const opacity = scrollY.interpolate({
    inputRange,
    outputRange: [0.1, 0.4, 0.7, 1, 0.7, 0.4, 0.1],
    extrapolate: 'clamp',
  });
  const scale = scrollY.interpolate({
    inputRange,
    outputRange: [0.835, 0.89, 0.945, 1, 0.945, 0.89, 0.835],
    extrapolate: 'clamp',
  });
  const color = scrollY.interpolate({
    inputRange: [(index - 0.5) * WHEEL_ITEM, index * WHEEL_ITEM, (index + 0.5) * WHEEL_ITEM],
    outputRange: [colors.muted, colors.text, colors.muted],
    extrapolate: 'clamp',
  });
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={() => onPress(index)}
      style={styles.item}>
      <Animated.Text
        style={[styles.itemText, { color, opacity, transform: [{ scale }] }]}>
        {item}
      </Animated.Text>
    </TouchableOpacity>
  );
});

export function DateWheel({
  values,
  value,
  onChange,
  flex,
  colors,
  label,
}: {
  values: number[];
  value: number;
  onChange: (v: number) => void;
  flex: number;
  colors: ThemeColors;
  label: string;
}) {
  const listRef = useRef<FlatList<number>>(null);
  const index = Math.max(0, values.indexOf(value));
  const lastIndex = useRef(index);
  const [scrollY] = useState(() => new Animated.Value(index * WHEEL_ITEM));
  // المستخدم ماسك/بيلف العجلة دلوقتي — المزامنة الخارجية تستنى لما يقف
  const interacting = useRef(false);

  // مزامنة خارجية (اليوم اتقيّد بأيام الشهر مثلًا): انزلاق ناعم،
  // وبس لو المستخدم مش بيلف العجلة دي بنفسه دلوقتي.
  useEffect(() => {
    if (index !== lastIndex.current && !interacting.current) {
      lastIndex.current = index;
      listRef.current?.scrollToOffset({
        offset: index * WHEEL_ITEM,
        animated: true,
      });
    }
  }, [index]);

  const commitAt = useCallback(
    (y: number) => {
      const idx = Math.max(
        0,
        Math.min(values.length - 1, Math.round(y / WHEEL_ITEM)),
      );
      if (idx !== lastIndex.current) {
        lastIndex.current = idx;
        if (values[idx] !== value) onChange(values[idx]);
      }
    },
    [values, value, onChange],
  );

  // اختيار حي: العمر والتاريخ يتحدثوا مع الإصبع، بس لما الرقم
  // المركزي يتغير فعلًا — مش مع كل بكسل. الـ listener ثابت وبيقرأ
  // أحدث commitAt من ref عشان Animated.event ميتبنيش كل ريندر.
  const commitRef = useRef(commitAt);
  useEffect(() => {
    commitRef.current = commitAt;
  }, [commitAt]);
  /* eslint-disable react-hooks/refs -- الـ listener بيشتغل مع السكرول مش وقت الرسم */
  const [onScroll] = useState(() =>
    Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
      useNativeDriver: true,
      listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        commitRef.current(e.nativeEvent.contentOffset.y);
      },
    }),
  );
  /* eslint-enable react-hooks/refs */

  const pressItem = useCallback(
    (i: number) => {
      // دوسة على رقم: انزلاق ناعم له — القيمة بتتثبت في الطريق
      // من onScroll لما الرقم يعدي المركز، من غير نطة شكل.
      listRef.current?.scrollToOffset({
        offset: i * WHEEL_ITEM,
        animated: true,
      });
    },
    [],
  );

  return (
    <Animated.FlatList
      ref={listRef}
      data={values}
      keyExtractor={(v) => String(v)}
      style={{ flex, height: WHEEL_HEIGHT }}
      contentContainerStyle={{ paddingVertical: WHEEL_PAD }}
      showsVerticalScrollIndicator={false}
      snapToInterval={WHEEL_ITEM}
      decelerationRate={0.992}
      nestedScrollEnabled
      initialScrollIndex={index}
      getItemLayout={(_, i) => ({
        length: WHEEL_ITEM,
        offset: WHEEL_ITEM * i,
        index: i,
      })}
      onScroll={onScroll}
      scrollEventThrottle={16}
      onScrollBeginDrag={() => {
        interacting.current = true;
      }}
      onMomentumScrollEnd={(e) => {
        interacting.current = false;
        commitAt(e.nativeEvent.contentOffset.y);
      }}
      onScrollEndDrag={(e) => {
        // لو في زخم، سيب العجلة تكمل وتستقر في onMomentumScrollEnd —
        // التدخل هنا كان بيحارب الزخم ويعمل النطة.
        if (Math.abs(e.nativeEvent.velocity?.y ?? 0) < 0.4) {
          interacting.current = false;
          commitAt(e.nativeEvent.contentOffset.y);
        }
      }}
      accessibilityLabel={label}
      renderItem={({ item, index: i }: { item: number; index: number }) => (
        <WheelItem
          item={item}
          index={i}
          scrollY={scrollY}
          colors={colors}
          onPress={pressItem}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  item: { height: WHEEL_ITEM, alignItems: 'center', justifyContent: 'center' },
  // مقاس ووزن ثابتين — الحجم الظاهر بييجي من scale المتدرج بس،
  // فمفيش قفزة خط لما الرقم يوصل المركز.
  itemText: { fontSize: 25, fontWeight: '800' },
});
