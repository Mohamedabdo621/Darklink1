// نسخة الويب من الفيديو الافتتاحي: مفيش فيديو على الويب أصلًا.
// امتداد .web بيتحل بدل SplashIntro.tsx على الويب، فـ Metro مبيضمّش
// splash-intro.mp4 لحزمة الويب من الأساس — وشاشة التحميل الخفيفة
// (لوجو + سبينر) في src/app/index.tsx هي اللي بتظهر بدل الفيديو.
// على الموبايل SplashIntro.tsx الأصلي بيفضل زي ما هو بالظبط.
export default function SplashIntro(_props: { onDone: () => void }) {
  return null;
}
