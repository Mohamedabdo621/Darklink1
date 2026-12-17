import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

// DARKLINK — حالة فيديو التغذية المشتركة على مستوى الجلسة
// (قرار Alex 2026-12-17):
// ١) الصوت sticky للجلسة: فكّ الكتم من أي فيديو يفكّه عن الكل،
//    والكتم من أي فيديو يكتم الكل — ويفضل كده طول ما التطبيق
//    شغال (بيتصفّر مع إعادة تشغيل التطبيق، زي إنستجرام).
// ٢) فيديو واحد بس اللي يشتغل في اللحظة: الأكثر ظهورًا على
//    الشاشة (≥٥٠٪ منه باين). الباقي واقف على إطاره — بلا صوتين
//    فوق بعض بعد فك الكتم، وبلا مفككات زيادة شغالة على الفاضي.

let sessionMuted = true;
const muteListeners = new Set<() => void>();

export function setFeedVideoMuted(muted: boolean) {
  if (sessionMuted === muted) return;
  sessionMuted = muted;
  muteListeners.forEach((fn) => fn());
}

type VolumeResult = { volume: number; type?: string };
type VolumeSubscription = { remove: () => void };
type VolumeManagerApi = {
  getVolume: () => Promise<VolumeResult>;
  addVolumeListener: (cb: (result: VolumeResult) => void) => VolumeSubscription;
};

// مستمع أزرار صوت الموبايل (قرار Alex 2026-12-17، زي إنستجرام):
// رفع صوت الميديا أثناء ما فيديو التغذية شغال يفك كتم الجلسة،
// وخفضه لحد الصفر يكتمها. الحالة sticky بعدها لكل الفيديوهات.
// مرجع عدّي: مستمع واحد بس مهما كان عدد الفيديوهات الشغالة،
// وبيتشال أول ما مفيش فيديو نشط (تبويب تاني/خلفية).
// حدّ معروف: لو الصوت على الآخر أصلًا، ضغطة الرفع مبتولّدش حدث
// تغيّر فمفيش فك كتم — زرار السماعة على الفيديو هو البديل.
let volumeButtonUsers = 0;
let volumeSubscription: VolumeSubscription | null = null;
let lastKnownVolume: number | null = null;
let volumeListenerGeneration = 0;

function loadVolumeManager(): VolumeManagerApi | null {
  if (Platform.OS === 'web') return null;
  try {
    // require كسول جوه try: لو الموديول الناتيف مش في البناء
    // (Expo Go/نسخة قديمة) التطبيق يكمل من غير الميزة بدل ما يقع
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-volume-manager') as {
      VolumeManager?: VolumeManagerApi;
    };
    return mod.VolumeManager ?? null;
  } catch {
    return null;
  }
}

function startVolumeButtonListener() {
  // عزل لغم المكتبة: react-native-volume-manager@2.2.0 بيسجّل
  // BroadcastReceiver من غير RECEIVER_NOT_EXPORTED، وعلى
  // Android 14+ (API 34) مع targetSdk حديث التسجيل ده بيرمي
  // SecurityException ناتيف يقفل التطبيق — وtry/catch في JS
  // ما يمسكوش. فعلى API 34+ ما بنلمسش المستمع أصلًا؛ زرار
  // السماعة على الفيديو شغال عادي. يتشال العزل ده لما المكتبة
  // تصلّح التسجيل أو نبدّلها.
  if (Platform.OS === 'android' && Number(Platform.Version) >= 34) return;
  const generation = ++volumeListenerGeneration;
  const manager = loadVolumeManager();
  if (!manager) return;
  // خط الأساس الأول: من غيره أول حدث ممكن يكون خفضًا من مستوى
  // أعلى فيتفسر غلط على إنه رفع
  manager
    .getVolume()
    .then(({ volume }) => {
      if (generation !== volumeListenerGeneration || volumeButtonUsers === 0) return;
      lastKnownVolume = volume;
      try {
        volumeSubscription = manager.addVolumeListener((result) => {
          // أندرويد بيبلّغ أنواع صوت تانية (رنين/منبه) — الميديا بس
          if (result.type && result.type !== 'music') return;
          const prev = lastKnownVolume;
          lastKnownVolume = result.volume;
          if (result.volume <= 0.001) {
            setFeedVideoMuted(true);
          } else if (prev !== null && result.volume > prev + 0.001) {
            setFeedVideoMuted(false);
          }
        });
      } catch {
        // فشل تسجيل المستمع — الميزة صامتة، السماعة شغالة
        volumeSubscription = null;
      }
    })
    .catch(() => {
      // مفيش موديول ناتيف/فشل قراءة — الميزة صامتة، السماعة شغالة
    });
}

