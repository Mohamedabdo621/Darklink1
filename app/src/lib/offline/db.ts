// DARKLINK — قاعدة البيانات المحلية (item 54، وضع عدم الاتصال)
// SQLite على التليفون (expo-sqlite، SDK 58): كل رسالة وبوست بيشوفهم
// المستخدم بيتخزنوا محليًا، والتطبيق بيقرا من المحلي الأول وبيزامن
// في الخلفية لما النت يرجع. على الويب مفيش SQLite — الدوال بترجع
// null والكاش القديم (AsyncStorage/tabCache) بيفضل شغال زي ما هو.
// الطبقة دي مبتفشلش أبدًا بصوت عالٍ: أي خطأ بيرجع null/فاضي عشان
// الشات والفيد ميتعطلوش لو قاعدة البيانات المحلية مش متاحة.
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

const DB_NAME = 'darklink-offline.db';

let dbPromise: Promise<SQLite.SQLiteDatabase | null> | null = null;

async function openDb(): Promise<SQLite.SQLiteDatabase | null> {
  if (Platform.OS === 'web') return null;
  try {
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cached_messages (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL,
        raw TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cached_messages_conv
        ON cached_messages (conversation_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS cached_posts (
        id TEXT PRIMARY KEY NOT NULL,
        raw TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cached_posts_created
        ON cached_posts (created_at DESC);
    `);
    return db;
  } catch {
    return null;
  }
}

/** نسخة واحدة كسولة من القاعدة — null على الويب أو لو الفتح فشل. */
export function getOfflineDb(): Promise<SQLite.SQLiteDatabase | null> {
  if (!dbPromise) dbPromise = openDb();
  return dbPromise;
}
