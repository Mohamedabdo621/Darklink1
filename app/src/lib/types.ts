// DARKLINK — أنواع البيانات المشتركة (تطابق مخطط قاعدة البيانات)
export type IdentityMode = 'public';
export type Language = 'ar' | 'en';

// ---------------- الخصوصية (حزمة أ) ----------------
/** الاكتشاف: الكل / بالبحث المباشر بس (كود/يوزر) / محدش */
export type Discoverability = 'all' | 'direct' | 'none';
/** جمهور آخر ظهور */
export type LastSeenAudience = 'all' | 'friends' | 'none';
/** جمهور "متصل الآن": زي آخر ظهور / الكل */
export type OnlineAudience = 'same' | 'all';
/** جمهور الستوري */
export type StoryAudience = 'all' | 'close_friends';
/** حالة طلب الرسائل في محادثة */
export type MessageRequestState = 'accepted' | 'pending' | 'declined';
/** وصف آخر ظهور من الخادم (get_public_profile.last_seen_label) */
export type LastSeenLabel =
  | 'online'
  | 'recently'
  | 'within_week'
  | 'within_month'
  | 'long_ago';

export interface Profile {
  id: string;
  email: string;
  display_name: string | null;
  username: string | null;
  anonymous_alias: string;
  avatar_url: string | null;
  bio: string | null;
  identity_mode: IdentityMode;
  discoverable: boolean;
  share_photo: boolean;
  share_info: boolean;
  show_last_seen: boolean;
  /** حساب خاص — المتابعة بطلب والمنشورات للمتابِعين بس (اختياري حتى وصوله) */
  is_private?: boolean;
  /** الاكتشاف ثلاثي: all/direct/none (اختياري حتى وصوله) */
  discoverability?: Discoverability;
  /** مين يشوف آخر ظهور: all/friends/none */
  last_seen_audience?: LastSeenAudience;
  /** مين يشوف "متصل الآن": same (زي آخر ظهور) / all */
  online_audience?: OnlineAudience;
  /** إيصالات القراءة (علامات الصح الزرقا) */
  read_receipts?: boolean;
  /** إظهار زوار البروفايل */
  show_visitors?: boolean;
  /** الأصدقاء المقربون (UUIDs) — لستوري الأصدقاء المقربين */
  close_friends?: string[];
  interests: string[];
  /** تاريخ الميلاد (YYYY-MM-DD) — يُجمع في صفحة إكمال البيانات بعد التسجيل */
  birthdate: string | null;
  /** الجنس — اختياري */
  gender: 'male' | 'female' | 'prefer_not_to_say' | null;
  last_seen_at: string | null;
  is_admin: boolean;
  is_suspended: boolean;
  /** سبب الإيقاف — يظهر في شاشة "حسابك موقوف" (عمود اختياري) */
  suspension_reason?: string | null;
  /** نهاية الإيقاف المؤقت — null تعني دائم (عمود اختياري) */
  suspension_expires_at?: string | null;
  /** أنواع الإشعارات المعطّلة من الإعدادات — يحترمها push-send (عمود اختياري) */
  notif_disabled?: string[];
  language: Language;
  /** تفضيل الثيم: light | dark | system — يُزامَن من ThemeContext (عمود اختياري) */
  theme_preference?: 'light' | 'dark' | null;
  /** معرّف الحساب العام: 14 رقم للعرض — الـ UUID الداخلي (id) ميتغيرش */
  public_id?: number | null;
  /** الكود العام للحساب: حرف-رقم (A-1…) — هو المعرّف الظاهر في الواجهة */
  public_code?: string | null;
  created_at: string;
  updated_at: string;
}

/** ما يراه الآخرون فقط */
export interface PublicProfile {
  id: string;
  shown_name: string;
  /** الاسم العام — مقيّد من الخادم (public + share_info)؛ لتثبيت الاسم على نطاق المحادثة */
  display_name?: string | null;
  /** الاسم المستعار — ظاهر دائمًا */
  anonymous_alias?: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  identity_mode: IdentityMode;
  interests?: string[];
  last_seen_at?: string | null;
  /** معرف الحساب العام: 14 رقم للعرض (بيوصل من RPC بعد تطبيق هجرة v1.6.0) */
  public_id?: number | null;
  /** الكود العام للحساب: حرف-رقم (A-1…) — هو المعرّف الظاهر في الواجهة */
  public_code?: string | null;
  /** عدد المتابعين — بيوصل من get_public_profile بعد تطبيق هجرة المتابعين */
  followers_count?: number;
  /** عدد اللي بيتابعهم — بيوصل من get_public_profile بعد تطبيق هجرة المتابعين */
  following_count?: number;
  /** صاحب الملف ده بيتابعني؟ — بيوصل من get_public_profile بعد تطبيق هجرة المتابعين */
  follows_me?: boolean;
  /** حساب رسمي من فريق DARKLINK — بيوصل من get_public_profile (هجرة E2EE) */
  is_team?: boolean;
  /** حساب خاص؟ — من get_public_profile */
  is_private?: boolean;
  /** أقدر أشوف منشوراته/ستوريهاته؟ (عام، أو خاص وأنا متابِع) */
  can_view?: boolean;
  /** أنا بعتّ طلب متابعة ولسه معلّق؟ */
  follow_requested?: boolean;
  /** متصل الآن؟ (حسب online_audience بتاعه) */
  online?: boolean;
  /** وصف آخر ظهور الجاهز من الخادم — null لو مخفي عني */
  last_seen_label?: LastSeenLabel | null;
  /** إيصالات القراءة عنده مفعّلة؟ (لعرض علامات الصح) */
  read_receipts?: boolean;
  created_at: string;
}

