import { useSyncExternalStore } from 'react';

/**
 * تحرير مفكك الترميز العتادي قبل تجهيز فيديو للنشر.
 *
 * المشكلة (مثبتة من error_logs 2026-12-16): فيديو HEVC من إنستجرام
 * كان بيقع في Media3 Transformer بـ
 * ERROR_CODE_DECODER_INIT_FAILED / NO_MEMORY، لأن معاينات الفيديو
 * (صفحة الاختيار + صفحة القص مركّبين مع بعض، وفقاعة الشات، وريلز
 * التغذية ورا الشاشات) ماسكة مفككات HEVC العتادية، فالمحرك مش
 * لاقي مفكك جديد يفتحه. الإيقاف المؤقت (pause) ما بيحررش المفكك —
 * تحريره بيحصل لما مصدر المشغل يبقى null وتتفك الـ VideoView.
 *
 * processVideo بيمسك التحرير ده طول التجهيز (عدّاد، فتجهيزين في
 * نفس الوقت ما يرجّعوش المعاينات بدري)، وكل مشغل معاينة/تغذية
 * بيبدّل مصدره لـ null وبيعرض صورة ثابتة أو أسود لحد ما التجهيز
 * يخلص، وبعدين بيرجع يشتغل زي ما كان.
 */
let holdCount = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** امسك تحرير المعاينات — كل hold لازم يقابله release. */
export function holdVideoPreviews(): void {
  holdCount += 1;
  if (holdCount === 1) notify();
}

/** سيب التحرير — المعاينات بترجع بس لما آخر تجهيز يخلص. */
export function releaseVideoPreviews(): void {
  holdCount = Math.max(0, holdCount - 1);
  if (holdCount === 0) notify();
}

export function videoPreviewsHeld(): boolean {
  return holdCount > 0;
}

/** حالة التحرير الحالية لأي مشغل معاينة/تغذية. */
export function useVideoPreviewsHeld(): boolean {
  return useSyncExternalStore(subscribe, videoPreviewsHeld, videoPreviewsHeld);
}
