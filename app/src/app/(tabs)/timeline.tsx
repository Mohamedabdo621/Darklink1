// تبويب المجتمع اتلغى في إعادة تصميم 2026-12-04 — الفيد بقى في
// الرئيسية (فلاتر الكل/أصدقائي/الرائج/محفوظ). الملف ده بيفضل موجود
// عشان اللينكات القديمة (هاشتاج #) متتكسرش: بيحوّل للرئيسية.
import { useEffect } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '../../components/ui';

export default function TimelineRedirect() {
  const params = useLocalSearchParams<{ tag?: string }>();
  useEffect(() => {
    if (params.tag) {
      router.replace({ pathname: '/(tabs)/home', params: { tag: params.tag } });
    } else {
      router.replace('/(tabs)/home');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Screen>{null}</Screen>;
}
