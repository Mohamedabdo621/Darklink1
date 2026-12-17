import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

/**
 * حالة خطأ مشغّل فيديو باينة + «حاول تاني» — نفس لغة ReelVideo
 * في التغذية، للمشغلات برّه التغذية (عارض الوسائط/الستوري/الشات)
 * عشان الخطأ ما يعديش صامت على شاشة سودا. التسجيل وإعادة تحميل
 * المصدر مسؤولية المستدعي (onRetry) — المكوّن ده عرض بس.
 * zIndex عالي عشان الزرار يفضل قابل للدوس فوق مناطق لمس
 * الستوري وعناصر تحكم العارض الأصلية.
 */
export function VideoErrorOverlay({ onRetry }: { onRetry: () => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  // box-none: الزرار بس بيستقبل اللمس — إغلاق/تنقل الشاشة اللي
  // ورا الطبقة يفضل شغال (مهم خصوصًا في مرة واحدة)
  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Ionicons name="videocam-off-outline" size={30} color="#fff" />
      <Text style={styles.text}>
        {ar ? 'الفيديو مش بيشتغل دلوقتي' : "This video can't play right now"}
      </Text>
      <TouchableOpacity
        style={styles.retryBtn}
        hitSlop={8}
        onPress={onRetry}
        accessibilityLabel={t('common.retry')}>
        <Ionicons name="refresh" size={16} color="#fff" />
        <Text style={styles.retryText}>{t('common.retry')}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 24,
    zIndex: 20,
    elevation: 20,
  },
  text: { color: '#fff', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minHeight: 40,
  },
  retryText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