function stopVolumeButtonListener() {
  volumeListenerGeneration += 1;
  try {
    volumeSubscription?.remove();
  } catch {
    // إزالة فاشلة ما تقفلش التطبيق
  }
  volumeSubscription = null;
  lastKnownVolume = null;
}

/** فعّل مزامنة أزرار الصوت طول ما enabled (فيديو تغذية شغال فعلًا) */
export function useFeedVolumeButtons(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    volumeButtonUsers += 1;
    if (volumeButtonUsers === 1) startVolumeButtonListener();
    return () => {
      volumeButtonUsers = Math.max(0, volumeButtonUsers - 1);
      if (volumeButtonUsers === 0) stopVolumeButtonListener();
    };
  }, [enabled]);
}

export function useFeedVideoMuted(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      muteListeners.add(onChange);
      return () => {
        muteListeners.delete(onChange);
      };
    },
    () => sessionMuted,
    () => true,
  );
}

// ——— تحكيم الفيديو النشط ———
// كل ReelVideo بيبلّغ نسبة ظهوره (٠..١) دوريًا، والنشط هو
// الأعلى نسبة بشرط ≥٠٫٥. ثبات (hysteresis): النشط الحالي يفضل
// مكانه لو لسه ≥٠٫٥ وقريب من الأعلى (فرق ≤٠٫١٥) عشان التشغيل
// ما يتنططش بين فيديوهين باينين بالنص أثناء التمرير البطيء.
const visibility = new Map<string, number>();
let activeVideoId: string | null = null;
const activeListeners = new Set<() => void>();

function recomputeActive() {
  let bestId: string | null = null;
  let best = 0;
  visibility.forEach((fraction, id) => {
    if (fraction > best) {
      best = fraction;
      bestId = id;
    }
  });
  let next: string | null = best >= 0.5 ? bestId : null;
  if (
    next !== activeVideoId &&
    activeVideoId !== null &&
    (visibility.get(activeVideoId) ?? 0) >= 0.5 &&
    best - (visibility.get(activeVideoId) ?? 0) <= 0.15
  ) {
    next = activeVideoId;
  }
  if (next === activeVideoId) return;
  activeVideoId = next;
  activeListeners.forEach((fn) => fn());
}

export function reportFeedVideoVisibility(id: string, fraction: number) {
  const prev = visibility.get(id);
  if (prev !== undefined && Math.abs(prev - fraction) < 0.02) return;
  visibility.set(id, fraction);
  recomputeActive();
}

export function unregisterFeedVideo(id: string) {
  if (!visibility.delete(id)) return;
  recomputeActive();
}

export function useIsActiveFeedVideo(id: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      activeListeners.add(onChange);
      return () => {
        activeListeners.delete(onChange);
      };
    },
    () => activeVideoId === id,
    () => false,
  );
}

// ——— موضع التشغيل المحفوظ ———
// المشغل النشط واحد بس: غير النشط مصدره null فمفككه محرر
// وصورته الثابتة (poster) هي اللي باينة. عشان الرجوع للفيديو
// (تمرير راجع/تبويب/خلفية) يكمل من مكانه بدل ما يبدأ من الصفر،
// آخر موضع بيتحفظ بالرابط لحد سقف صغير للجلسة.
const savedPositions = new Map<string, number>();
const MAX_SAVED_POSITIONS = 60;

export function saveFeedVideoPosition(url: string, sec: number) {
  if (!url || !Number.isFinite(sec) || sec < 0) return;
  savedPositions.delete(url);
  savedPositions.set(url, sec);
  while (savedPositions.size > MAX_SAVED_POSITIONS) {
    const oldest = savedPositions.keys().next().value;
    if (oldest === undefined) break;
    savedPositions.delete(oldest);
  }
}

export function getFeedVideoPosition(url: string): number {
  return savedPositions.get(url) ?? 0;
}
