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
