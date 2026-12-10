// DARKLINK — كاش الفيد المحلي (item 54، فيسبوك-ستايل)
// البوستات اللي المستخدم شافها بتفضل متاحة أوفلاين. قاعدة Alex:
// 50 بوست بحد أقصى — لما يفضل يتفرج وهو متصل، الأقدم بيتمسح
// تلقائيًا فالكاش دايمًا شايل آخر 50 بوست شافهم. الوسائط نفسها
// مش بتتنزل مسبقًا: بوست بوسائط متنزلتش قبل كده هيظهر نصه بس
// أوفلاين (قيد موثّق في PROPOSAL).
import type { Post } from '../types';
import { getOfflineDb } from './db';

/** سقف كاش البوستات — قاعدة Alex (PROPOSAL item 54). */
export const MAX_CACHED_POSTS = 50;

/** حفظ بوستات + تقليم الأقدم فوق الـ 50 (أحدث 50 بس بيفضلوا). */
export async function cachePosts(posts: Post[]): Promise<void> {
  if (!posts.length) return;
  try {
    const db = await getOfflineDb();
    if (!db) return;
    await db.withTransactionAsync(async () => {
      for (const p of posts) {
        await db.runAsync(
          `INSERT OR REPLACE INTO cached_posts
             (id, raw, created_at) VALUES (?, ?, ?)`,
          p.id,
          JSON.stringify(p),
          p.created_at,
        );
      }
      await db.runAsync(
        `DELETE FROM cached_posts
          WHERE id NOT IN (
            SELECT id FROM cached_posts
            ORDER BY created_at DESC
            LIMIT ?
          )`,
        MAX_CACHED_POSTS,
      );
    });
  } catch {
    // الكاش فشل — الفيد بيكمل من الشبكة عادي
  }
}

/** آخر 50 بوست متخزّنين (الأحدث أولًا — نفس ترتيب الفيد). */
export async function loadCachedPosts(): Promise<Post[]> {
  try {
    const db = await getOfflineDb();
    if (!db) return [];
    const rows = await db.getAllAsync<{ raw: string }>(
      `SELECT raw FROM cached_posts
        ORDER BY created_at DESC
        LIMIT ?`,
      MAX_CACHED_POSTS,
    );
    const out: Post[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.raw) as Post);
      } catch {
        // صف تالف — اتخطاه
      }
    }
    return out;
  } catch {
    return [];
  }
}
