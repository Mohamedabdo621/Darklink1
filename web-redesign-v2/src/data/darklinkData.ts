export type PageRoute = 'home' | 'download' | 'privacy' | 'terms' | 'share' | 'post';

export interface ShareContext {
  kind: 'u' | 'r';
  code: string;
}

export interface PostContext {
  id: string;
}

export const DARKLINK_LINKS = {
  // Direct APK download via Internet Archive (verified 200, 147,897,448 B).
  // Dec 1 after the 10:49 Expo build: replace the IA file with the real
  // DARKLINK-1.0.0.apk under the SAME filename (app-release.apk) so this
  // link stays unchanged — only the SHA-256 below changes.
  apkRelease: 'https://archive.org/download/darklink-apk/app-release.apk',
  telegram: 'https://t.me/darklink_app',
  instagram: 'https://www.instagram.com/darklink.app',
  supportEmail: 'Darklinksupport@gmail.com',
} as const;

export const LAUNCH_DATE_ISO = '2026-12-01T16:00:00+02:00';

export interface FeatureItem {
  id: 'chat' | 'gifts' | 'gems' | 'vip' | 'privacy' | 'community';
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
    title: 'شات مرن بهويتك أو بدونها',
    subtitle: 'محادثات فورية وآمنة',
    description: 'محادثات خاصة، رسايل صوتية وصور — بهويتك الحقيقية أو في الوضع المجهول بضغطة واحدة.',
    meta: 'رسايل صوتية · صور · تبديل فوري للهوية',
    span: 'wide',
    accent: 'violet',
  },
  {
    id: 'gifts',
    index: '02',
    title: 'هدايا تفاعلية',
    subtitle: 'من 10 لـ 1000 جوهرة',
    description: 'ابعت واستقبل هدايا من 10 لـ 1000 جوهرة، وخلي حسابك يلمع قدام أصحابك.',
    meta: 'تأثيرات بصرية · سجل معاملات فوري',
    span: 'standard',
    accent: 'fuchsia',
  },
  {
    id: 'gems',
    index: '03',
    title: 'جواهر ومكافآت يومية',
    subtitle: 'اجمع واستبدل',
    description: 'اجمع جواهر من المهام اليومية والمكافآت، واستبدلها بمميزات حصرية جوه التطبيق.',
    meta: 'مهام يومية · محفظة محمية من الخادم',
    span: 'standard',
    accent: 'violet',
  },
  {
    id: 'vip',
    index: '04',
    title: 'عضوية VIP الفضية والذهبية',
    subtitle: 'شارة وحضور استثنائي',
    description: 'مميزات وشارة وخصوصية زيادة — باقات فضي ودهبي مصممة لتجربة أرقى.',
    meta: 'VIP فضي · VIP دهبي · أولوية الظهور',
    span: 'wide',
    accent: 'gold',
  },
  {
    id: 'privacy',
    index: '05',
    title: 'خصوصية وتحكم كامل',
    subtitle: 'هويتك زي ما إنت عايزها',
    description: 'بلوك وريبورت لأي حد يضايقك، ومفيش عرض لاسمك أو بريدك في الوضع المجهول.',
    meta: 'حظر فوري · مساحات وسائط خاصة · حذف نهائي',
    span: 'standard',
    accent: 'violet',
  },
  {
    id: 'community',
    index: '06',
    title: 'مجتمع وبولات حية',
    subtitle: 'تفاعل مع ناس شبهك',
    description: 'بوستات وبولات وتفاعل حقيقي مع ناس بتشاركك نفس الاهتمامات في «المجتمع».',
    meta: 'بوستات · تصويت مباشر · نقاشات',
    span: 'standard',
    accent: 'fuchsia',
  },
];

export interface PromoCodeItem {
  code: string;
  reward: string;
  limit: string;
  tone: 'gold' | 'violet';
  description: string;
}

export const LAUNCH_PROMOS: PromoCodeItem[] = [
  {
    code: 'DARKLINK100',
    reward: '100 جوهرة هدية',
    limit: 'لأول 100 مستخدم',
    tone: 'violet',
    description: 'سجّل أول ما التطبيق ينزل يوم 1 ديسمبر واستبدل الكود من جوه حسابك.',
  },
  {
    code: 'DARKLINKVIP',
    reward: 'عضوية VIP مجانًا',
    limit: 'لأول 5 مستخدمين',
    tone: 'gold',
    description: 'تفعيل فوري لشارة ومميزات VIP عند استخدام الكود فور الإطلاق.',
  },
];

export const RELEASE_DETAILS = {
  version: 'v1.0.0',
  statusText: 'متاحة يوم الإطلاق',
  date: '1 ديسمبر 2026',
  platform: 'أندرويد (APK)',
  size: '~141MB',
  sha256: '11b7a724fc1a4d0849a6698d3847109a498d58f6615451f9451a3d8b93ed0edc',
};

export const PRIVACY_CLAUSES = [
  {
    title: 'هويتك',
    body: 'عند اختيار الوضع المجهول لا نعرض اسمك الحقيقي أو بريدك لأي مستخدم آخر، في التطبيق أو عبر واجهات البرمجة. يظهر للآخرين اسمك المستعار فقط.',
  },
  {
    title: 'بياناتك',
    body: 'نخزن بريدك وملفك ورسائلك ومحفظتك لتشغيل الخدمة فقط، ولا نبيع بياناتك.',
  },
  {
    title: 'الوسائط',
    body: 'الصور والرسائل الصوتية مخزنة في مساحات خاصة لا يصل إليها إلا أطراف المحادثة.',
  },
  {
    title: 'المحفظة',
    body: 'لا يمكن تعديل رصيدك من التطبيق؛ كل العمليات تتم من الخادم وتُسجل في سجل معاملات.',
  },
  {
    title: 'الحذف',
    body: 'يمكنك حذف حسابك من الإعدادات، ويُحذف ملفك وبياناتك المرتبطة نهائيًا.',
  },
];

export const TERMS_CLAUSES = [
  {
    title: 'الهدايا الافتراضية',
    body: 'الهدايا افتراضية داخل التطبيق ولا قيمة نقدية لها ولا يمكن سحبها.',
  },
  {
    title: 'قواعد السلوك والأمان',
    body: 'يمنع إساءة الاستخدام أو انتحال الشخصية أو مضايقة المستخدمين؛ استخدم الحظر والإبلاغ.',
  },
  {
    title: 'شراء الجواهر',
    body: 'شراء الجواهر يتم بالدفع اليدوي داخل التطبيق (فودافون كاش أو اتصالات كاش) مع رفع إثبات الدفع ومراجعة الإدارة؛ لا يوجد دفع بالبطاقة ولا وضع تجريبي.',
  },
];
