export type PageRoute = 'home' | 'download' | 'privacy' | 'terms' | 'share' | 'post';

export interface ShareContext {
  kind: 'u' | 'r';
  code: string;
}

export interface PostContext {
  id: string;
}

export const DARKLINK_LINKS = {
  // Direct APK download via Internet Archive (verified 200).
  // Replace the IA file with the new APK under the SAME filename
  // (app-release.apk) so this link stays unchanged — only the SHA-256
  // in RELEASE_DETAILS below changes (update it from the uploaded file).
  apkRelease: 'https://archive.org/download/darklink-apk/app-release.apk',
  telegram: 'https://t.me/darklink_app',
  instagram: 'https://www.instagram.com/darklink.app',
  supportEmail: 'Darklinksupport@gmail.com',
} as const;

export const LAUNCH_DATE_ISO = '2026-12-01T12:00:00+02:00';

export interface FeatureItem {
  id: 'chat' | 'posts' | 'foryou' | 'levels' | 'ai';
  index: string;
  title: string;
  subtitle: string;
  description: string;
  meta: string;
  span: 'wide' | 'standard';
  accent: 'violet' | 'fuchsia' | 'gold';
}

export const FEATURES: FeatureItem[] = [
  {
    id: 'chat',
    index: '01',
    title: 'شات مشفّر طرف لطرف',
    subtitle: 'محادثات خاصة آمنة',
    description: 'رسايل نصية وصوتية وصور مشفرة طرف لطرف — محدش يقدر يقراها غيرك انت والطرف التاني، ولا حتى إحنا. ومفاتيح التشفير عايشة على موبايلك بس.',
    meta: 'نص · صوت · صور · تشفير طرف لطرف',
    span: 'wide',
    accent: 'violet',
  },
  {
    id: 'posts',
    index: '02',
    title: 'بوستات وتفاعل',
    subtitle: 'انشر وشارك',
    description: 'بوستات نص وصور، تعليقات وردود، لايك وحفظ، وبولات — وإعادة نشر بتعليقك على أي بوست يعجبك.',
    meta: 'بوستات · تعليقات وردود · إعادة نشر بتعليق · بولات',
    span: 'standard',
    accent: 'fuchsia',
  },
  {
    id: 'foryou',
    index: '03',
    title: 'تبويب «لك» — ليك انت بس',
    subtitle: 'خوارزمية عرض شخصية',
    description: 'الخط الزمني بيتعلم من اللي بتتابعه وبتتفاعل معاه، ويرتب البوستات على ذوقك — مع تنويع واكتشاف ناس جديدة.',
    meta: 'ترتيب شخصي · تنويع · اكتشاف',
    span: 'wide',
    accent: 'fuchsia',
  },
  {
    id: 'levels',
    index: '04',
    title: 'مستويات وخبرة',
    subtitle: 'كل ما تتكلم مستواك يعلى',
    description: '100 مستوى — خبرتك بتزيد كل ما تتكلم وتنشر وتتفاعل، وشريط مستواك باين على الرئيسية.',
    meta: '100 مستوى · بيزيد بالكلام والنشر',
    span: 'standard',
    accent: 'gold',
  },
  {
    id: 'ai',
    index: '05',
    title: 'مساعد Darklink AI',
    subtitle: 'ذكاء اصطناعي مفتوح',
    description: 'اسأله أي حاجة — يشرح ويكتب ويترجم ويساعدك، ويجاوبك عن التطبيق — 20 رسالة في اليوم.',
    meta: 'مساعد مفتوح · 20 رسالة في اليوم',
    span: 'standard',
    accent: 'violet',
  },
];

export const RELEASE_DETAILS = {
  version: 'v1.0.0',
  statusText: 'متاحة دلوقتي للتحميل',
  date: '6 ديسمبر 2026',
  platform: 'أندرويد (APK)',
  size: '~141MB',
  // TODO: حدّث الحجم والبصمة من ملف الـ APK الجديد بعد رفعه على
  // Internet Archive (نفس الاسم app-release.apk) وقبل النشر.
  sha256: 'f89647339b1793659a390d290d9dafe885310dbbcf7d1aa749aa6c68e1cc3697',
};

export const PRIVACY_CLAUSES = [
  {
    title: 'هويتك',
    body: 'لكل حساب هوية عامة واحدة — الاسم والصورة والنبذة اللي تختارهم. تاريخ ميلادك مش بيظهر لحد.',
  },
  {
    title: 'بياناتك',
    body: 'نخزن بريدك وملفك ورسائلك لتشغيل الخدمة فقط، ولا نبيع بياناتك.',
  },
  {
    title: 'التشفير',
    body: 'رسايلك الخاصة (1:1) — نص وصور وفيديو وصوت — مشفرة طرف لطرف: محدش يقدر يقراها غيرك انت والطرف التاني، ولا حتى إحنا. مفاتيح التشفير عايشة على موبايلك بس. محادثاتك مع مساعد الذكاء الاصطناعي ومنشوراتك وقصصك وتعليقاتك مش مشفرة.',
  },
  {
    title: 'الوسائط',
    body: 'الصور والرسائل الصوتية مخزنة في مساحات خاصة لا يصل إليها إلا أطراف المحادثة.',
  },
  {
    title: 'الحذف',
    body: 'يمكنك حذف حسابك من الإعدادات، ويُحذف ملفك وبياناتك المرتبطة نهائيًا.',
  },
];

export const TERMS_CLAUSES = [
  {
    title: 'قواعد السلوك والأمان',
    body: 'يمنع إساءة الاستخدام أو انتحال الشخصية أو مضايقة المستخدمين؛ استخدم الحظر والإبلاغ.',
  },
  {
    title: 'حذف الحساب',
    body: 'يمكنك حذف حسابك نهائيًا من الإعدادات في أي وقت؛ بيتمسح ملفك ورسايلك ومنشوراتك وقصصك وتفاعلاتك ومحادثاتك مع المساعد.',
  },
];
