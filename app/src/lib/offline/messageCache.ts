// DARKLINK — كاش الرسايل المحلي (item 54)
// بيخزّن الصفوف الخام زي ما بتيجي من الخادم (قبل فك التشفير) —
// الظرف المشفّر بيفضل مشفّر وهو متخزّن، والفك بيحصل عند القراءة
// زي مسار الشبكة بالظبط. رسايل العرض-مرة بتتخزّن كصفوف بس
// (من غير وسائط): الفقاعة بتظهر «1» من غير معاينة، والوسائط اللي
// متنزلتش قبل كده مش هتظهر أوفلاين — ده قيد موثّق مش خطأ.
import type { Message } from '../types';
import { getOfflineDb } from './db';

/** سقف كاش الرسايل لكل محادثة — قرار التنفيذ (PROPOSAL كان سايبه
 *  مفتوح): 100 رسالة، نفس نافذة fetchMessages، فالكاش بيغطي كل
 *  اللي الشاشة بتعرضه من غير ما يكبّر قاعدة البيانات على الفاضي. */
export const MAX_CACHED_MESSAGES_PER_CHAT = 100;

/** حفظ مجموعة رسايل خام لمحادثة + تقليم الأقدم فوق السقف. */
export async function cacheMessages(
  conversationId: string,
  msgs: Message[],
): Promise<void> {
  if (!msgs.length) return;
  try {
    const db = await getOfflineDb();
    if (!db) return;
    await db.withTransactionAsync(async () => {
      for (const m of msgs) {
        await db.runAsync(
          `INSERT OR REPLACE INTO cached_messages
             (id, conversation_id, raw, created_at) VALUES (?, ?, ?, ?)`,
          m.id,
          conversationId,
          JSON.stringify(m),
          m.created_at,
        );
      }
      await db.runAsync(
        `DELETE FROM cached_messages
          WHERE conversation_id = ?
            AND id NOT IN (
              SELECT id FROM cached_messages
              WHERE conversation_id = ?
              ORDER BY created_at DESC
              LIMIT ?
            )`,
        conversationId,
        conversationId,
        MAX_CACHED_MESSAGES_PER_CHAT,
      );
    });
  } catch {
    // الكاش فشل — الشات بيكمل من الشبكة عادي
  }
}

/** أحدث رسايل محادثة من الكاش (الأحدث أولًا — نفس ترتيب fetchMessages). */
export async function loadCachedMessages(
  conversationId: string,
  limit: number = MAX_CACHED_MESSAGES_PER_CHAT,
): Promise<Message[]> {
  try {
    const db = await getOfflineDb();
    if (!db) return [];
    const rows = await db.getAllAsync<{ raw: string }>(
      `SELECT raw FROM cached_messages
        WHERE conversation_id = ?
        ORDER BY created_at DESC
        LIMIT ?`,
      conversationId,
      limit,
    );
    const out: Message[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.raw) as Message);
      } catch {
        // صف تالف — اتخطاه
      }
    }
    return out;
  } catch {
    return [];
  }
}
