// DARKLINK — خلفية التطبيق (عائلة الموجات، items 15 + 40): صورة ثابتة +
// طبقة تدرّج تحتها، بتتغطى على الشاشة كاملة (cover). بتترسم مرة واحدة في
// الـ root layout ورا الـ Stack كله (variant الافتراضي main)؛ والشاشات
// اللي ليها أخت مختلفة بترسم AppBackground بتاعها فوق (chat / calm /
// login) — الصورة معتمة فبتغطي اللي تحتها. الغامقة للوضع الليلي والفاتحة
// لوضع النهار، حسب الثيم.
// التدرج اللي تحت الصورة بيضمن إن مفيش حتة فاضية حتى لو الصورة لسه
// بتحمّل أو فشل تحميلها — قاعدة #080711 داكن / أبيض فاتح، نفس لون
// خلفية الـ splash. أبدًا contain ولا ارتفاع ثابت.
import React from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../contexts/ThemeContext';
import type { ResolvedMode } from '../theme';

/** أخت الخلفية حسب المكان — نفس العائلة، تكوين مختلف:
 *  main = الرئيسية/الخلاصة، chat = الشات (موجات على الأطراف والوسط
 *  فاضي عشان الرسايل)، calm = البروفايل/الإعدادات (أهدى أخت — موجة
 *  باهتة واحدة تحت)، login = الدخول/الترحيب (موجات من أعلى الشمال). */
export type BackgroundVariant = 'main' | 'chat' | 'calm' | 'login';

/** مصادر صور العائلة (داكن + فاتح) — require ثابت عشان الـ bundler
 *  يضمّها. الشات (Agent D) بيستخدم getBackgroundSource للخلفية
 *  الافتراضية بتاعته؛ وباقي الشاشات بتمرّر variant لـ AppBackground. */
export const backgroundSources: Record<
  ResolvedMode,
  Record<BackgroundVariant, ImageSourcePropType>
> = {
  dark: {
    main: require('../../assets/backgrounds/dark-main.jpg'),
    chat: require('../../assets/backgrounds/dark-chat.jpg'),
    calm: require('../../assets/backgrounds/dark-calm.jpg'),
    login: require('../../assets/backgrounds/dark-login.jpg'),
  },
  light: {
    main: require('../../assets/backgrounds/light-main.jpg'),
    chat: require('../../assets/backgrounds/light-chat.jpg'),
    calm: require('../../assets/backgrounds/light-calm.jpg'),
    login: require('../../assets/backgrounds/light-login.jpg'),
  },
};

export function getBackgroundSource(
  mode: ResolvedMode,
  variant: BackgroundVariant,
): ImageSourcePropType {
  return backgroundSources[mode][variant];
}

// تدرج قاعدة الخلفية: شبه أسود (#080711) / أبيض هادي — من غير أي صبغة
// بنفسجي، عشان لو الصورة فشلت الشاشة تفضل سادة مش فاضية.
const darkBase: [string, string, string] = ['#0d0a18', '#080711', '#05010a'];
const lightBase: [string, string, string] = ['#eef0f4', '#f7f8fa', '#ffffff'];

export function AppBackground({ variant = 'main' }: { variant?: BackgroundVariant }) {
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
        source={backgroundSources[resolved][variant]}
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
        resizeMode="cover"
      />
    </View>
  );
}
