import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';
import { fonts } from '../theme';
import { GradientRing } from './ui';

/** الحرف الأول من الاسم (يدعم العربي والإنجليزي) */
function initialOf(name?: string | null): string {
  const ch = (name ?? '').trim().charAt(0);
  return ch || '؟';
}

/** دائرة زجاجية شفافة بالحرف الأول — بديل الصورة الرمزية الافتراضية */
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
        backgroundColor: colors.glass,
        borderWidth: 1,
        borderColor: colors.glassBorder,
      }}>
      <Text
        style={{
          color: colors.text,
          fontSize: Math.round(size * 0.42),
          fontFamily: fonts.families.jakartaBold,
        }}>
        {initialOf(name)}
      </Text>
    </View>
  );
}

/**
 * صورة رمزية موحدة في كل مكان: إطار قوس قزح + خلفية زجاجية شفافة؛
 * ولو مفيش صورة تظهر دائرة الحرف الأول بنفس الإطار.
 * (لا مزيد من الدائرة البنفسجية المصمتة)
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
  const inner = size - 6;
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
  return (
    <GradientRing size={size}>
      {uri && !imgError ? (
        <Image
          source={{ uri }}
          style={{ width: inner, height: inner, borderRadius: inner / 2 }}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={uri}
          onError={() => setImgError(true)}
        />
      ) : (
        <AvatarInitial name={name} size={inner} />
      )}
    </GradientRing>
  );
}
