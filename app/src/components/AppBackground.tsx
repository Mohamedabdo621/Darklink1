// DARKLINK — خلفية التطبيق «ليل هادي / فاتح هادي» (معتمد 2026-12-15):
// لون سادة هادي يغطي الشاشة كاملة من غير فراغات ومن غير صور/توهج.
// بتترسم مرة واحدة في الـ root layout ورا كل الشاشات.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

export function AppBackground() {
  const { colors } = useTheme();
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}
      pointerEvents="none"
    />
  );
}
