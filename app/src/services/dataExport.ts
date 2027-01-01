// DARKLINK — «نزّل بياناتي»: تصدير بيانات الحساب الحالي في ملف PDF
// مقروء لأي حد (أقسام واضحة بالعربي/الإنجليزي حسب لغة التطبيق)،
// يشاركه/يحفظه المستخدم بنفسه. مفيش JSON ومفيش أي أسرار: لا رموز،
// لا معرّفات داخلية، لا مسارات وسائط، لا أسماء مزوّدين. الرسائل
// بيانات وصفية مجمّعة بس (أعداد حسب النوع) من غير نصوص: نصوص
// الرسائل المشفرة مش موجودة على الخادم أصلًا، والتصدير مش مكان
// لفكها. الاستعلامات على صفوف الحساب الحالي بس، ونتأكد إن الجلسة
// لسه لنفس الحساب قبل الجلب وقبل المشاركة — تبديل حساب في النص
// بيوقف التصدير. ملف الكاش بيتمسح فور انتهاء المشاركة.

import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import i18n from '../i18n';

type Row = Record<string, unknown>;

const PAGE = 1000;
const MAX_PAGES = 200;
/** سقف عناصر كل قسم في الـ PDF عشان الملف يفضل خفيف ومقروء —
 *  العدد الكلي بيظهر دايمًا، والزيادة بتتعلّم بملحوظة. */
const SECTION_CAP = 500;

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

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export type DataExportResult = 'ok' | 'unavailable';

/**
 * يجهّز ملف PDF مقروء ببيانات الحساب ويفتح ورقة المشاركة/الحفظ.
 * بيرمي عند فشل الجلب أو تبديل الحساب — المستدعي يعرض تنبيه هادي.
 */
