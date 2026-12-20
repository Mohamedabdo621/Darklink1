import React, { createContext, useContext, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

// DARKLINK — هل الشاشة دي مرسومة جوه pager التبويبات؟
// الـ layout بيغلّف صفحات الـ pager بالمزوّد ده، وTabSwipe
// بيقراه: جوه الـ pager السحبة الأفقية للـ pager الناتيف نفسه،
// فإيماءة TabSwipe القديمة لازم تسكت تمامًا (وإلا الاتنين
// بيتنافسوا على نفس السحبة). بره الـ pager (ويب/مجتمع) بتفضل
// شغالة زي ما هي.
const TabPagerContext = createContext(false);

export function TabPagerProvider({ children }: { children: React.ReactNode }) {
  return <TabPagerContext.Provider value>{children}</TabPagerContext.Provider>;
}

export function useInTabPager(): boolean {
  return useContext(TabPagerContext);
}

// ── هوية صفحة التبويب ─────────────────────────────────────────────
// الصفحات الأربع حية مع بعض في الـ pager، وuseFocusEffect مش
// بيـblur لما تتنقل بينهم (المسار بيتلحق بعد الاستقرار بس) —
// فأي فيديو تغذية لازم يعرف هو في أنهي صفحة عشان بوابة التشغيل
// تحت تقرر يشتغل ولا يقف. الـ layout بيغلّف كل صفحة برقمها،
// وبره الـ pager (مجتمع/بروفايل مستخدم/ويب) القيمة null أو رقم
// التبويب الحالي حسب ما الـ layout بيمرره.
const TabPageContext = createContext<number | null>(null);

export function TabPageProvider({
  index,
  children,
}: {
  index: number | null;
  children: React.ReactNode;
}) {
  return <TabPageContext.Provider value={index}>{children}</TabPageContext.Provider>;
}

/** رقم صفحة التبويب اللي المكوّن مرسوم فيها، أو null بره التبويبات. */
export function useTabPageIndex(): number | null {
  return useContext(TabPageContext);
}

// ── بوابة تشغيل فيديو التغذية (بند 7) ─────────────────────────────
// بوابة مشتركة واحدة تعرف التبويب المستقر النشط وحالة التطبيق
// (قدام/خلفية). الفيديو بيشتغل بس لو صفحته هي التبويب النشط
// والتطبيق في المقدمة؛ بره التبويبات (صفحة null) بيشتغل بس لما
// مفيش تبويب نشط (شاشة فوق التبويبات أو مجتمع) والتطبيق قدام.
//
// الإيقاف فوري ومتزامن: كل مشغل بيسجّل دالة إيقاف، ولما البوابة
// تقفل (مغادرة تبويب/سحبة بدأت/خلفية) الدوال بتتنادى في نفس
// لحظة الحدث قبل أي ريندر — مش مستنية effect. الرجوع بيفتح
// البوابة والفيديو يكمل من نفس موضعه (pause ما بيصفّرش الموضع).
let gateTabIndex: number | null = null;
let appForeground = AppState.currentState === 'active';
let appStateWired = false;

const gateListeners = new Set<() => void>();
const registeredPauses = new Map<symbol, { pageIndex: number | null; pause: () => void }>();

function notifyGate(): void {
  gateListeners.forEach((fn) => fn());
}

function gateOpenFor(pageIndex: number | null): boolean {
  if (!appForeground) return false;
  return pageIndex === null ? gateTabIndex === null : gateTabIndex === pageIndex;
}

/** يقفل فورًا على كل مشغل البوابة مش مفتوحة لصفحته. */
function pauseClosedVideos(): void {
  registeredPauses.forEach(({ pageIndex, pause }) => {
    if (!gateOpenFor(pageIndex)) {
      try {
        pause();
      } catch {
        // المشغل اتفك — تجاهل
      }
    }
  });
}

function wireAppState(): void {
  if (appStateWired) return;
  appStateWired = true;
  AppState.addEventListener('change', (state) => {
    const foreground = state === 'active';
    if (foreground === appForeground) return;
    appForeground = foreground;
    if (!foreground) pauseClosedVideos();
    notifyGate();
  });
}

/**
 * الـ layout بيبلّغ البوابة بالتبويب المستقر النشط، أو null لما
 * مفيش تبويب مستقر (سحبة شغالة/مغادرة/شاشة بره التبويبات).
 * القفل بيوقف فيديوهات الصفحات التانية في نفس اللحظة.
 */
export function setFeedVideoGateTab(index: number | null): void {
  wireAppState();
  if (gateTabIndex === index) return;
  gateTabIndex = index;
  pauseClosedVideos();
  notifyGate();
}

/** تسجيل مشغل فيديو تغذية للإيقاف الفوري — بيرجع دالة إلغاء التسجيل. */
export function registerFeedVideoPause(
  pageIndex: number | null,
  pause: () => void,
): () => void {
  wireAppState();
  const key = Symbol('feedVideo');
  registeredPauses.set(key, { pageIndex, pause });
  return () => {
    registeredPauses.delete(key);
  };
}

// اشتراك ثابت على مستوى الوحدة: كل فيديو تغذية بيستخدم الهوك
// ده، واشتراك جديد مع كل ريندر (تحديث تقدّم التشغيل مثلًا) كان
// بيفك ويربط المستمع كل مرة على الفاضي.
function subscribeGate(onChange: () => void): () => void {
  gateListeners.add(onChange);
  return () => {
    gateListeners.delete(onChange);
  };
}

/** هل بوابة التشغيل مفتوحة لصفحة التبويب دي دلوقتي؟ (نسخة React) */
export function useFeedVideoGateOpen(pageIndex: number | null): boolean {
  return useSyncExternalStore(
    subscribeGate,
    () => gateOpenFor(pageIndex),
    () => false,
  );
}
