import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';
import { cachedBlurhash, ensureBlurhash } from '../lib/media/blurhash';

/**
 * صورة منشور في إطار طولي ثابت 4:5 بعرض الشاشة كامل من الحافة
 * للحافة — قرار Alex 2026-12-20 (بيحل محل «الإطار على النسبة
 * الطبيعية مهما طالت» بتاع 2026-12-15):
 *
 * - الإطار دايمًا 4:5 (طولي: الارتفاع = العرض × 5/4) مهما كانت
 *   نسبة الصورة، فكل البوستات بنفس الارتفاع والفيد ثابت الإيقاع
 *   بلا قفزات عند القياس.
 * - الصورة كاملة جوّه الإطار بلا أي قصّ: contentFit="contain"
 *   دايمًا (مقابل resizeMode="contain")، سواء أعرض من الإطار
 *   (فراغ فوق وتحت) أو أطول منه (فراغ على الجناب).
 * - الفراغ بيتعبّى بنسخة مموهة مكبّرة من نفس الصورة (cover +
 *   blurRadius) فوق لون الثيم كأساس، مع تعتيم خفيف يفصل الصورة
 *   الأصلية عن الخلفية. اختيار التمويه بدل لون الثيم وحده:
 *   أجمل بصريًا (ألوان الفراغ من الصورة نفسها، بلا شرائط فاضية
 *   حادة) وهو النمط المعتاد في تطبيقات الصور.
 * - كلفة الأداء محدودة بالتصميم: الخلفية المموهة بتترندر بس لما
 *   فيه فراغ فعلي (النسبة اتقاست ومختلفة عن 4:5)، ونفس الرابط
 *   فمفيش تحميل شبكة إضافي (كاش memory-disk مشترك)، والتمويه
 *   ناتيف من expo-image بلا BlurView ولا شغل JS. قبل القياس أو
 *   لو الصورة 4:5 بالضبط: طبقة واحدة ولون الثيم تحتها بس.
 *   لو ظهر تقطيع في الفيد على أجهزة ضعيفة، حذف كتلة الخلفية
 *   بيرجع لشرائط لون الثيم من غير أي تغيير تاني.
 * - حواف حادة بلا إطار ولا زوايا دائرية (قاعدة الميديا الثابتة).
 */

/** نسبة إطار صور البوستات الثابتة — طولي 4:5 (عرض/ارتفاع) */
export const POST_IMAGE_FRAME_RATIO = 4 / 5;

/** الاسم القديم لنفس النسبة — باقي للتوافق مع المستدعين الحاليين */
export const DEFAULT_FRAME_RATIO = POST_IMAGE_FRAME_RATIO;

/** كاش نسب الوسائط بالذاكرة: رابط → نسبة طبيعية (عرض/ارتفاع) */
export const mediaRatioCache = new Map<string, number>();

/**
 * نسبة إطار الميديا في البوست: ثابتة 4:5 مهما كانت النسبة
 * الطبيعية (الوسيط باقي للتوافق مع المستدعين، ومبيأثرش).
 * فيديو الكاروسيل بيستخدم نفس الدالة في PostCard، فالكاروسيل
 * المختلط (صور وفيديو) بيبقى كله بنفس إطار 4:5 وارتفاع موحّد،
 * زي فيديو التغذية المفرد في ReelVideo بالضبط.
 */
export function frameRatioFor(_naturalRatio?: number): number {
  return POST_IMAGE_FRAME_RATIO;
}

