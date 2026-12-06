// DARKLINK — خلفية التطبيق (أورورا): صورة ثابتة + طبقة تدرّج بنفسجي
// غامق تحتها، بتتغطى على الشاشة كاملة (cover). بتترسم مرة واحدة في
// الـ root layout ورا الـ Stack كله، فبتبان في كل الشاشات (تبويبات،
// شات، عارض وسائط، ستوري، أونبوردنج) — من غير أي طبقة سودا معتمة
// فوقها. الغامقة للوضع الليلي والفاتحة لوضع النهار، حسب الثيم.
// التدرج اللي تحت الصورة بيضمن إن مفيش حتة سودا/بيضا مطفية حتى لو
// الصورة لسه بتحمّل أو فشل تحميلها — الصور نفسها هادية أصلًا عشان
// الكلام يفضل مقروء.
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../contexts/ThemeContext';

// تدرج قاعدة الخلفية: بنفسجي غامق ← شبه أسود / لافندر باهت ← أبيض
const darkBase: [string, string, string] = ['#2a1150', '#150826', '#05010a'];
const lightBase: [string, string, string] = ['#e9e2f8', '#f4effc', '#ffffff'];

export function AppBackground() {
  const { resolved } = useTheme();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={resolved === 'light' ? lightBase : darkBase}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Image
        source={
          resolved === 'light'
            ? require('../../assets/bg-aurora-light.jpg')
            : require('../../assets/bg-aurora-dark.jpg')
        }
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
        resizeMode="cover"
      />
    </View>
  );
}