/** صف في قائمة المتابعين/المتابَعين — بيرجع من get_followers / get_following */
export interface FollowUser {
  user_id: string;
  shown_name: string;
  username: string | null;
  avatar_url: string | null;
  /** الكود العام للحساب (A-1…) — للتنقل للملف بالكود بدل الـ UUID */
  public_code?: string | null;
  /** حساب خاص؟ (صفوف الاكتشاف/المتابعة) */
  is_private?: boolean;
  /** طلب متابعتي له معلّق؟ */
  follow_requested?: boolean;
}

/** طلب متابعة وارد — بيرجع من list_follow_requests */
export interface FollowRequest {
  user_id: string;
  shown_name: string;
  username: string | null;
  avatar_url: string | null;
  public_code?: string | null;
  /** وقت الطلب — الاسم حسب الخادم */
  requested_at?: string | null;
  created_at?: string | null;
}

export interface Conversation {
  id: string;
  user_a: string;
  user_b: string;
  /** نطاق المحادثة — دائمًا 'public' */
  scope: 'public';
  last_message_at: string;
  created_at: string;
  hidden_for: string[];
  pinned_for: string[];
  muted_for: string[];
  /** حالة طلب الرسائل: accepted/pending/declined (اختياري حتى وصوله) */
  request_state?: MessageRequestState;
  /** مين بدأ المحادثة/الطلب — UUID */
  requested_by?: string | null;
  /** منع تحميل/حفظ الوسائط في المحادثة دي */
  media_download_blocked?: boolean;
  /** آخر قراءة لطرف user_a — أساس غير المقروء وعلامات الصح */
  read_a_at?: string | null;
  /** آخر قراءة لطرف user_b */
  read_b_at?: string | null;
}

