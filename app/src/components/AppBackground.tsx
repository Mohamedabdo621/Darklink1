// DARKLINK — خلفية التطبيق (أورورا): صورة ثابتة ورا كل حاجة في
// الشاشات اللي بتستخدم `Screen` — الغامقة للوضع الليلي والفاتحة
// لوضع النهار، حسب الثيم. نفس نمط خلفية الشات (chat-bg-*.jpg):
// صورة بتتغطى على الشاشة كاملة (cover)، من غير أي طبقة تعتيم —
// الصور نفسها هادية أصلًا عشان الكلام يفضل مقروء.
import React from 'react';
import { Image, StyleSheet } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

export function AppBackground() {
  const { resolved } = useTheme();
  return (
    <Image
      source={
        resolved === 'light'
          ? require('../../assets/bg-aurora-light.jpg')
          : require('../../assets/bg-aurora-dark.jpg')
      }
      style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
      resizeMode="cover"
      pointerEvents="none"
    />
  );
}
