// DARKLINK — آخر بوست اتنشر حالًا في الجلسة دي.
// خوارزمية الفيد بتخفي بوستاتي من الرئيسية إلا اللي لسه منشور
// (justPublishedPostId بيتبعت لـ start_feed_session عشان يظهر فوق).
// createPost بيحط المعرّف هنا عند نجاح النشر (كل مسارات النشر:
// compose-post + create-media-trim + متعدد الصور)، والرئيسية
// بتستهلكه في أول جلسة Feed بعدها. صلاحية قصيرة (٥ دقايق) عشان
// بوست قديم ما يرجعش يتصدّر الفيد بعد ما المستخدم يلفّ ويرجع.

const JUST_PUBLISHED_TTL_MS = 5 * 60 * 1000;

let pending: { postId: string; at: number } | null = null;

export function setJustPublishedPostId(postId: string | null | undefined): void {
  if (!postId) return;
  pending = { postId, at: Date.now() };
}

function freshPending(): string | null {
  if (!pending) return null;
  if (Date.now() - pending.at > JUST_PUBLISHED_TTL_MS) {
    pending = null;
    return null;
  }
  return pending.postId;
}

/** هل فيه بوست لسه منشور مستني يظهر في الرئيسية؟ (من غير استهلاك) */
export function hasJustPublishedPost(): boolean {
  return freshPending() !== null;
}

/** قراءة المعرّف المعلّق من غير مسحه — المسح بعد نجاح الجلسة بس،
 *  عشان لو الـ RPC مش حية/فشلت، المحاولة الجاية تلاقيه لسه موجود. */
export function peekJustPublishedPostId(): string | null {
  return freshPending();
}

export function clearJustPublishedPostId(postId?: string | null): void {
  if (postId && pending?.postId !== postId) return;
  pending = null;
}
