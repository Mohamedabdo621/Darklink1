// عدّاد تعليقات حي بين شاشة التفاصيل وبطاقات المنشور: التعليق على
// منشور (ومنها إعادة النشر/الاقتباس) يحدّث العدد في البطاقة فور
// الرجوع من غير انتظار تحديث القائمة من الخادم.
const counts = new Map<string, number>();
const listeners = new Map<string, Set<(count: number) => void>>();

export function getKnownCommentsCount(postId: string): number | undefined {
  return counts.get(postId);
}

export function publishCommentsCount(postId: string, count: number) {
  if (!postId || !Number.isFinite(count) || count < 0) return;
  counts.set(postId, count);
  listeners.get(postId)?.forEach((fn) => fn(count));
}

export function subscribeCommentsCount(
  postId: string,
  fn: (count: number) => void,
): () => void {
  let set = listeners.get(postId);
  if (!set) {
    set = new Set();
    listeners.set(postId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) listeners.delete(postId);
  };
}
