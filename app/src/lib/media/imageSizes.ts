// DARKLINK — مقاسات الصور على قد العرض الفعلي (مصدر واحد).
// الصورة الأصلية ممكن تكون 4000px والشاشة بتعرضها ~1080px:
// نبعت نسخة على قد العرض فتفتح أسرع وتاكل نت وذاكرة أقل،
// والجودة البصرية زي ما هي (WebP بجودة مدروسة لكل استخدام).
import type { CompressOptions } from './compressImage';

export const IMAGE_SIZES = {
  /** بوستات الفييد والعارض: عرض الشاشة الكامل + هامش تكبير */
  post: { maxSide: 1920, quality: 0.85 },
  /** صور الشات: فقاعة أصغر من الفييد، والعارض عند الدوس */
  chat: { maxSide: 1600, quality: 0.85 },
  /** ستوري ملء الشاشة 9:16 على أندرويد حديث */
  story: { maxSide: 1920, quality: 0.88 },
  /** صورة الملف: أكبر عرض لها ~104dp، فـ512px تكفي 3x */
  avatar: { maxSide: 512, quality: 0.85 },
} as const satisfies Record<string, CompressOptions>;
