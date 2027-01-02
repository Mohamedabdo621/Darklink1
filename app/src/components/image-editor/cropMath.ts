import type { CropRatioId, ImageEditorSource, Rotation } from './types';

export interface Size {
  width: number;
  height: number;
}

export interface CropGeometry {
  frame: Size;
  rotatedImage: Size;
  /** Preview points per source pixel at scale = 1 (cover fit). */
  baseScale: number;
  display: Size;
  maxOffsetX: number;
  maxOffsetY: number;
}

export function rotatedSize(source: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: source.height, height: source.width }
    : { width: source.width, height: source.height };
}

export function ratioValue(ratio: CropRatioId, rotatedImage: Size): number {
  switch (ratio) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '9:16':
      return 9 / 16;
    case 'free':
    default:
      return rotatedImage.width / Math.max(1, rotatedImage.height);
  }
}

/** Largest crop frame that fits the stage while keeping the chosen ratio. */
export function cropFrameSize(
  stage: Size,
  ratio: CropRatioId,
  rotatedImage: Size,
): Size {
  const value = ratioValue(ratio, rotatedImage);
  const width = Math.min(stage.width, stage.height * value);
  return {
    width: Math.max(1, width),
    height: Math.max(1, width / value),
  };
}

export function cropGeometry(
  source: ImageEditorSource,
  rotation: Rotation,
  ratio: CropRatioId,
  stage: Size,
  scale: number,
): CropGeometry {
  const rotatedImage = rotatedSize(source, rotation);
  const frame = cropFrameSize(stage, ratio, rotatedImage);
  const baseScale = Math.max(
    frame.width / Math.max(1, rotatedImage.width),
    frame.height / Math.max(1, rotatedImage.height),
  );
  const display = {
    width: rotatedImage.width * baseScale * scale,
    height: rotatedImage.height * baseScale * scale,
  };
  return {
    frame,
    rotatedImage,
    baseScale,
    display,
    maxOffsetX: Math.max(0, (display.width - frame.width) / 2),
    maxOffsetY: Math.max(0, (display.height - frame.height) / 2),
  };
}

export function clampOffset(
  geometry: CropGeometry,
  offsetX: number,
  offsetY: number,
): { offsetX: number; offsetY: number } {
  return {
    offsetX: Math.max(-geometry.maxOffsetX, Math.min(geometry.maxOffsetX, offsetX)),
    offsetY: Math.max(-geometry.maxOffsetY, Math.min(geometry.maxOffsetY, offsetY)),
  };
}

/**
 * Crop rectangle in rotated-image pixels. This is the exact inverse of the
 * preview transform: cover fit × user zoom, then pan from the frame centre.
 */
export function cropRect(
  geometry: CropGeometry,
  scale: number,
  offsetX: number,
  offsetY: number,
): { originX: number; originY: number; width: number; height: number } {
  const effectiveScale = geometry.baseScale * scale;
  const width = Math.min(
    geometry.rotatedImage.width,
    Math.max(1, Math.round(geometry.frame.width / effectiveScale)),
  );
  const height = Math.min(
    geometry.rotatedImage.height,
    Math.max(1, Math.round(geometry.frame.height / effectiveScale)),
  );
  const centreX = geometry.rotatedImage.width / 2 - offsetX / effectiveScale;
  const centreY = geometry.rotatedImage.height / 2 - offsetY / effectiveScale;
  return {
    originX: Math.max(
      0,
      Math.min(geometry.rotatedImage.width - width, Math.round(centreX - width / 2)),
    ),
    originY: Math.max(
      0,
      Math.min(geometry.rotatedImage.height - height, Math.round(centreY - height / 2)),
    ),
    width,
    height,
  };
}
