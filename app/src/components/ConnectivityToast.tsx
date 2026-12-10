// DARKLINK — تنبيه اتصال عابر (item 54 CORRECTION، Alex 2026-12-10):
// مفيش لافتة ثابتة لعدم الاتصال — على كل تغيير اتصال بيظهر توست
// صغير مرة واحدة («أنت غير متصل» / «عُدت متصلاً») وبيختفي لوحده
// بعد ~3 ثواني، زي فيسبوك. بيتوصّل مرة واحدة في _layout فوق كل
// الشاشات. النص من chat.offlineToast / chat.onlineToast
// (مفاتيح جديدة — شوف LOCALES-NEEDED-L.md؛ الـ defaultValue عربي
// لحد ما المفاتيح تنزل في locales.ts).
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useOnlineStatus } from '../lib/offline/connectivity';

/** مدة ظهور التوست قبل ما يختفي لوحده */
const TOAST_MS = 3000;

export function ConnectivityToast() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const online = useOnlineStatus();
  const [toast, setToast] = useState<'offline' | 'online' | null>(null);
  /** آخر حالة اتعرضت — التوست بيظهر على الانتقال بس، ومش بيتعاد
   *  طول ما الحالة ثابتة (حتى لو الكومبوننت اتعاد رسمه). */
  const prevOnlineRef = useRef(true);

  useEffect(() => {
    if (online === prevOnlineRef.current) return;
    prevOnlineRef.current = online;
    setToast(online ? 'online' : 'offline');
  }, [online]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!toast) return null;
  return (
    <View style={[styles.wrap, { top: insets.top + 8 }]} pointerEvents="none">
      <View style={styles.pill}>
        <Text style={styles.text}>
          {toast === 'offline'
            ? t('chat.offlineToast', { defaultValue: 'أنت غير متصل' })
            : t('chat.onlineToast', { defaultValue: 'عُدت متصلاً' })}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9999,
  },
  /** حبّة داكنة مسطّحة من غير حدود — زي توست فيسبوك */
  pill: {
    backgroundColor: 'rgba(20, 20, 22, 0.92)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  text: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
});
