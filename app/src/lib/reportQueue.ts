// ترتيب طابور البلاغات النقي — أولوية عالية، بلاغات مفتوحة
// كتير ضد نفس الشخص، وبعدين الأقدم (عدالة الطابور).

export interface QueueReport {
  priority: 'low' | 'normal' | 'high';
  open_against_user: number;
  created_at: string;
}

export function reportQueueScore(r: QueueReport): number {
  const priority =
    r.priority === 'high' ? 1000 : r.priority === 'normal' ? 100 : 0;
  return priority + Math.min(r.open_against_user ?? 0, 20) * 10;
}

export function sortReportQueue<T extends QueueReport>(reports: T[]): T[] {
  return [...reports].sort(
    (a, b) =>
      reportQueueScore(b) - reportQueueScore(a) ||
      a.created_at.localeCompare(b.created_at),
  );
}
