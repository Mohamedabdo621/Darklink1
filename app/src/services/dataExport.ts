// DARKLINK — «نزّل بياناتي»: تصدير بيانات الحساب الحالي في ملف JSON
// واحد يشاركه/يحفظه المستخدم بنفسه. الاستعلامات كلها على صفوف
// الحساب الحالي بس (معرّفه شرط صريح في كل استعلام، وصلاحيات
// الصفوف على الخادم هي الحارس التاني)، ونتأكد إن جلسة الدخول
// لسه لنفس الحساب قبل الجلب وقبل المشاركة — تبديل حساب في النص
// بيوقف التصدير بدل ما يخلط بيانات حسابين. ملف الكاش اسمه مربوط
// بالحساب وبيتمسح فور انتهاء المشاركة، فما يفضلش على الجهاز.
//
// الرسائل بيانات وصفية بس (نوع/وقت/محادثة) من غير نصوص ولا
// مسارات وسائط: نصوص الرسائل المشفرة مش موجودة على الخادم أصلًا،
// والتصدير مش مكان لفكها.

import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';

type Row = Record<string, unknown>;

const PAGE = 1000;
/** سقف صفحات لكل جدول (٢٠٠ ألف صف) — بعده بنعلّم truncated بدل
 *  ما نعلّق الجهاز في جلب ما بيخلصش. */
const MAX_PAGES = 200;

async function fetchAll(
  build: (from: number, to: number) => PromiseLike<{
    data: Row[] | null;
    error: unknown;
  }>,
): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await build(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function assertSameAccount(userId: string): Promise<void> {
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.id !== userId) {
    throw new Error('account_changed');
  }
}

export type DataExportResult = 'ok' | 'unavailable';

/**
 * يجهّز ملف JSON ببيانات الحساب ويفتح ورقة المشاركة/الحفظ.
 * بيرمي عند فشل الجلب أو تبديل الحساب — المستدعي يعرض تنبيه هادي.
 */
export async function exportMyData(
  userId: string,
  dialogTitle: string,
): Promise<DataExportResult> {
  await assertSameAccount(userId);

  // أعمدة صريحة للملف الشخصي: بيانات الحساب وإعداداته بس، من غير
  // أي رموز جهاز/جلسة ممكن تكون في أعمدة تانية على نفس الصف.
  const profileRes = await supabase
    .from('profiles')
    .select(
      'id, email, display_name, username, anonymous_alias, avatar_url, bio, interests, birthdate, gender, language, public_code, discoverable, discoverability, is_private, share_photo, share_info, show_last_seen, last_seen_audience, online_audience, read_receipts, show_visitors, notif_disabled, theme_preference, created_at, updated_at',
    )
    .eq('id', userId)
    .single();
  if (profileRes.error) throw profileRes.error;

  const posts = await fetchAll((from, to) =>
    supabase
      .from('posts')
      .select(
        'id, body, media_path, media_type, voice_duration, repost_of, is_pinned, poll, is_hidden, edited_at, created_at',
      )
      .eq('author_id', userId)
      .order('created_at', { ascending: true })
      .range(from, to),
  );
  const comments = await fetchAll((from, to) =>
    supabase
      .from('post_comments')
      .select('id, post_id, parent_comment_id, body, edited_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .range(from, to),
  );
  const messages = await fetchAll((from, to) =>
    supabase
      .from('messages')
      .select(
        'id, conversation_id, type, media_path, voice_duration, is_deleted, reply_to_id, edited_at, view_once, created_at',
      )
      .eq('sender_id', userId)
      .order('created_at', { ascending: true })
      .range(from, to),
  );
  // مسار الوسائط ما يطلعش في الملف — بس علامة إن الرسالة فيها وسيط.
  const messageMeta = messages.rows.map(({ media_path, ...rest }) => ({
    ...rest,
    has_media: media_path != null,
  }));

  const payload = {
    app: 'DARKLINK',
    format_version: 1,
    exported_at: new Date().toISOString(),
    account_id: userId,
    profile: profileRes.data as Row,
    posts: posts.rows,
    comments: comments.rows,
    messages_metadata: messageMeta,
    counts: {
      posts: posts.rows.length,
      comments: comments.rows.length,
      messages: messageMeta.length,
    },
    truncated: {
      posts: posts.truncated,
      comments: comments.truncated,
      messages: messages.truncated,
    },
  };
  const json = JSON.stringify(payload, null, 2);
  const filename = `darklink-my-data-${userId}-${Date.now()}.json`;

  // الحساب ممكن يكون اتبدّل أثناء الجلب — ما نشاركش بيانات حساب
  // خرج خلاص.
  await assertSameAccount(userId);

  if (Platform.OS === 'web') {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
    return 'ok';
  }

  if (!(await Sharing.isAvailableAsync())) return 'unavailable';
  const file = new File(Paths.cache, filename);
  try {
    if (file.exists) file.delete();
    file.create();
    await file.write(json);
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      UTI: 'public.json',
      dialogTitle,
    });
    return 'ok';
  } finally {
    // الملف فيه بيانات الحساب كاملة — ما يعيشش في الكاش بعد
    // المشاركة، ولا يلاقيه حساب تاني يدخل على نفس الجهاز.
    try {
      if (file.exists) file.delete();
    } catch {
      // مسح الكاش من الإعدادات هيشيله لو علق
    }
  }
}
