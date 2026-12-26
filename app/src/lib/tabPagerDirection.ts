// DARKLINK — منطق تقدّم صفحات الـ pager الأصلي (2026-12-27)
//
// السحب نفسه بقى ملك react-native-pager-view الناتيف (Compose
// على أندرويد / TabView على iOS): هو اللي بيقفل الاتجاه، فالتمرير
// العمودي بميلة جانبية ما يبدّلش التبويب، والسحبة الأفقية
// الواضحة تبدّل صفحة واحدة وتستقر عليها بنعومة ناتيف. مفيش
// إيماءة يدوية هنا ولا في TabPager.native.tsx بعد كده.
//
// اللي فاضل عندنا حساب واحد بس: تحويل حدث onPageScroll الناتيف
// (position + offset) لتقدّم منطقي 0..عدد-1 تقراه الكبسولة على
// UI thread في نفس الفريم:
// - أندرويد (LTR وRTL): position/offset منطقيين أصلًا بترتيب
//   التبويبات (الرئيسية=0)، فالتقدّم = position + offset.
// - iOS في RTL: position بيتحسب من الشمال فيزيائيًا، بينما
//   setPage/onPageSelected بترتيب القراءة (الرئيسية=0 على
//   اليمين)، فلازم مرآة: التقدّم = (عدد-1) − (position+offset).
// - القصّ على [0, عدد-1] دايمًا: أي overscroll/تقريب عند
//   الطرفين ما يهربش بالكبسولة بره الشريط.
//
// الملف نقي (بلا React Native) عشان يتختبر بـ node مباشرة
// (scripts/tab-pager-direction.test.mjs). الـ worklet في
// TabPager.native.tsx بيكرّر نفس الحساب inline — ممنوع استدعاء
// دوال JS عادية من جوه worklet (كراش تاريخي)، فأي تعديل هنا
// لازم ينعكس هناك والعكس.

/** قصّ رقم صفحة على المجال الصحيح لعدد الصفحات. */
export function clampPagerPage(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(Math.round(index), 0), count - 1);
}

/**
 * التقدّم المنطقي المستمر من حدث onPageScroll الناتيف.
 * mirror=true على iOS RTL بس (position فيزيائي من الشمال).
 */
export function pagerProgressFromScroll(
  position: number,
  offset: number,
  count: number,
  mirror: boolean,
): number {
  if (count <= 0) return 0;
  const raw = position + offset;
  const logical = mirror ? count - 1 - raw : raw;
  return Math.min(Math.max(logical, 0), count - 1);
}

/** أقرب صفحة لتقدّم مستمر — للأيقونة النشطة أثناء السحب. */
export function nearestPagerPage(progress: number, count: number): number {
  return clampPagerPage(progress, count);
}

/**
 * الصفحة المستقرة لو التقدّم واقف عليها بالظبط (لبوابة تشغيل
 * الفيديو)، أو null وهو لسه بيتحرك بين صفحتين.
 */
export function settledPagerPage(
  progress: number,
  count: number,
): number | null {
  const nearest = nearestPagerPage(progress, count);
  return Math.abs(progress - nearest) < 0.001 ? nearest : null;
}