export function NaturalImage({
  uri,
  cacheKey,
  onNaturalRatio,
  style,
}: {
  uri: string;
  /**
   * مفتاح كاش ثابت (مسار الوسائط) بدل الرابط الموقّع المتغيّر:
   * من غيره كل رابط موقّع جديد = مفتاح جديد فالصورة بتتنزّل من
   * الأول رغم إنها في كاش القرص. الخلفية المموّهة بتشارك نفس
   * المفتاح (نفس البيانات، التمويه عند الرسم بس).
   */
  cacheKey?: string;
  /**
   * مهجورة: الإطار بقى ثابت 4:5 دايمًا، فأي نسبة مفروضة من
   * برّه (كاروسيل PostCard) بتتجاهل. باقية في النوع بس عشان
   * المستدعين الحاليين ميكسروش لحد ما تتشال من عندهم.
   */
  frameRatio?: number;
  /** بيتنادى بالنسبة الطبيعية أول ما تتقاس */
  onNaturalRatio?: (ratio: number) => void;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  // النسبة مربوطة بالرابط نفسه عشان إعادة استخدام المكوّن برابط جديد
  // (recycling) متورّثش نسبة الصورة اللي قبلها
  const [measured, setMeasured] = useState<
    { uri: string; ratio: number } | undefined
  >(undefined);
  const ratioKey = cacheKey ?? uri;
  // BlurHash من الكاش المحلي (اتولّد بعد أول تحميل) — placeholder
  // ضبابي ملون بدل فراغ، من غير أي تحميل شبكة إضافي.
  const [generated, setGenerated] = useState<
    { key: string; hash: string } | undefined
  >(undefined);
  const blurhash =
    generated && generated.key === cacheKey
      ? generated.hash
      : cachedBlurhash(cacheKey);
  const naturalRatio =
    measured?.uri === uri ? measured.ratio : mediaRatioCache.get(ratioKey);
  // فراغ فعلي حوالين الصورة؟ بس ساعتها نرندر الخلفية المموهة.
  // قبل القياس مفيش خلفية (لون الثيم بس)، وصورة 4:5 بالضبط
  // بتملأ الإطار فمفيش فراغ يتعبّى أصلًا.
  const hasLetterbox =
    naturalRatio !== undefined &&
    Math.abs(naturalRatio - POST_IMAGE_FRAME_RATIO) > 0.002;

  return (
    <View
      style={[
        {
          width: '100%',
          aspectRatio: POST_IMAGE_FRAME_RATIO,
          borderRadius: 0,
          overflow: 'hidden',
          backgroundColor: colors.surfaceLight,
        },
        style,
      ]}>
      {hasLetterbox ? (
        <>
          {/* نسخة مموهة مكبّرة من نفس الصورة تملأ الفراغ — cover
              هنا للخلفية بس، الصورة الأصلية تحتها contain كاملة.
              scale بيخفي حافة التمويه الشفافة عند الأطراف. */}
          <Image
            source={{ uri, cacheKey }}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              start: 0,
              end: 0,
              borderRadius: 0,
              transform: [{ scale: 1.2 }],
            }}
            contentFit="cover"
            blurRadius={40}
            cachePolicy="memory-disk"
            // الخلفية تجميلية: أولوية منخفضة فالصورة الأصلية
            // تسبقها في طابور التحميل/الفك
            priority="low"
            allowDownscaling
            recyclingKey={`${ratioKey}#backdrop`}
            pointerEvents="none"
          />
          {/* تعتيم خفيف فوق الخلفية عشان حدود الصورة الأصلية تبان */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              start: 0,
              end: 0,
              backgroundColor: 'rgba(0, 0, 0, 0.18)',
            }}
          />
        </>
      ) : null}
      <Image
        source={{ uri, cacheKey }}
        style={{ width: '100%', height: '100%', borderRadius: 0 }}
        contentFit="contain"
        placeholder={blurhash ? { blurhash } : undefined}
        placeholderContentFit="cover"
        transition={150}
        cachePolicy="memory-disk"
        // فكّ على مقاس الإطار (مصغّرة عند العرض) بدل الأصل كامل
        // الدقة في الذاكرة — صريح هنا عشان ما يتشالش بالغلط
        allowDownscaling
        recyclingKey={ratioKey}
        onLoad={(e) => {
          const { width, height } = e.source;
          if (width > 0 && height > 0) {
            const r = width / height;
            mediaRatioCache.set(ratioKey, r);
            setMeasured({ uri, ratio: r });
            onNaturalRatio?.(r);
          }
          // توليد BlurHash من نسخة الكاش المحلية للمرة الجاية
          void ensureBlurhash(cacheKey).then((h) => {
            if (h && cacheKey) setGenerated({ key: cacheKey, hash: h });
          });
        }}
      />
    </View>
  );
}