/** تجميع تفاعلات رسالة واحدة للعرض */
export interface ReactionSummary {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface Story {
  id: string;
  user_id: string;
  type: 'text' | 'image' | 'video';
  body: string | null;
  media_path: string | null;
  caption: string | null;
  /** مدة ستوري الفيديو بالثواني — عمود اختياري حتى تطبيق الهجرة */
  duration_sec?: number | null;
  /** جمهور الستوري: all / close_friends (اختياري حتى وصوله) */
  audience?: StoryAudience;
  created_at: string;
  expires_at: string;
  /** تُملأ من العميل بعد الجلب — الستوري خلصت مدتها (24 ساعة) ولا لأ */
  expired?: boolean;
  /** لقطة مجمّدة لاسم الكاتب — من الخادم */
  shown_name?: string | null;
  /** لقطة مجمّدة لصورة الكاتب — من الخادم */
  author_avatar_url?: string | null;
}

export type MessageType = 'text' | 'image' | 'video' | 'file' | 'voice' | 'post';

/** معاينة مختصرة للرسالة الأصلية عند الرد عليها (اقتباس) */
export interface ReplyPreview {
  id: string;
  sender_id: string;
  type: MessageType;
  body: string | null;
  is_deleted: boolean;
  /** الاقتباس من رسالة مرة واحدة: بيظهر كوصف بس، من غير محتوى */
  view_once?: boolean;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: MessageType;
  body: string | null;
  media_path: string | null;
  voice_duration: number | null;
  /** مسار صورة الغلاف (أول فريم) للفيديو في chat-media — null للقديم */
  thumbnail_path?: string | null;
  is_deleted: boolean;
  read_at: string | null;
  reply_to_id: string | null;
  /** رسالة مثبّتة في الشات (عمود اختياري) */
  is_pinned?: boolean;
  /** عينات سعة الصوت وقت التسجيل (موجة الفويس) — null للقديم وغير الصوتي */
  waveform?: number[] | null;
  /** الستوري اللي الرد ده عليها (رد ستوري) — null للرسايل العادية */
  story_id?: string | null;
  /** البوست المشترك في الشات كبطاقة (type='post') — null لغيرها.
   *  البطاقة نفسها بتتجاب بـ get_shared_post (رؤية المستلم دلوقتي). */
  shared_post_id?: string | null;
  /** وقت آخر تعديل — null لو لم تُعدَّل (عمود اختياري حتى تطبيق الـ migration) */
  edited_at?: string | null;
  /** رسالة مرة واحدة (صورة/فويس): بتتفتح مرة عند المستلم وبعدها
   *  الخادم بيمسح media_path وملف التخزين بيتمسح من العميل */
  view_once?: boolean;
  /** وقت فتح المستلم لرسالة مرة واحدة — null لو لسه متفتحتش */
  viewed_at?: string | null;
  /** انتهاء رسالة مرة واحدة لو متفتحتش — null لو الخادم محطش انتهاء */
  view_once_expires_at?: string | null;
  /** نسخة التشفير: 0 = نص عادي، 1 = مشفرة E2EE (المرحلة 1) */
  enc_version?: number;
  /** تُملأ من العميل بعد الجلب — الرسالة مشفرة وفكها فشل (مفتاح ضايع
   *  أو ظرف تالف): بتتعرض كرسالة "مش قادرة تتقرا" مش كنص مشفر */
  decryptFailed?: boolean;
  /** تُملأ من العميل بعد الجلب — الرسالة دي مشفرة أصلًا (حتى لو اتفكت) */
  wasEncrypted?: boolean;
  /** تُملأ من العميل بعد الجلب — مفتاح الوسائط المفكوك من body
   *  الرسالة المشفرة (للصور/الفيديو/الفويس المشفرة) */
  mediaKey?: { k: string; n: string } | null;
  created_at: string;
  /** تُملأ من العميل بعد الجلب — ليست عمودًا في القاعدة */
  reply_preview?: ReplyPreview | null;
}

export type NotificationType =
  | 'new_message' | 'voice_note'
  | 'account' | 'security' | 'app_update'
  | 'post_like' | 'post_comment'
  | 'follow_request' | 'follow_accepted';

export interface AppNotification {
  id: string;
  user_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}

/** الاسم المعروض لأي مستخدم حسب إعدادات المشاركة: الاسم المعروض
 *  لو مشاركة المعلومات مفعّلة، وإلا الاسم المستعار. */
export function shownNameOf(
  p: Pick<Profile, 'share_info' | 'display_name' | 'anonymous_alias'>,
): string {
  return p.share_info && p.display_name ? p.display_name : p.anonymous_alias;
}

export interface Post {
  id: string;
  author_id: string;
  body: string;
  media_path: string | null;
  media_type: 'image' | 'video' | 'voice' | null;
  voice_duration: number | null;
  /** غلاف الفيديو لو الخادم بدأ يبعته (مسار في post-media أو رابط
   *  جاهز) — اختياري: لحد ما ييجي، ReelVideo بيولّد أول فريم محليًا */
  thumbnail_path?: string | null;
  poster_url?: string | null;
  repost_of: string | null;
  is_pinned: boolean;
  poll: { question: string; options: { text: string }[] } | null;
  poll_votes: number[] | null;
  my_vote: number | null;
  edited: boolean;
  created_at: string;
  shown_name: string;
  username: string | null;
  avatar_url: string | null;
  /** لقطة مجمّدة جديدة لصورة الكاتب — بديل avatar_url لو وصل */
  author_avatar_url?: string | null;
  likes_count: number;
  comments_count: number;
  liked_by_me: boolean;
  /** عدد مرات إعادة النشر — بيوصل من get_timeline بعد تطبيق هجرة المتابعين */
  reposts_count: number;
  /** أنا أعدت نشر البوست ده؟ — بيوصل من get_timeline بعد تطبيق هجرة المتابعين */
  reposted_by_me: boolean;
  /** كاتب البوست بيتابعني؟ — بيوصل من get_timeline بعد تطبيق هجرة المتابعين */
  follows_me?: boolean;
  saved_by_me: boolean;
  following_author: boolean;
  /** البوست ده بتاعي؟ — بييجي من الخادم */
  is_mine?: boolean;
  repost_body: string | null;
  repost_media_path: string | null;
  repost_media_type: string | null;
  repost_created_at: string | null;
  repost_author_name: string | null;
}

export interface PostComment {
  id: string;
  post_id: string;
  user_id: string;
  body: string;
  created_at: string;
  shown_name: string;
  avatar_url: string | null;
  /** التعليق ده بتاعي؟ — من الخادم */
  is_mine?: boolean;
}

export interface PostReportRow {
  post_id: string;
  reporter_id: string;
  reason: string;
  created_at: string;
  reports_count: number;
  post_body: string | null;
  post_hidden: boolean | null;
  reporter_name: string;
}

/** بطاقة بوست مشترك في الشات — شكل get_shared_post (migration 2026-12-17).
 *  null من الخادم = المنشور مش متاح للمستلم (محذوف/مخفي/خاص/محظور). */
export interface SharedPost {
  id: string;
  author_id: string;
  shown_name: string;
  username: string | null;
  avatar_url: string | null;
  body: string | null;
  media_path: string | null;
  media_type: 'image' | 'video' | 'voice' | null;
  voice_duration: number | null;
  media: { media_path: string; media_type: string; position: number }[];
  created_at: string;
}
