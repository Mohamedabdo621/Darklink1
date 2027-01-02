// DARKLINK — تحقق Zod من ردود الخادم المهمة قبل ما تدخل الواجهة.
// المبدأ: رد فاسد أو شكله اتغيّر ما يوقّعش الشاشة — الصف الفاسد
// بيترمي لوحده، والقيم الناقصة بتاخد افتراضي آمن، والحقول الزيادة
// بتعدّي زي ما هي (loose) عشان إضافة خادم جديدة ما تكسرش نسخة قديمة.
import { z } from 'zod';
import type { Post } from '../types';

const num = z.coerce.number().catch(0);
const bool = z.boolean().catch(false);
const str = z.string().catch('');
const strOrNull = z.string().nullable().catch(null);

/** نتيجة أي تبديل (لايك/حفظ/إعادة نشر/متابعة/تصويت/تثبيت…) */
const toggleResultSchema = z.looseObject({
  ok: bool,
  liked: z.boolean().optional().catch(undefined),
  likes: num.optional().catch(undefined),
  saved: z.boolean().optional().catch(undefined),
  reposted: z.boolean().optional().catch(undefined),
  reposts_count: num.optional().catch(undefined),
  following: z.boolean().optional().catch(undefined),
  requested: z.boolean().optional().catch(undefined),
  pinned: z.boolean().optional().catch(undefined),
  votes: z.array(num).optional().catch(undefined),
  my_vote: num.optional().catch(undefined),
  id: z.string().optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
});

export type ToggleResult = z.infer<typeof toggleResultSchema>;

/** رد تبديل آمن — أي شكل غريب يرجع { ok:false } والواجهة تتراجع */
export function parseToggleResult(data: unknown): ToggleResult {
  const r = toggleResultSchema.safeParse(data);
  return r.success ? r.data : { ok: false };
}

const postSchema = z.looseObject({
  id: z.string().min(1),
  author_id: z.string().min(1),
  body: str,
  media_path: strOrNull,
  media_type: z.enum(['image', 'video', 'voice']).nullable().catch(null),
  voice_duration: num.nullable().catch(null),
  repost_of: strOrNull,
  is_pinned: bool,
  poll: z
    .looseObject({
      question: str,
      options: z.array(z.looseObject({ text: str })).catch([]),
    })
    .nullable()
    .catch(null),
  poll_votes: z.array(num).nullable().catch(null),
  my_vote: num.nullable().catch(null),
  edited: bool,
  created_at: str,
  shown_name: str,
  username: strOrNull,
  avatar_url: strOrNull,
  likes_count: num,
  comments_count: num,
  liked_by_me: bool,
  reposts_count: num,
  reposted_by_me: bool,
  saved_by_me: bool,
  following_author: bool,
  repost_body: strOrNull,
  repost_media_path: strOrNull,
  repost_media_type: strOrNull,
  repost_created_at: strOrNull,
  repost_author_name: strOrNull,
});

/** بوست واحد آمن أو null لو الصف فاسد أصلًا (من غير id/كاتب) */
export function parsePost(data: unknown): Post | null {
  const r = postSchema.safeParse(data);
  return r.success ? (r.data as unknown as Post) : null;
}

/** قائمة بوستات: الفاسد يترمي والباقي يكمل — الفييد ما يقعش */
export function parsePosts(data: unknown): Post[] {
  if (!Array.isArray(data)) return [];
  const out: Post[] = [];
  for (const row of data) {
    const p = parsePost(row);
    if (p) out.push(p);
  }
  return out;
}

const profileSchema = z.looseObject({
  id: z.string().min(1),
  shown_name: str,
  username: strOrNull,
  avatar_url: strOrNull,
});

/** ملف عام آمن أو null — باقي الحقول بتعدّي زي ما هي */
export function parsePublicProfile<T>(data: unknown): T | null {
  const r = profileSchema.safeParse(data);
  return r.success ? (r.data as T) : null;
}

export function parsePublicProfiles<T>(data: unknown): T[] {
  if (!Array.isArray(data)) return [];
  const out: T[] = [];
  for (const row of data) {
    const p = parsePublicProfile<T>(row);
    if (p) out.push(p);
  }
  return out;
}
