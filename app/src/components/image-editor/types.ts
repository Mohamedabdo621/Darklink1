export interface ImageEditorSource {
  uri: string;
  width: number;
  height: number;
}

export type EditedImage = ImageEditorSource;

export type CropRatioId = 'free' | '1:1' | '4:5' | '9:16';
export type EditorToolGroup = 'crop' | 'adjust' | 'filters' | 'draw' | 'text';

export interface TextOverlay {
  id: string;
  text: string;
  /** Centre, normalised to the crop frame: 0..1 */
  x: number;
  y: number;
  /** Extra pinch scale applied on top of fontSizeRatio. */
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** Font size as a fraction of crop-frame width. */
  fontSizeRatio: number;
  color: string;
  /** CSS colour (hex or rgba) or null for no background pill. */
  backgroundColor: string | null;
  /** Measured preview size: width / frame width, height / frame height. */
  widthRatio: number;
  heightRatio: number;
}

export interface DrawingPoint {
  /** Normalised to the crop frame: 0..1 */
  x: number;
  y: number;
}

export interface DrawingStroke {
  color: string;
  /** Stroke width as a fraction of crop-frame width. */
  widthRatio: number;
  points: DrawingPoint[];
}
export type Rotation = 0 | 90 | 180 | 270;

export interface ImageAdjustments {
  /** -100..100 */
  brightness: number;
  /** -100..100 */
  contrast: number;
  /** -100..100 */
  saturation: number;
  /** -100 (cool) .. 100 (warm) */
  warmth: number;
  /** 0..100 — lifted, faded blacks */
  fade: number;
  /** 0..100 — darkened edges */
  vignette: number;
}

export interface ImageEditorState {
  ratio: CropRatioId;
  rotation: Rotation;
  /** Extra zoom above the cover fit: 1..4 */
  scale: number;
  /** Pan in preview points, relative to the crop frame centre. */
  offsetX: number;
  offsetY: number;
  adjustments: ImageAdjustments;
  filterId: string;
  /** Selected filter strength: 0..100 */
  filterIntensity: number;
  strokes: DrawingStroke[];
  texts: TextOverlay[];
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  fade: 0,
  vignette: 0,
};

export function createEditorState(ratio: CropRatioId): ImageEditorState {
  return {
    ratio,
    rotation: 0,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    filterId: 'original',
    filterIntensity: 100,
    strokes: [],
    texts: [],
  };
}
