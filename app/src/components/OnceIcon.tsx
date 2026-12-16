import React from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

/** أيقونة «مرة واحدة» (١ في دائرة) — الامتلاء أبيض في الليلي وأسود
 *  في النهاري بلا بنفسجي (قرار Alex: الصور والفويس والفيديو زي بعض).
 *  غير المفعّلة: إطار رفيع شفاف الخلفية. onPurple: فوق فقاعة مرسلة. */
export function OnceIcon({
  size = 34,
  active = false,
  dashed = false,
  onPurple = false,
}: {
  size?: number;
  active?: boolean;
  dashed?: boolean;
  onPurple?: boolean;
}) {
  const { resolved, colors } = useTheme();
  const dark = resolved !== 'light';
  const fill = dark ? '#ffffff' : '#000000';
  const fillText = dark ? '#000000' : '#ffffff';
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? fill : 'transparent',
        borderWidth: active ? 0 : 1.5,
        borderStyle: dashed ? 'dashed' : 'solid',
        borderColor: onPurple
          ? 'rgba(255,255,255,0.75)'
          : dark
            ? 'rgba(255,255,255,0.55)'
            : 'rgba(23,20,31,0.45)',
      }}>
      <Text
        style={{
          color: active ? fillText : onPurple ? '#ffffff' : colors.text,
          fontSize: Math.round(size * 0.42),
          fontWeight: '800',
          lineHeight: Math.round(size * 0.5),
        }}>
        1
      </Text>
    </View>
  );
}
