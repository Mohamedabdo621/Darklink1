import { useSyncExternalStore } from 'react';
import { makeMutable } from 'react-native-reanimated';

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
//
// القفل بمالك (خطوة 12): كل بطاقة لها رمز مالك خاص، والقفل العام
// شغال طول ما فيه مالك واحد على الأقل ماسكه. قبل كده القفل كان
// boolean واحد: أي بطاقة تتفك (unmount من إعادة تدوير القايمة)
// أو مؤقّت فكّ بطاقة تانية أو onMomentumScrollEnd بتاعها كان
// بيفتح القفل وبطاقة تانية لسه بتتسحب — فالتبويب يتبدّل وسط سحبة
// الكاروسيل. دلوقتي الفك بيحرّر مالكه بس، ومبيفتحش قفل غيره.
export type TabSwipeLockOwner = symbol;

/** رمز مالك جديد لبطاقة/كاروسيل — يتعمل مرة واحدة لكل نسخة. */
export function createTabSwipeLockOwner(): TabSwipeLockOwner {
  return Symbol('tabSwipeLockOwner');
}

// أمان ضد قفل معلّق: لو حدث رفع/إلغاء اللمس ضاع والبطاقة فضلت
// mounted، قفل المالك بيقع لوحده بعد المهلة بدل ما سحب التبويبات
// يفضل ميت للأبد. إعادة القفل من نفس المالك بتجدّد المهلة،
// والسحبة الحقيقية أقصر من كده بكتير.
const LOCK_TTL_MS = 15000;
const lockOwners = new Map<TabSwipeLockOwner, ReturnType<typeof setTimeout>>();

// نسخة مشتركة من القفل بيقراها ووركلت الإيماءة متزامنًا عند بداية
// السحبة — قبل كده الفحص كان runOnJS فأول حركات onUpdate ممكن
// تعدّي قبل ما القفل يتحدّث (سباق كان بيحرّك الصفحة رغم القفل).
export const tabSwipeLockedShared = makeMutable(false);

const lockListeners = new Set<() => void>();

function publishLockState(wasLocked: boolean) {
  const locked = lockOwners.size > 0;
  if (locked === wasLocked) return;
  tabSwipeLockedShared.value = locked;
  lockListeners.forEach((fn) => fn());
}

/** يقفل سحب التبويبات باسم المالك ده — تكراره من نفس المالك آمن. */
export function lockTabSwipe(owner: TabSwipeLockOwner) {
  const wasLocked = lockOwners.size > 0;
  const existing = lockOwners.get(owner);
  if (existing) clearTimeout(existing);
  lockOwners.set(
    owner,
    setTimeout(() => unlockTabSwipe(owner), LOCK_TTL_MS),
  );
  publishLockState(wasLocked);
}

/** يفك قفل المالك ده بس — قفل أي بطاقة تانية يفضل شغال. */
export function unlockTabSwipe(owner: TabSwipeLockOwner) {
  const timer = lockOwners.get(owner);
  if (!timer) return;
  const wasLocked = lockOwners.size > 0;
  clearTimeout(timer);
  lockOwners.delete(owner);
  publishLockState(wasLocked);
}

/** نسخة React من القفل — pager التبويبات بيقراها عشان يوقف
 *  سحبه الناتيف طول ما كاروسيل صور ماسك السحبة الأفقية. */
export function useTabSwipeLocked(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      lockListeners.add(onChange);
      return () => {
        lockListeners.delete(onChange);
      };
    },
    () => lockOwners.size > 0,
    () => false,
  );
}

export function isTabSwipeLocked() {
  return lockOwners.size > 0;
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
