// DARKLINK — منطق اتجاه سحبة تبويبات الـ pager (بند 2026-12-20/1)
//
// القاعدة المعتمدة: التمرير العمودي بميلة جانبية بسيطة لا يبدّل
// التبويب أبدًا. التبديل فقط بسحبة أفقية مقصودة، واتجاه اللمسة
// يتقفل مبكرًا عند أول قرار:
//   أفقي  ⇔  |dx| ≥ 24  و  |dx| > 1.73 × |dy|
// (زاوية أضيق من ~30° عن الأفقي). لو وصل |dx| لـ24 من غير ما
// يحقق النسبة، أو وصل |dy| لـ24 قبلها، اللمسة عمودية لباقي
// عمرها — حتى لو مال الإصبع جانبيًا بعد كده في نفس اللمسة.
//
// الملف ده نقي (بلا React Native) عشان يتختبر بـ node مباشرة
// (scripts/tab-pager-direction.test.mjs). الـ worklets في
// TabPager.native.tsx بتكرّر نفس الحساب inline بنفس الثوابت
// المستوردة من هنا — ممنوع استدعاء دوال JS عادية من جوه worklet
// (كراش تاريخي: animateTo)، فأي تعديل هنا لازم ينعكس هناك.

/** مسافة قفل الاتجاه المبكر (نقطة) */
export const PAGER_DIRECTION_LOCK_DISTANCE = 24;
/** نسبة الهيمنة الأفقية المطلوبة عند القفل */
export const PAGER_DIRECTION_LOCK_RATIO = 1.73;
/** مقاومة السحب بعد أول/آخر صفحة */
export const PAGER_EDGE_RESISTANCE = 0.35;
/** سرعة إفلات (نقطة/ثانية) تعتبر فلينج لصفحة واحدة */
export const PAGER_FLING_VELOCITY = 500;

export type PagerDirectionDecision = 'pending' | 'horizontal' | 'vertical';

/**
 * قرار اتجاه لمسة واحدة من إزاحتها الكلية عن نقطة البداية.
 * 'pending' = لسه ما وصلتش لمسافة القفل، اللمسة ما تلمسش حاجة
 * (الضغطة والتمرير العمودي يعدّوا زي ما هما).
 */
export function decidePagerDirection(
  dx: number,
  dy: number,
): PagerDirectionDecision {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX >= PAGER_DIRECTION_LOCK_DISTANCE) {
    return absX > PAGER_DIRECTION_LOCK_RATIO * absY
      ? 'horizontal'
      : 'vertical';
  }
  if (absY >= PAGER_DIRECTION_LOCK_DISTANCE) return 'vertical';
  return 'pending';
}

/**
 * تقدّم الصفحات المنطقي (0..count-1) أثناء سحبة أفقية مقفولة.
 * activationDx هي إزاحة لحظة القفل: بتتخصم عشان الصفحة ما تنطّش
 * 24 نقطة أول ما الإيماءة تتفعّل. في العربي السحب يمين (+dx)
 * يقدّم للتبويب التالي، وفي الإنجليزي السحب شمال (-dx).
 * السحبة الواحدة تحرّك المجاورة فقط: التقدّم مقصوص على
 * [صفحة البداية −1، +1] مهما طالت السحبة، فصفحة أبعد ما
 * تتكشفش أبدًا في نفس اللمسة. بعد الطرفين (أول/آخر صفحة)
 * المقاومة بتخفف الإزاحة بدل ما تقطعها فجأة.
 */
export function dragPagerProgress(
  startProgress: number,
  translationX: number,
  activationDx: number,
  pageWidth: number,
  rtl: boolean,
  count: number,
): number {
  if (pageWidth <= 0 || count <= 0) return startProgress;
  const effectiveDx = translationX - activationDx;
  const raw = rtl
    ? startProgress + effectiveDx / pageWidth
    : startProgress - effectiveDx / pageWidth;
  const base = Math.round(startProgress);
  const neighborClamped = Math.min(Math.max(raw, base - 1), base + 1);
  const max = count - 1;
  if (neighborClamped < 0) return neighborClamped * PAGER_EDGE_RESISTANCE;
  if (neighborClamped > max) {
    return max + (neighborClamped - max) * PAGER_EDGE_RESISTANCE;
  }
  return neighborClamped;
}

/**
 * صفحة الاستقرار عند الإفلات: فلينج سريع يروح صفحة في اتجاهه،
 * غير كده أقرب صفحة — وبحد أقصى صفحة واحدة عن صفحة بداية
 * السحبة في الحالتين (سحبة = نقلة). velocityX فيزيائية
 * (موجبة = يمين) زي ما بتيجي من الإيماءة.
 */
export function settlePagerTarget(
  progress: number,
  velocityX: number,
  pageWidth: number,
  rtl: boolean,
  count: number,
  startPage: number,
): number {
  const max = Math.max(0, count - 1);
  if (pageWidth <= 0) return Math.min(Math.max(startPage, 0), max);
  const logicalVelocityX = rtl ? velocityX : -velocityX;
  let target: number;
  if (Math.abs(velocityX) >= PAGER_FLING_VELOCITY) {
    target =
      logicalVelocityX > 0
        ? Math.floor(progress) + 1
        : Math.ceil(progress) - 1;
  } else {
    target = Math.round(progress);
  }
  const base = Math.round(startPage);
  return Math.min(Math.max(target, base - 1, 0), base + 1, max);
}
