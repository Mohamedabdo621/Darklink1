// DARKLINK — أنواع البيانات المشتركة (تطابق مخطط قاعدة البيانات)
export type IdentityMode = 'ghost' | 'public';
export type Language = 'ar' | 'en';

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
  interests: string[];
  /** تاريخ الميلاد (YYYY-MM-DD) — يُجمع في صفحة إكمال البيانات بعد التسجيل */
  birthdate: string | null;
  /** الجنس — اختياري */
  gender: 'male' | 'female' | 'prefer_not_to_say' | null;
  last_seen_at: string | null;
  is_vip: boolean;
  vip_until: string | null;
  vip_tier: 'silver' | 'gold' | null;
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
  /** اسم الشبح اللي اختاره المستخدم — null لحد ما يختار واحد */
  ghost_alias?: string | null;
  /** معرّف هوية الشبح (uuid ثابت لكل حساب) — هو اللي بيتخزن
   *  كطرف/مرسل في محادثات الشبح بدل الـ id الحقيقي */
  ghost_id?: string;
  /** آخر مرة اتغيّر فيها اسم الشبح (كولداون 30 يوم) */
  ghost_alias_changed_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** ما يراه الآخرون فقط — لا يحتوي أي بيانات حقيقية للحسابات المجهولة */
export interface PublicProfile {
  id: string;
  shown_name: string;
  /** الاسم العام — مقيّد من الخادم (public + share_info)؛ لتثبيت الاسم على نطاق المحادثة */
  display_name?: string | null;
  /** الاسم المستعار — ظاهر دائمًا؛ هو الاسم في المحادثات المجهولة */
  anonymous_alias?: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  identity_mode: IdentityMode;
  is_vip: boolean;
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
}

export interface Wallet {
  user_id: string;
  balance: number;
  updated_at: string;
}

export type TransactionType =
  | 'purchase' | 'gift_sent' | 'gift_received' | 'bonus' | 'refund' | 'vip'
  | 'transfer_sent' | 'transfer_received';

export interface Transaction {
  id: string;
  user_id: string;
  amount: number;
  type: TransactionType;
  status: 'pending' | 'completed' | 'sandbox_verified' | 'failed' | 'refunded';
  reference_id: string | null;
  created_at: string;
}

export interface GemPackage {
  id: string;
  name_key: string;
  gems: number;
  price_egp: number;
  play_product_id: string | null;
  active: boolean;
  sort: number;
}

export interface Gift {
  id: string;
  name_key: string;
  asset: string;
  price_gems: number;
  active: boolean;
  sort: number;
  seasonal?: boolean;
  available_until?: string | null;
}

export interface GiftSend {
  id: string;
  sender_id: string;
  receiver_id: string;
  gift_id: string;
  price_gems: number;
  conversation_id: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  user_a: string;
  user_b: string;
  /** نطاق المحادثة: 'public' أو 'ghost' — نفس الزوج ممكن يكون
   *  عنده محادثتين منفصلتين بنطاقين مختلفين */
  scope: 'public' | 'ghost';
  /** true لو المحادثة شبح — الطرف الشبح متخزن بـ ghost_id مش id حقيقي */
  is_ghost?: boolean;
  last_message_at: string;
  created_at: string;
  hidden_for: string[];
  pinned_for: string[];
  muted_for: string[];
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
  type: 'text' | 'image';
  body: string | null;
  media_path: string | null;
  caption: string | null;
  created_at: string;
  expires_at: string;
  /** تُملأ من العميل بعد الجلب — الستوري خلصت مدتها (24 ساعة) ولا لأ */
  expired?: boolean;
  /** لقطة مجمّدة لاسم الكاتب — من الخادم لو هجرة الهوية المجهولة أضافتها */
  shown_name?: string | null;
  /** لقطة مجمّدة لصورة الكاتب — من الخادم لو هجرة الهوية المجهولة أضافتها */
  author_avatar_url?: string | null;
  /** نطاق هوية الكاتب وقت النشر: 'public' أو 'ghost' */
  identity_scope?: 'public' | 'ghost';
}

export type MessageType = 'text' | 'image' | 'video' | 'file' | 'voice' | 'gift';