export async function exportMyData(
  userId: string,
  dialogTitle: string,
  onProgress?: (percent: number) => void,
): Promise<DataExportResult> {
  // نسبة مرحلية صادقة: كل مرحلة منجزة ترفع النسبة، و100 بس
  // لما الملف يجهز فعلًا — مفيش 99 معلّقة.
  onProgress?.(5);
  await assertSameAccount(userId);
  const ar = i18n.language?.startsWith('ar') ?? true;
  const L = ar
    ? {
        title: 'بياناتي على DARKLINK',
        exportedAt: 'تاريخ التصدير',
        profile: 'الملف الشخصي',
        name: 'الاسم',
        username: 'اسم المستخدم',
        code: 'كود الحساب',
        email: 'البريد الإلكتروني',
        bio: 'النبذة',
        interests: 'الاهتمامات',
        birthdate: 'تاريخ الميلاد',
        joined: 'انضم في',
        settings: 'الإعدادات والخصوصية',
        privateAccount: 'حساب خاص',
        discoverable: 'يظهر في البحث',
        showLastSeen: 'إظهار آخر ظهور',
        readReceipts: 'إيصالات القراءة',
        showVisitors: 'إظهار زوّار الملف',
        language: 'اللغة',
        theme: 'المظهر',
        yes: 'نعم',
        no: 'لا',
        summary: 'ملخص',
        posts: 'المنشورات',
        comments: 'التعليقات',
        followers: 'المتابِعون',
        following: 'أتابعهم',
        messagesSent: 'رسائل أرسلتها',
        messagesNote:
          'الرسائل نفسها مشفرة ومش موجودة في الملف، دي أعداد بس حسب النوع.',
        text: 'نصية',
        photo: 'صور',
        voice: 'صوتية',
        other: 'أخرى',
        pinned: 'مثبّت',
        hidden: 'مخفي',
        edited: 'اتعدّل',
        withPhoto: 'فيه صورة',
        voicePost: 'منشور صوتي',
        poll: 'استطلاع',
        empty: 'لا يوجد بعد',
        more: (n: number) => `و${n} عنصر تاني مش معروض في الملف عشان يفضل خفيف`,
        footer: 'ملف شخصي — خليه في مكان آمن.',
      }
    : {
        title: 'My data on DARKLINK',
        exportedAt: 'Exported on',
        profile: 'Profile',
        name: 'Name',
        username: 'Username',
        code: 'Account code',
        email: 'Email',
        bio: 'Bio',
        interests: 'Interests',
        birthdate: 'Date of birth',
        joined: 'Joined',
        settings: 'Settings & privacy',
        privateAccount: 'Private account',
        discoverable: 'Appears in search',
        showLastSeen: 'Show last seen',
        readReceipts: 'Read receipts',
        showVisitors: 'Show profile visitors',
        language: 'Language',
        theme: 'Theme',
        yes: 'Yes',
        no: 'No',
        summary: 'Summary',
        posts: 'Posts',
        comments: 'Comments',
        followers: 'Followers',
        following: 'Following',
        messagesSent: 'Messages you sent',
        messagesNote:
          'Messages themselves are encrypted and are not in this file — counts by type only.',
        text: 'Text',
        photo: 'Photos',
        voice: 'Voice',
        other: 'Other',
        pinned: 'Pinned',
        hidden: 'Hidden',
        edited: 'Edited',
        withPhoto: 'Has a photo',
        voicePost: 'Voice post',
        poll: 'Poll',
        empty: 'Nothing yet',
        more: (n: number) => `and ${n} more not shown, to keep the file light`,
        footer: 'A personal file — keep it somewhere safe.',
      };
  const fmtDate = (v: unknown): string => {
    if (!v) return '—';
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  };
  const bool = (v: unknown) => (v ? L.yes : L.no);

  // أعمدة صريحة مقروءة بس: من غير معرّفات داخلية ولا رموز جهاز/جلسة.
  const profileRes = await supabase
    .from('profiles')
    .select(
      'email, display_name, username, bio, interests, birthdate, language, public_code, discoverable, is_private, show_last_seen, read_receipts, show_visitors, theme_preference, created_at',
    )
    .eq('id', userId)
    .single();
  if (profileRes.error) throw profileRes.error;
  onProgress?.(20);
  const profile = profileRes.data as Row;

  const posts = await fetchAll((from, to) =>
    supabase
      .from('posts')
      .select('body, media_type, voice_duration, is_pinned, poll, is_hidden, edited_at, created_at')
      .eq('author_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to),
  );
  onProgress?.(40);
  const comments = await fetchAll((from, to) =>
    supabase
      .from('post_comments')
      .select('body, edited_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to),
  );
  onProgress?.(55);
  const messages = await fetchAll((from, to) =>
    supabase
      .from('messages')
      .select('type')
      .eq('sender_id', userId)
      .range(from, to),
  );
  const [followersRes, followingRes] = await Promise.all([
    supabase.rpc('get_followers', { p_user: userId }),
    supabase.rpc('get_following', { p_user: userId }),
  ]);
  if (followersRes.error) throw followersRes.error;
  if (followingRes.error) throw followingRes.error;
  onProgress?.(70);
  const followers = (followersRes.data ?? []) as Row[];
  const following = (followingRes.data ?? []) as Row[];

  const msgCounts = { text: 0, photo: 0, voice: 0, other: 0 };
  for (const m of messages.rows) {
    const t = String(m.type ?? '');
    if (t === 'text') msgCounts.text++;
    else if (t === 'image' || t === 'photo') msgCounts.photo++;
    else if (t === 'voice' || t === 'audio') msgCounts.voice++;
    else msgCounts.other++;
  }

  const kv = (k: string, v: unknown) =>
    v == null || v === ''
      ? ''
      : `<tr><td class="k">${esc(k)}</td><td>${esc(v)}</td></tr>`;
  const peopleList = (rows: Row[]) =>
    rows.length
      ? `<ul class="people">${rows
          .slice(0, SECTION_CAP)
          .map(
            (p) =>
              `<li>${esc(p.shown_name)}${p.username ? ` <span class="muted">@${esc(p.username)}</span>` : ''}${p.public_code ? ` <span class="muted">${esc(p.public_code)}</span>` : ''}</li>`,
          )
          .join('')}</ul>${
          rows.length > SECTION_CAP
            ? `<p class="muted">${esc(L.more(rows.length - SECTION_CAP))}</p>`
            : ''
        }`
      : `<p class="muted">${esc(L.empty)}</p>`;
  const postItems = posts.rows
    .slice(0, SECTION_CAP)
    .map((p) => {
      const tags = [
        p.media_type === 'image' || p.media_type === 'photo' ? L.withPhoto : '',
        p.voice_duration ? L.voicePost : '',
        p.poll ? L.poll : '',
        p.is_pinned ? L.pinned : '',
        p.is_hidden ? L.hidden : '',
        p.edited_at ? L.edited : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return `<div class="item"><div class="date">${esc(fmtDate(p.created_at))}${tags ? ` · ${esc(tags)}` : ''}</div>${
        p.body ? `<div class="body">${esc(p.body)}</div>` : ''
      }</div>`;
    })
    .join('');
  const commentItems = comments.rows
    .slice(0, SECTION_CAP)
    .map(
      (c) =>
        `<div class="item"><div class="date">${esc(fmtDate(c.created_at))}${c.edited_at ? ` · ${esc(L.edited)}` : ''}</div><div class="body">${esc(c.body)}</div></div>`,
    )
    .join('');
  const interests = Array.isArray(profile.interests)
    ? (profile.interests as unknown[]).join('، ')
    : profile.interests;

  const html = `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8">
<style>
  @page { margin: 36px; }
  body { font-family: sans-serif; color: #1c1830; margin: 0; line-height: 1.8; }
  .head { background: #171321; color: #f4f1ff; border-radius: 18px; padding: 26px 28px; }
  .brand { color: #c4b5fd; font-weight: 700; letter-spacing: 2px; font-size: 13px; }
  h1 { margin: 6px 0 2px; font-size: 26px; }
  .head .muted { color: #9b93b8; }
  h2 { color: #6d28d9; font-size: 19px; margin: 30px 0 10px; border-bottom: 2px solid #ede9fe; padding-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 7px 4px; border-bottom: 1px solid #f0edfa; vertical-align: top; }
  td.k { color: #6b6486; width: 38%; }
  .cards { display: flex; gap: 10px; flex-wrap: wrap; }
  .card { background: #f6f3ff; border-radius: 14px; padding: 12px 18px; text-align: center; min-width: 90px; }
  .card b { display: block; font-size: 22px; color: #6d28d9; }
  .card span { color: #6b6486; font-size: 13px; }
  .item { background: #faf9ff; border: 1px solid #ede9fe; border-radius: 14px; padding: 12px 16px; margin-bottom: 10px; page-break-inside: avoid; }
  .date { color: #8f87ad; font-size: 12px; }
  .body { white-space: pre-wrap; word-break: break-word; }
  ul.people { list-style: none; padding: 0; margin: 0; }
  ul.people li { padding: 7px 4px; border-bottom: 1px solid #f0edfa; }
  .muted { color: #8f87ad; }
  .foot { margin-top: 36px; color: #8f87ad; font-size: 13px; text-align: center; }
</style></head>
<body>
  <div class="head">
    <div class="brand">DARKLINK</div>
    <h1>${esc(L.title)}</h1>
    <div>${esc(profile.display_name)}${profile.username ? ` <span class="muted">@${esc(profile.username)}</span>` : ''}</div>
    <div class="muted">${esc(L.exportedAt)}: ${esc(fmtDate(new Date().toISOString()))}</div>
  </div>

  <h2>${esc(L.summary)}</h2>
  <div class="cards">
    <div class="card"><b>${posts.rows.length}</b><span>${esc(L.posts)}</span></div>
    <div class="card"><b>${comments.rows.length}</b><span>${esc(L.comments)}</span></div>
    <div class="card"><b>${followers.length}</b><span>${esc(L.followers)}</span></div>
    <div class="card"><b>${following.length}</b><span>${esc(L.following)}</span></div>
    <div class="card"><b>${messages.rows.length}</b><span>${esc(L.messagesSent)}</span></div>
  </div>

  <h2>${esc(L.profile)}</h2>
  <table>
    ${kv(L.name, profile.display_name)}
    ${kv(L.username, profile.username ? `@${profile.username}` : null)}
    ${kv(L.code, profile.public_code)}
    ${kv(L.email, profile.email)}
    ${kv(L.bio, profile.bio)}
    ${kv(L.interests, interests)}
    ${kv(L.birthdate, profile.birthdate ? fmtDate(profile.birthdate) : null)}
    ${kv(L.joined, fmtDate(profile.created_at))}
  </table>

  <h2>${esc(L.settings)}</h2>
  <table>
    ${kv(L.privateAccount, bool(profile.is_private))}
    ${kv(L.discoverable, bool(profile.discoverable))}
    ${kv(L.showLastSeen, bool(profile.show_last_seen))}
    ${kv(L.readReceipts, bool(profile.read_receipts))}
    ${kv(L.showVisitors, bool(profile.show_visitors))}
    ${kv(L.language, profile.language)}
    ${kv(L.theme, profile.theme_preference)}
  </table>

  <h2>${esc(L.followers)} (${followers.length})</h2>
  ${peopleList(followers)}
  <h2>${esc(L.following)} (${following.length})</h2>
  ${peopleList(following)}

  <h2>${esc(L.posts)} (${posts.rows.length})</h2>
  ${postItems || `<p class="muted">${esc(L.empty)}</p>`}
  ${posts.rows.length > SECTION_CAP ? `<p class="muted">${esc(L.more(posts.rows.length - SECTION_CAP))}</p>` : ''}

  <h2>${esc(L.comments)} (${comments.rows.length})</h2>
  ${commentItems || `<p class="muted">${esc(L.empty)}</p>`}
  ${comments.rows.length > SECTION_CAP ? `<p class="muted">${esc(L.more(comments.rows.length - SECTION_CAP))}</p>` : ''}

  <h2>${esc(L.messagesSent)} (${messages.rows.length})</h2>
  <table>
    ${kv(L.text, msgCounts.text)}
    ${kv(L.photo, msgCounts.photo)}
    ${kv(L.voice, msgCounts.voice)}
    ${msgCounts.other ? kv(L.other, msgCounts.other) : ''}
  </table>
  <p class="muted">${esc(L.messagesNote)}</p>

  <div class="foot">${esc(L.footer)}</div>
</body></html>`;

  onProgress?.(85);
  await assertSameAccount(userId);

  if (Platform.OS === 'web') {
    // على الويب printToFileAsync بيفتح حوار الطباعة، ومنه الحفظ PDF.
    await Print.printToFileAsync({ html });
    onProgress?.(100);
    return 'ok';
  }

  if (!(await Sharing.isAvailableAsync())) return 'unavailable';
  const { uri } = await Print.printToFileAsync({ html });
  onProgress?.(100);
  try {
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle,
    });
    return 'ok';
  } finally {
    // الملف فيه بيانات الحساب — ما يعيشش في الكاش بعد المشاركة.
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // مسح الكاش من الإعدادات هيشيله لو علق
    }
  }
}
