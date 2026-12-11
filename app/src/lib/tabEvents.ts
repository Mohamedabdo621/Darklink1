// DARKLINK — أحداث التبويبات (نموذج واتساب): الضغط على التبويب
// النشط مرة تانية بيرجع شاشته لأول الصفحة. الشاشة بتسجّل مستمع
// باسم التبويب؛ الـ _layout بينادي emitTabReselect عند إعادة الضغط.
type ReselectListener = () => void;
const listeners = new Map<string, Set<ReselectListener>>();

export function onTabReselect(tab: string, fn: ReselectListener): () => void {
  let set = listeners.get(tab);
  if (!set) {
    set = new Set();
    listeners.set(tab, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
  };
}

export function emitTabReselect(tab: string): void {
  listeners.get(tab)?.forEach((fn) => fn());
}