/** معاينة مختصرة للرسالة الأصلية عند الرد عليها (اقتباس) */
export interface ReplyPreview {
  id: string;
  sender_id: string;
  type: MessageType;
  body: string | null;
  is_deleted: boolean;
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
  gift_send_id: string | null;
  is_deleted: boolean;
  read_at: string | null;
  reply_to_id: string | null;
  /** رسالة مثبّتة في الشات (عمود اختياري) */
  is_pinned?: boolean;
  /** عينات سعة الصوت وقت التسجيل (موجة الفويس) — null للقديم وغير الصوتي */
  waveform?: number[] | null;
  /** الستوري اللي الرد ده عليها (رد ستوري) — null للرسايل العادية */
  story_id?: string | null;
  /** وقت آخر تعديل — null لو لم تُعدَّل (عمود اختياري حتى تطبيق الـ migration) */
  edited_at?: string | null;
  created_at: string;
  /** تُملأ من العميل بعد الجلب — ليست عمودًا في القاعدة */
  reply_preview?: ReplyPreview | null;
}

export type NotificationType =
  | 'new_message' | 'voice_note' | 'gift_received' | 'purchase_success'
  | 'account' | 'security' | 'app_update'
  | 'post_like' | 'post_comment';

export interface AppNotification {
  id: string;
  user_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}

/** الاسم المعروض لأي مستخدم حسب وضع هويته وإعدادات المشاركة.
 *  مع scope اختياري: الوضع الفعّال هو scope لو اتبعت، وإلا identity_mode
 *  الحالي — فالاسم بيتثبّت على نطاق المحادثة مش على الوضع الحالي.
 *  من غير scope السلوك مطابق لما كان عليه. */
export function shownNameOf(
  p: Pick<Profile, 'identity_mode' | 'share_info' | 'display_name' | 'anonymous_alias'>,
  scope?: 'public' | 'ghost',
): string {
  const mode = scope ?? p.identity_mode;
  return mode === 'public' && p.share_info && p.display_name
    ? p.display_name
    : p.anonymous_alias;
}

export interface Post {
  id: string;
  author_id: string;
  body: string;
  media_path: string | null;
  media_type: 'image' | 'video' | 'voice' | null;
  voice_duration: number | null;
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
  /** لقطة مجمّدة جديدة لصورة الكاتب (هجرة الهوية المجهولة) — بديل avatar_url لو وصل */
  author_avatar_url?: string | null;
  /** نطاق هوية الكاتب وقت النشر: 'public' أو 'ghost' */
  identity_scope?: 'public' | 'ghost';
  is_vip: boolean;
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
  /** البوست ده بتاعي؟ — بييجي من الخادم (لازم لبوستات الشبح بعد الرجوع للعام) */
  is_mine?: boolean;
  repost_body: string | null;
  repost_media_path: string | null;
  repost_media_type: string | null;
  repost_created_at: string | null;
  repost_author_name: string | null;
}

/** بوست في شريط «الأكثر تفاعلًا اليوم» — نسخة مختصرة */
export interface TrendingPost {
  id: string;
  author_id: string;
  body: string;
  media_path: string | null;
  media_type: 'image' | 'video' | 'voice' | null;
  voice_duration: number | null;
  created_at: string;
  shown_name: string;
  avatar_url: string | null;
  /** لقطة مجمّدة جديدة لصورة الكاتب (هجرة الهوية المجهولة) — بديل avatar_url لو وصل */
  author_avatar_url?: string | null;
  /** نطاق هوية الكاتب وقت النشر (هجرة الهوية المجهولة) */
  identity_scope?: 'public' | 'ghost';
  is_vip: boolean;
  likes_count: number;
  comments_count: number;
  liked_by_me: boolean;
}

export interface PostComment {
  id: string;
  post_id: string;
  user_id: string;
  body: string;
  created_at: string;
  shown_name: string;
  avatar_url: string | null;
  is_vip: boolean;
  /** التعليق ده بتاعي؟ — من الخادم (لازم لتعليقات الشبح بعد الرجوع للعام) */
  is_mine?: boolean;
  identity_scope?: 'public' | 'ghost';
}

export interface ReferralStats {
  code: string;
  invited: number;
  gems_earned: number;
  rewards_today: number;
}

export interface ReferralRow {
  referrer_id: string;
  referred_id: string;
  rewarded: boolean;
  created_at: string;
  referrer_name: string;
  referred_name: string;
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
