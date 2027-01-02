// DARKLINK — دوسة أيقونة الرئيسية وانت فيها (2026-12-27)
//
// المطلوب (نموذج Alex المعتمد): دوسة مكتملة على أيقونة
// الرئيسية وانت أصلًا فيها تطلعك فوق بنعومة وتحدّث
// المنشورات، زي فيسبوك. أما جاي من تبويب تاني فالتنقّل
// العادي بس: ترجع لنفس مكانك بلا تحميل ولا طلوع فوق —
// الصفحات حية في الـ pager وموضع التمرير محفوظ أصلًا.
//
// القرار نقي وقابل للاختبار هنا، والـ layout بيبعت الطلب
// بس لما الدوسة مكتملة وانت مستقر في الرئيسية فعلًا:
// - مسار غير الرئيسية (تبويب تاني/شاشة فوق التبويبات/
//   المجتمع) = تنقّل عادي، صفر طلب تحديث.
// - نية تنقّل معلّقة على الناتيف (انزلاق لتبويب تاني أو
//   سحبة يدوية) = دي مش «دوسة وانت فيها»، صفر طلب —
//   وإلا دوسة الرجوع للرئيسية أثناء الانزلاق كانت هتحدّث
//   وتطلع فوق بدل ما ترجع لمكانك.
// - الويب بلا pager وبلا نية: المسار وحده بيكفي، والـ
//   layout بيمنع تنقّل نفس المسار عشان الصفحة ما تتعادش.

export interface HomeTabPressState {
  /** رقم التبويب اللي اتداس (الرئيسية = 0). */
  pressedIndex: number;
  /** تبويب المسار الحالي، أو ‎-1 لشاشة بره التبويبات. */
  pathnameIndex: number;
  /** صفحة الـ pager المأمور بيها حاليًا (هدف آخر نية). */
  currentPage: number;
  /** فيه نية تنقّل معلّقة (انزلاق/سحبة لسه ما استقرتش)؟ */
  hasPending: boolean;
  /** الناتيف مع الـ pager؟ الويب والمجتمع بلا pager. */
  usePager: boolean;
}

export function shouldScrollRefreshHome(
  state: HomeTabPressState,
): boolean {
  if (state.pressedIndex !== 0) return false;
  if (state.pathnameIndex !== 0) return false;
  if (!state.usePager) return true;
  return state.currentPage === 0 && !state.hasPending;
}

// طلب الطلوع فوق + التحديث: الـ layout بيبعته والرئيسية
// بتسمعه. رقم تسلسل بيزيد مع كل طلب، والمشترك بيتبلّغ
// فورًا — مفيش حالة بتتخزن تتعاد على تركيب جديد، فالرجوع
// للرئيسية من تبويب تاني ما بيستقبلش طلب قديم.
type HomeTabPressListener = (seq: number) => void;

const listeners = new Set<HomeTabPressListener>();
let seqCounter = 0;

export function requestHomeTabScrollRefresh(): number {
  seqCounter += 1;
  const seq = seqCounter;
  for (const listener of listeners) listener(seq);
  return seq;
}

export function subscribeHomeTabScrollRefresh(
  listener: HomeTabPressListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
