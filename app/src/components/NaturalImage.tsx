import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';

/**
 * صورة منشور بعرض الشاشة كامل من الحافة للحافة، بنسبتها الطبيعية
 * ومن غير أي قصّ — قرار Alex 2026-12-15 («الصورة كاملة مهما طالت»).
 *
 * - النسبة بتتقاس من onLoad (أبعاد المصدر) وبتتخزن في كاش بالذاكرة
 *   مفتاحه رابط الصورة، فقفزة الارتفاع بتحصل مرة واحدة بس لأول ظهور.
 * - قبل التحميل إطار افتراضي 4:5، وبعد القياس الإطار على النسبة
 *   الطبيعية نفسها مهما طالت الصورة — بلا سقف، فتملأ الجناب كاملة
 *   من غير قص ولا فراغ جانبي.
 * - حواف حادة بلا إطار ولا زوايا دائرية (قاعدة الميديا الثابتة).
 */

/** النسبة الافتراضية للإطار قبل تحميل الصورة وقياس نسبتها — 4:5 */
export const DEFAULT_FRAME_RATIO = 4 / 5;

/** كاش نسب الوسائط بالذاكرة: رابط → نسبة طبيعية (عرض/ارتفاع) */
export const mediaRatioCache = new Map<string, number>();

/** نسبة الإطار: النسبة الطبيعية كما هي مهما طالت، والافتراضية قبل القياس */
export function frameRatioFor(naturalRatio: number | undefined): number {
  if (!naturalRatio || !Number.isFinite(naturalRatio) || naturalRatio <= 0) {
    return DEFAULT_FRAME_RATIO;
  }
  return naturalRatio;
}

export function NaturalImage({
  uri,
  frameRatio,
  onNaturalRatio,
  style,
}: {
  uri: string;
  /** نسبة إطار مفروضة من برّه (الكاروسيل: نسبة أول صورة) — من غيرها نسبة الصورة نفسها */
  frameRatio?: number;
  /** بيتنادى بالنسبة الطبيعية أول ما تتقاس (الكاروسيل بياخد نسبة أول صورة) */
  onNaturalRatio?: (ratio: number) => void;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  // النسبة مربوطة بالرابط نفسه عشان إعادة استخدام المكوّن برابط جديد
  // (recycling) متورّثش نسبة الصورة اللي قبلها
  const [measured, setMeasured] = useState<
    { uri: string; ratio: number } | undefined
  >(undefined);
  const naturalRatio =
    measured?.uri === uri ? measured.ratio : mediaRatioCache.get(uri);
  const ratio = frameRatio ?? frameRatioFor(naturalRatio);
  // نسبة الصورة مختلفة عن الإطار (عنصر كاروسيل نسبته غير نسبة
  // أول صورة) → contain كاملة بفراغ هادي؛ الإطار بنفس
  // نسبتها → cover بلا أي قص فعليًا. لا قصّ في أي حالة.
  const ratioDiffers =
    naturalRatio !== undefined && Math.abs(naturalRatio - ratio) > 0.01;

  return (
    <View
      style={[
        {
          width: '100%',
          aspectRatio: ratio,
          borderRadius: 0,
          backgroundColor: colors.surfaceLight,
        },
        style,
      ]}>
      <Image
        source={{ uri }}
        style={{ width: '100%', height: '100%', borderRadius: 0 }}
        contentFit={ratioDiffers ? 'contain' : 'cover'}
        cachePolicy="memory-disk"
        recyclingKey={uri}
        onLoad={(e) => {
          const { width, height } = e.source;
          if (width > 0 && height > 0) {
            const r = width / height;
            mediaRatioCache.set(uri, r);
            setMeasured({ uri, ratio: r });
            onNaturalRatio?.(r);
          }
        }}
      />
    </View>
  );
}
