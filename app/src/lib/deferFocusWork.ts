// تأجيل شغل التركيز (طلبات/ريندرات) لما بعد استقرار سحبة التبويبات:
// useFocusEffect بيضرب لحظة الاستقرار، فالشغل التقيل كان بيقع فوق
// نهاية الحركة ويعمل تهنيج محسوس. التأجيل القصير بيخلي الحركة
// تخلص الأول، والإلغاء عند فقدان التركيز بيمنع شغل مالوش لازمة.
export function deferFocusWork(work: () => void, delayMs = 400): () => void {
  const id = setTimeout(work, delayMs);
  return () => clearTimeout(id);
}
