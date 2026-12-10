// DARKLINK — كشف الاتصال (item 54)
// NetInfo (مثبّت أصلًا 12.0.1): الحالة الحية للشاشات + فحص
// لقطة واحدة للخدمات اللي محتاجة تقرر قبل ما تنادي الشبكة.
import { useEffect, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';

/** حالة الاتصال الحية — true افتراضي لحد ما أول حدث يوصل
 *  (عشان الشاشة متفتكرش نفسها أوفلاين لحظة الفتح). */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      setOnline(!!state.isConnected);
    });
    return () => unsub();
  }, []);
  return online;
}

/** فحص لقطة واحدة: متصل دلوقتي ولا لأ (false لو NetInfo مش متاح). */
export async function fetchOnline(): Promise<boolean> {
  try {
    const state = await NetInfo.fetch();
    return !!state.isConnected;
  } catch {
    return false;
  }
}
