// DARKLINK — قفل مشترك لسحب التبويبات
// لما صف محادثة بيتسحب (Swipeable مفتوح/بيتسحب)، سحبة التبويبات
// (TabSwipe) لازم تستنى — وإلا السحبة الواحدة بتنفّذ الاتنين مع بعض
// (الصف بيتفتح والتبويب بيتبدّل) وده التهنيج اللي كان بيحصل.

// تنقّل التبويبات عند الطلب — كل TabSwipe بيسجّل go() بتاعه بمفتاح
// التبويب بتاعه (التبويبات كلها mounted مع بعض فالمفتاح ضروري).
// سحبة سريعة على صف شات بتناديه عند الإفلات (سرعة الصف متسجلة في
// ووركلت) عشان الفلينج نفسه مبيتفعلش لما الصف ياخد الإيماءة.
// ملحوظة: تمرير الفلينج لـ Swipeable كـ simultaneousWith/requireToFail
// متنفعش — الفلينج كلاسيك (Gesture.Fling) والـ Swipeable بيستنى
// v3 gestures (من غير gestureRelations فبيكراش)، والفلينج بيتحدد
// عند رفع الصباع فالصف كان هيتجمد طول السحبة.
const tabSwipeGoByTab = new Map<string, (dir: 1 | -1) => void>();

export function registerTabSwipeGo(tab: string, go: (dir: 1 | -1) => void) {
  tabSwipeGoByTab.set(tab, go);
}

export function requestTabSwipe(tab: string, dir: 1 | -1) {
  tabSwipeGoByTab.get(tab)?.(dir);
}

// القفل الصلب: سحبة أفقية جوه المحتوى (كاروسيل الصور في PostCard)
// لازم تمنع تبديل التبويب تمامًا وهي شغالة — الكاروسيل هو صاحب السحبة.
// تفاعلي (إصلاح تعارض السحب 2026-12-11): مستمعين بدل الفحص الدوري —
// القفل بيوصل للـ layout في نفس لحظة اللمسة، فالسحبة السريعة (<300ms)
// مبتلحقش تسرق الإيماءة من الكاروسيل.
let rowSwipeActive = false;
const rowSwipeListeners = new Set<(locked: boolean) => void>();

export function setTabSwipeLocked(locked: boolean) {
  if (rowSwipeActive === locked) return;
  rowSwipeActive = locked;
  rowSwipeListeners.forEach((fn) => fn(locked));
}

export function isTabSwipeLocked() {
  return rowSwipeActive;
}

/** اشتراك في تغييرات القفل — بيرجع دالة إلغاء الاشتراك. */
export function subscribeTabSwipeLock(listener: (locked: boolean) => void): () => void {
  rowSwipeListeners.add(listener);
  return () => {
    rowSwipeListeners.delete(listener);
  };
}

// قافل الصفوف المفتوحة — شاشة الشات بتسجّله، وTabSwipe بيناديه قبل
// أي تنقل: بيقفل كل الصفوف وبيرجّع true لو كان فيه صف مفتوح مستقر
// (ساعتها السحبة تقفله بس ومتنقلش التبويب).
let openRowCloser: (() => boolean) | null = null;

export function registerOpenRowCloser(fn: (() => boolean) | null) {
  openRowCloser = fn;
}

export function closeOpenRows(): boolean {
  return openRowCloser ? openRowCloser() : false;
}
