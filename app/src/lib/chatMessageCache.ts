import { readTabCache, writeTabCache } from './tabCache';
import type { Message, PublicProfile } from './types';

export type CachedReactionSummary = { emoji: string; count: number; mine: boolean };

/**
 * كاش رسائل الشات على الجهاز (cache-first): كل دخول لشات اتفتح قبل
 * كده يعرض آخر رسائله المحفوظة فورًا — مفيش شاشة فاضية ولا انتظار
 * تحميل — والجديد بس بييجي في الخلفية ويندمج فوق المعروض.
 *
 * المفتاح فيه معرّف حسابي + معرّف المحادثة، فحساب مختلف على نفس
 * الموبايل ما يشوفش رسائل حساب تاني أبدًا. بنحفظ آخر ١٠٠ رسالة بس
 * (نفس نافذة الجلب) عشان الحجم يفضل صغير.
 *
 * ملحوظة صريحة: أول دخول لشات لسه ما اتفتحش على الجهاز ده بيحمّل
 * من الشبكة مرة واحدة (مفيش كاش أصلًا)، وبعدها كل دخول فوري.
 * الروابط الموقّعة للصور صلاحيتها ساعة — لو انتهت، الصورة بتقع على
 * بديلها وبييجي رابط جديد مع تحديث الخلفية.
 */

export type ChatCacheData = {
  messages: Message[];
  other: PublicProfile | null;
  otherId: string | null;
  reactions: Record<string, CachedReactionSummary[]>;
};

export function chatCacheKey(myId: string, conversationId: string): string {
  return `chatcache:${myId}:${conversationId}`;
}

export async function readChatCache(
  myId: string,
  conversationId: string,
): Promise<ChatCacheData | null> {
  const entry = await readTabCache<ChatCacheData>(chatCacheKey(myId, conversationId));
  if (!entry || !Array.isArray(entry.data?.messages)) return null;
  return entry.data;
}

export async function writeChatCache(
  myId: string,
  conversationId: string,
  data: ChatCacheData,
): Promise<void> {
  await writeTabCache(chatCacheKey(myId, conversationId), {
    ...data,
    messages: data.messages.slice(0, 100),
  });
}
