/**
 * نظام الإشعارات — المحادثة المفتوحة حاليًا.
 * رسالة توصل وانت جوه شاتها ما تعملش إشعار ولا شارة:
 * الشات بيسجل نفسه هنا عند التركيز ويمسح عند المغادرة،
 * وقائمة الإشعارات والشارة بيستبعدوا محادثته.
 */
let activeConversationId: string | null = null;

export function setActiveConversation(id: string | null): void {
  activeConversationId = id;
}

export function getActiveConversation(): string | null {
  return activeConversationId;
}

/**
 * سجل نسخ الشات المركّبة في الـ Stack (طلب أليكس 2027-01-01):
 * نفس الشات كان بيتفتح مرتين فوق بعض — مرة من قائمة الشاتات
 * ومرة من إشعار (مفتاح الحارس كان بيختلف عشان via=notification،
 * والحارس أصلًا زمني بس) — فالرجوع بيخرج من نفس الشات مرتين،
 * وكل نسخة بحالة حضور مختلفة (متصل / نشط مؤخرًا). الشات
 * بيسجل نفسه هنا طول ما هو مركّب كمسار (مش مضمّن ديسكتوب)،
 * وحارس التنقل بيمنع دفع نسخة تانية لنفس المحادثة: لو هي
 * اللي في المقدمة بيتلغي الدفع، ولو تحت شاشة تانية بيرجع لها
 * بـ dismissTo بدل تكديس نسخة جديدة.
 */
const mountedChats = new Map<string, number>();

/** تسجيل نسخة شات مركّبة — بيرجع دالة إلغاء التسجيل عند الفك. */
export function registerMountedChat(id: string): () => void {
  mountedChats.set(id, (mountedChats.get(id) ?? 0) + 1);
  return () => {
    const n = (mountedChats.get(id) ?? 1) - 1;
    if (n <= 0) mountedChats.delete(id);
    else mountedChats.set(id, n);
  };
}

/** فيه نسخة من الشات ده مركّبة في الـ Stack دلوقتي؟ */
export function isChatMounted(id: string): boolean {
  return (mountedChats.get(id) ?? 0) > 0;
}
