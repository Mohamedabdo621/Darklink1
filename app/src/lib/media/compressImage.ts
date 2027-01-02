import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'react-native';

export interface CompressOptions {
  /** أطول ضلع في الصورة الناتجة بالبكسل — الصورة بتصغّر مع الحفاظ على نسبة الأبعاد. */
  maxSide: number;
  /** جودة WebP من 0 إلى 1. */
  quality: number;
}

/**
 * ضغط صورة محلية: تصغير بحيث لا يتجاوز أطول ضلع `maxSide` (مع الحفاظ
 * على نسبة الأبعاد) وحفظها WebP بالجودة المطلوبة — أصغر بكتير من
 * JPEG بنفس الجودة البصرية، فرفع أسرع ومساحة وبيانات أقل. لو
 * المنصة رفضت WebP بنقع على JPEG، والضغط عمره ما يكسر رفع.
 *
 * بيستخدم الـ builder API الحالي في expo-image-manipulator (SDK 58):
 * `ImageManipulator.manipulate()` مع `maxWidth/maxHeight` عند التحميل
 * (downsample أثناء فك التشفير — الصورة الكاملة مش بتتحمل في الذاكرة)،
 * ولو منصة تجاهلت التلميح بيتعمل resize صريح من أبعاد الصورة الفعلية.
 *
 * عند أي فشل (صيغة غير مدعومة، خطأ native، ...) بيرجع الـ URI الأصلي
 * من غير أي تغيير — الضغط عمره ما يكسر رفع.
 */
export async function compressImage(uri: string, options: CompressOptions): Promise<string> {
  const { maxSide, quality } = options;
  try {
    if (!uri || maxSide <= 0 || quality <= 0 || quality > 1) return uri;
    // صورة WebP أصلًا ضمن الحد: ارفعها كما هي — إعادة الترميز هنا
    // ضغط مزدوج بياكل الجودة من غير أي فايدة في الحجم.
    if (/\.webp(?:\?.*)?$/i.test(uri)) {
      const size = await new Promise<{ width: number; height: number } | null>(
        (resolve) => {
          Image.getSize(
            uri,
            (width, height) => resolve({ width, height }),
            () => resolve(null),
          );
        },
      );
      if (size && Math.max(size.width, size.height) <= maxSide) return uri;
    }
    // Downsample أثناء التحميل: الناتج محصور في مربع maxSide×maxSide
    // مع الحفاظ على نسبة الأبعاد، ومن غير تكبير للصور الأصغر.
    let ref = await ImageManipulator.manipulate(uri, {
      maxWidth: maxSide,
      maxHeight: maxSide,
    }).renderAsync();
    // ضمان إضافي: لو منصة تجاهلت تلميح التحميل، صغّر صراحةً.
    const longest = Math.max(ref.width, ref.height);
    if (longest > maxSide) {
      const scale = maxSide / longest;
      ref = await ImageManipulator.manipulate(ref)
        .resize({
          width: Math.max(1, Math.round(ref.width * scale)),
          height: Math.max(1, Math.round(ref.height * scale)),
        })
        .renderAsync();
    }
    try {
      const out = await ref.saveAsync({ format: SaveFormat.WEBP, compress: quality });
      if (out.uri) return out.uri;
    } catch {
      // منصة بلا WebP — JPEG بديل آمن
    }
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: quality });
    return out.uri || uri;
  } catch {
    return uri;
  }
}
