// DARKLINK — هياكل تحميل (Skeleton) مشتركة
// بتستخدم بدل أي بيانات وهمية أثناء التحميل: لا "0 جواهر" ولا "مفيش
// محادثات" قبل ما الجلب يرجع فعلًا. وميض خفيف (opacity) مش شريط متحرك.
import React, { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

export function Skeleton({
  width,
  height,
  borderRadius = 12,
  style,
}: {
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.55));
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.55, duration: 750, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={[
        {
          width: width ?? '100%',
          height: height ?? 16,
          borderRadius,
          backgroundColor: colors.surfaceLight,
          opacity,
        },
        style,
      ]}
    />
  );
}

/** سطر نص هيكلي */
export function SkeletonLine({ width = '80%' }: { width?: number | string }) {
  return <Skeleton width={width} height={14} borderRadius={7} />;
}

/** صف محادثة هيكلي (أفاتار + سطرين) */
export function SkeletonChatRow() {
  return (
    <View style={styles.chatRow}>
      <Skeleton width={56} height={56} borderRadius={28} />
      <View style={{ flex: 1, gap: 8 }}>
        <Skeleton width="55%" height={14} borderRadius={7} />
        <Skeleton width="85%" height={12} borderRadius={6} />
      </View>
    </View>
  );
}

/** بطاقة بوست هيكلية */
export function SkeletonPost() {
  // نفس هيكل المنشور الحقيقي: بلا كارت، نص بهوامش وميديا كاملة
  // العرض حوافها حادة (شاشات الفيد edgeToEdge زي PostCard)
  return (
    <View style={styles.post}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: spacing.md,
        }}>
        <Skeleton width={44} height={44} borderRadius={22} />
        <Skeleton width="40%" height={14} borderRadius={7} />
      </View>
      <View style={{ paddingHorizontal: spacing.md, gap: 10 }}>
        <Skeleton width="100%" height={14} borderRadius={7} />
        <Skeleton width="70%" height={14} borderRadius={7} />
      </View>
      <Skeleton height={260} borderRadius={0} style={styles.postMedia} />
    </View>
  );
}

/** قائمة هيكلية عامة (n صفوف محادثة) */
export function SkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <View style={{ gap: 4 }}>
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonChatRow key={i} />
      ))}
    </View>
  );
}


/** هيكل الرئيسية لفتح فوري بلا شاشة أيقونة (2026-12-17): أول ما
 *  التطبيق يفتح يبان هيكل الرئيسية على طول (هيدر + ستوري + بوستات
 *  + تبويبات)، وبعده المحتوى — مفيش أيقونة ولا اسم ولا نقط تحميل. */
export function HomeSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.homeHead}>
        <Skeleton width={34} height={34} borderRadius={17} />
        <Text style={[styles.homeLogo, { color: colors.text }]}>DARKLINK</Text>
        <Skeleton width={34} height={34} borderRadius={17} />
      </View>
      <View style={styles.homeStories}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} width={62} height={62} borderRadius={31} />
        ))}
      </View>
      <SkeletonPost />
      <SkeletonPost />
      <View style={[styles.homeTabs, { backgroundColor: colors.tabBar }]}>
        {['الرئيسية', 'المحادثات', 'البحث', 'البروفايل'].map((label, i) => (
          <Text
            key={label}
            style={{
              color: i === 0 ? colors.tabActiveFg : colors.muted,
              fontSize: fonts.sizes.xs,
              fontWeight: i === 0 ? '800' : '600',
            }}>
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  post: {
    gap: 12,
    marginBottom: 24,
  },
  postMedia: {},
  homeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  homeLogo: { fontSize: fonts.sizes.lg, fontWeight: '900', letterSpacing: 2 },
  homeStories: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  homeTabs: {
    position: 'absolute',
    start: 14,
    end: 14,
    bottom: 14,
    height: 56,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
});
