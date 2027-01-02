import { DEFAULT_ADJUSTMENTS, type ImageAdjustments } from './types';

export interface FilterPreset {
  id: string;
  labelAr: string;
  labelEn: string;
  adjustments: ImageAdjustments;
}

function preset(
  id: string,
  labelAr: string,
  labelEn: string,
  adjustments: Partial<ImageAdjustments>,
): FilterPreset {
  return {
    id,
    labelAr,
    labelEn,
    adjustments: { ...DEFAULT_ADJUSTMENTS, ...adjustments },
  };
}

export const FILTER_PRESETS: FilterPreset[] = [
  preset('original', 'الأصلية', 'Original', {}),
  // Popular Instagram-style looks, recreated with DARKLINK's own colour
  // pipeline (brightness / contrast / saturation / warmth / fade / vignette).
  preset('clarendon', 'كلارندون', 'Clarendon', {
    brightness: 8,
    contrast: 22,
    saturation: 24,
    warmth: -10,
    vignette: 24,
  }),
  preset('gingham', 'جينجهام', 'Gingham', {
    brightness: 10,
    contrast: -14,
    saturation: -24,
    warmth: 18,
    fade: 34,
  }),
  preset('juno', 'جونو', 'Juno', {
    brightness: 6,
    contrast: 18,
    saturation: 30,
    warmth: 24,
    vignette: 12,
  }),
  preset('lark', 'لارك', 'Lark', {
    brightness: 14,
    contrast: -6,
    saturation: -16,
    warmth: -14,
    fade: 12,
  }),
  preset('valencia', 'فالنسيا', 'Valencia', {
    brightness: 8,
    contrast: -8,
    saturation: 4,
    warmth: 30,
    fade: 26,
    vignette: 10,
  }),
  preset('vivid', 'حيوية', 'Vivid', {
    brightness: 4,
    contrast: 14,
    saturation: 28,
  }),
  preset('soft', 'هادية', 'Soft', {
    brightness: 8,
    contrast: -10,
    saturation: -12,
    fade: 10,
  }),
  preset('bright', 'مضيئة', 'Bright', {
    brightness: 16,
    contrast: -4,
    saturation: 8,
  }),
  preset('deep', 'عميقة', 'Deep', {
    brightness: -8,
    contrast: 22,
    saturation: 12,
    vignette: 18,
  }),
  preset('mono', 'أبيض وأسود', 'Mono', {
    brightness: 2,
    contrast: 12,
    saturation: -100,
  }),
];

export function scaleAdjustments(
  adjustments: ImageAdjustments,
  intensity: number,
): ImageAdjustments {
  const ratio = Math.max(0, Math.min(100, intensity)) / 100;
  return {
    brightness: Math.round(adjustments.brightness * ratio),
    contrast: Math.round(adjustments.contrast * ratio),
    saturation: Math.round(adjustments.saturation * ratio),
    warmth: Math.round(adjustments.warmth * ratio),
    fade: Math.round(adjustments.fade * ratio),
    vignette: Math.round(adjustments.vignette * ratio),
  };
}
