import { useWindowDimensions } from 'react-native';

/**
 * One responsive system for every Android size/density/font scale.
 * Layout decisions come from the live window (rotation, split-screen,
 * foldables, tablets), never from one phone's dimensions.
 */
export function useResponsiveLayout() {
  const { width, height, fontScale, scale } = useWindowDimensions();
  const compact = width < 360;
  const large = width >= 600;
  const landscape = width > height;
  const short = height < 640;
  const gutter = compact ? 12 : large ? 24 : 16;
  const contentWidth = Math.min(width, large ? 680 : width);
  return {
    width,
    height,
    fontScale,
    scale,
    compact,
    large,
    landscape,
    short,
    gutter,
    contentWidth,
    /** Cap only fixed chrome; body text keeps the user's font scale. */
    chromeFontScale: Math.min(Math.max(fontScale, 0.85), 1.3),
    tabBarHeight: Math.round(56 * Math.min(Math.max(fontScale, 1), 1.25)),
    mediaWidth: Math.max(160, Math.min(260, width * 0.68)),
  };
}

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
