import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';
import { refreshAvatarSignedUrl } from '../services/profile';

/** الحرف الأول من الاسم (يدعم العربي والإنجليزي) */
function initialOf(name?: string | null): string {
  const ch = (name ?? '').trim().charAt(0);
  return ch || '؟';
}

/** دائرة سطح هادي بالحرف الأول — بديل الصورة الرمزية الافتراضية */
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
        backgroundColor: colors.surfaceLight,
      }}>
      <Text
        style={{
          color: colors.text,
          fontSize: Math.round(size * 0.42),
          fontWeight: '700',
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
  // الرابط الموقّع صلاحيته ساعة: عند فشل التحميل نجدّده تلقائيًا
  // (حتى مرتين) بدل البقاء على دائرة الحرف، والصورة تظهر فورًا.
  const [currentUri, setCurrentUri] = useState(uri);
  const [imgError, setImgError] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [prevUri, setPrevUri] = useState(uri);
  if (prevUri !== uri) {
    setPrevUri(uri);
    setCurrentUri(uri);
    setImgError(false);
    setAttempts(0);
  }
  const handleError = () => {
    if (attempts >= 2 || !currentUri) {
      setImgError(true);
      return;
    }
    const attempt = attempts + 1;
    setAttempts(attempt);
    const failed = currentUri;
    void refreshAvatarSignedUrl(failed).then((fresh) => {
      if (fresh && fresh !== failed) {
        setCurrentUri(fresh);
        setImgError(false);
      } else if (fresh) {
        // نفس الرابط رجع: إعادة تحميل واحدة بإزاحة كاش الصورة
        setCurrentUri(`${fresh}${fresh.includes('?') ? '&' : '?'}r=${attempt}`);
        setImgError(false);
      } else {
        setImgError(true);
      }
    });
  };
  return currentUri && !imgError ? (
    <Image
      source={{ uri: currentUri }}
      style={{ width: size, height: size, borderRadius: size / 2 }}
      contentFit="cover"
      cachePolicy="memory-disk"
      recyclingKey={currentUri}
      transition={0}
      onError={handleError}
    />
  ) : (
    <AvatarInitial name={name} size={size} />
  );
}
