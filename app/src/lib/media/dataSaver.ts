// DARKLINK — وضع توفير البيانات (v1.6.0)
// لما يكون شغال، الصور والفيديو في الشات والتايملاين متنزلش تلقائيًا —
// بتظهر كبلاطة "دوس للتحميل" لحد ما المستخدم يدوس عليها.
// الإعداد لكل جهاز مش للحساب: MMKV (سريع، غير حساس) ومراية
// AsyncStorage عشان التراجع عن MMKV ما يضيّعش اختيار المستخدم.
//
// الحالة في مخزن Zustand واحد (توصيل تدريجي): الواجهة القديمة
// (loadDataSaver/getDataSaverCached/setDataSaver) زي ما هي بالظبط
// عشان الشاشات الحالية ما تتلمسش، والمكوّنات الجديدة تستخدم
// useDataSaver() فتتحدث فورًا لما الإعداد يتغير من أي مكان.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { getFastString, setFastString } from '../fastStorage';

const KEY = 'darklink:data-saver';

type DataSaverState = {
  /** null = لسه ما اتحمّلش من التخزين */
  value: boolean | null;
  set: (v: boolean | null) => void;
};

const useDataSaverStore = create<DataSaverState>((set) => ({
  value: null,
  set: (v) => set({ value: v }),
}));

/** هوك للمكوّنات: القيمة الحالية وتتحدث فورًا مع أي تغيير */
export function useDataSaver(): boolean {
  return useDataSaverStore((s) => s.value === true);
}

export async function loadDataSaver(): Promise<boolean> {
  const cached = useDataSaverStore.getState().value;
  if (cached !== null) return cached;
  const fast = getFastString(KEY);
  if (fast !== null) {
    const v = fast === '1';
    useDataSaverStore.getState().set(v);
    return v;
  }
  let v = false;
  try {
    v = (await AsyncStorage.getItem(KEY)) === '1';
    // هجرة لمرة واحدة: القيمة القديمة تدخل MMKV
    setFastString(KEY, v ? '1' : '0');
  } catch {
    v = false;
  }
  useDataSaverStore.getState().set(v);
  return v;
}

/** القيمة المتخزنة محليًا (من غير انتظار) — للاستخدام داخل المكوّنات */
export function getDataSaverCached(): boolean {
  let cached = useDataSaverStore.getState().value;
  if (cached === null) {
    const fast = getFastString(KEY);
    if (fast !== null) {
      cached = fast === '1';
      useDataSaverStore.getState().set(cached);
    }
  }
  return cached === true;
}

export async function setDataSaver(v: boolean): Promise<void> {
  useDataSaverStore.getState().set(v);
  setFastString(KEY, v ? '1' : '0');
  try {
    await AsyncStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    // تجاهل
  }
}
