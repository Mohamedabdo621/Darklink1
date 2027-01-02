// DARKLINK — رموز التصميم الموحدة (مسافات/زوايا/خطوط/لمس).
// الألوان في src/theme.ts (ليل هادي/فاتح هادي) — هنا كل ما عداها،
// من مكان واحد، عشان الشاشات ما تخترعش أرقام جديدة.
// القيم مأخوذة من الاستخدام الفعلي الحالي في التطبيق.
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  /** مسافة بين المنشورات في الفييد (معتمدة: 30، من غير فاصل) */
  postGap: 30,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
  /** الصور زوايا حادة من غير إطار (قاعدة تصميم معتمدة) */
  photo: 0,
} as const;

export const fontSize = {
  caption: 12,
  small: 13,
  body: 15,
  title: 17,
  heading: 20,
  display: 26,
} as const;

export const iconSize = {
  sm: 18,
  md: 22,
  lg: 26,
} as const;

/** أقل مساحة لمس مريحة على أندرويد */
export const touchTarget = 44;

/** ارتفاع شريط التبويبات الأساسي قبل تكبير خط النظام */
export const tabBarHeight = 56;

export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radius;
