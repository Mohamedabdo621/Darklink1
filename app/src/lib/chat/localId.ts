// معرف محلي ثابت لرسالة الشات: نفس الصيغة في الإرسال والطابور
// عشان إعادة المحاولة تفضل على نفس الرسالة بدل تكرارها.
export function newLocalMessageId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
