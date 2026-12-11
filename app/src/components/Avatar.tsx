import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';
import { fonts } from '../theme';

/** الحرف الأول من الاسم (يدعم العربي والإنجليزي) */
function initialOf(name?: string | null): string {
  const ch = (name ?? '').trim().charAt(0);
  return ch || '؟';
}

/** دائرة بالحرف الأول على خلفية لافندر باهتة — بديل الصورة الرمزية الافتراضية */
export function AvatarInitial({ name, size }: { name?: string | null; size: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tint,
      }}>
      <Text
        style={{
          color: colors.primaryBright,
          fontSize: Math.round(size * 0.42),
          fontWeight: '700',
          fontFamily: fonts.family.arabic,
        }}>
        {initialOf(name)}
      </Text>
    </View>
  );
}

/**
 * صورة رمزية موحدة في كل مكان: دائرة عادية من غير أي إطار؛
 * ولو مفيش صورة تظهر دائرة الحرف الأول بنفس الشكل.
 * (إطار قوس قزح اتلغى نهائي — برواز الستوري بقى في صف الستوري بس)
 */
export function Avatar({
  uri,
  name,
  size,
}: {
  uri?: string | null;
  name?: string | null;
  size: number;
}) {
  // لو الرابط الموقّع المحفوظ انتهت صلاحيته (ساعة) الصورة بتفشل —
  // نرجع لدائرة الحرف الأول بدل دائرة فاضية، لحد ما التحديث الخلفي
  // يجيب رابط جديد. (تصفير الخطأ وقت تغيير الرابط — نمط ضبط الحالة
  // أثناء الرسم، مش تأثير — عشان الـ lint مبيقبلش setState في effect).
  const [imgError, setImgError] = useState(false);
  const [prevUri, setPrevUri] = useState(uri);
  if (prevUri !== uri) {
    setPrevUri(uri);
    setImgError(false);
  }
  return uri && !imgError ? (
    <Image
      source={{ uri }}
      style={{ width: size, height: size, borderRadius: size / 2 }}
      contentFit="cover"
      cachePolicy="memory-disk"
      recyclingKey={uri}
      onError={() => setImgError(true)}
    />
  ) : (
    <AvatarInitial name={name} size={size} />
  );
}
