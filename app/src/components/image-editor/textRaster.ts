import { ARABIC_FORMS, TEXT_GLYPHS } from './textGlyphs';
import type { TextOverlay } from './types';

/**
 * Bakes text overlays into exported pixels. Preview uses the platform text
 * engine (correct Arabic shaping); export re-shapes Arabic into presentation
 * forms and rasterises bundled glyph outlines, so the saved photo carries
 * the text itself — no native module, no server.
 */

export interface RasterImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const GLYPH_UNITS = 500; // glyph coordinates are stored at 500 units/em

type Rgba = [number, number, number, number];

function parseColor(color: string): Rgba {
  const hex = /^#([0-9a-fA-F]{6})$/.exec(color.trim());
  if (hex) {
    const value = parseInt(hex[1], 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 1];
  }
  const rgba =
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(
      color.trim(),
    );
  if (rgba) {
    return [
      Number(rgba[1]),
      Number(rgba[2]),
      Number(rgba[3]),
      rgba[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgba[4]))),
    ];
  }
  return [255, 255, 255, 1];
}

interface Point {
  x: number;
  y: number;
}

/** Fill polygons (even-odd, so glyph counters stay hollow) with 2x2 AA. */
function fillPolygons(
  image: RasterImage,
  polygons: Point[][],
  color: Rgba,
): void {
  const [red, green, blue, alpha] = color;
  if (alpha <= 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const polygon of polygons) {
    for (const point of polygon) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  if (!Number.isFinite(minX)) return;
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(image.width - 1, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(image.height - 1, Math.ceil(maxY));
  if (x1 < x0 || y1 < y0) return;

  const coverage = new Float32Array((x1 - x0 + 1) * (y1 - y0 + 1));
  const edges: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const polygon of polygons) {
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      if (a.y !== b.y) edges.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }

  for (let sub = 0; sub < 2; sub++) {
    for (let y = y0; y <= y1; y++) {
      const sampleY = y + 0.25 + sub * 0.5;
      const crossings: number[] = [];
      for (const edge of edges) {
        const top = Math.min(edge.y1, edge.y2);
        const bottom = Math.max(edge.y1, edge.y2);
        if (sampleY < top || sampleY >= bottom) continue;
        crossings.push(
          edge.x1 +
            ((sampleY - edge.y1) / (edge.y2 - edge.y1)) * (edge.x2 - edge.x1),
        );
      }
      if (crossings.length < 2) continue;
      crossings.sort((a, b) => a - b);
      for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
        const from = Math.max(x0, Math.ceil(crossings[pair] - 0.75));
        const to = Math.min(x1, Math.floor(crossings[pair + 1] - 0.25));
        for (let x = from; x <= to; x++) {
          // Two horizontal sub-samples per pixel.
          let hits = 0;
          if (x + 0.25 >= crossings[pair] && x + 0.25 < crossings[pair + 1]) hits++;
          if (x + 0.75 >= crossings[pair] && x + 0.75 < crossings[pair + 1]) hits++;
          coverage[(y - y0) * (x1 - x0 + 1) + (x - x0)] += hits / 4;
        }
      }
    }
  }

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const amount = Math.min(1, coverage[(y - y0) * (x1 - x0 + 1) + (x - x0)]);
      if (amount <= 0) continue;
      const blend = amount * alpha;
      const index = (y * image.width + x) * 4;
      image.data[index] = red * blend + image.data[index] * (1 - blend);
      image.data[index + 1] = green * blend + image.data[index + 1] * (1 - blend);
      image.data[index + 2] = blue * blend + image.data[index + 2] * (1 - blend);
      image.data[index + 3] = 255;
    }
  }
}

function glyphPolygons(codePoint: number): Point[][] {
  const glyph = TEXT_GLYPHS[String(codePoint)];
  if (!glyph || !glyph[1]) return [];
  const polygons: Point[][] = [];
  let current: Point[] = [];
  for (const command of glyph[1].split(' ')) {
    if (command[0] === 'R') {
      const [ref, dx, dy] = command.slice(1).split(',').map(Number);
      for (const polygon of glyphPolygons(ref)) {
        polygons.push(
          polygon.map((point) => ({
            x: point.x + dx / GLYPH_UNITS,
            y: point.y - dy / GLYPH_UNITS,
          })),
        );
      }
      continue;
    }
    if (command === 'Z') {
      if (current.length > 2) polygons.push(current);
      current = [];
      continue;
    }
    const [x, y] = command.slice(1).split(',').map(Number);
    if (command[0] === 'M') {
      if (current.length > 2) polygons.push(current);
      current = [{ x: x / GLYPH_UNITS, y: -y / GLYPH_UNITS }];
    } else {
      current.push({ x: x / GLYPH_UNITS, y: -y / GLYPH_UNITS });
    }
  }
  if (current.length > 2) polygons.push(current);
  return polygons;
}

function glyphAdvance(codePoint: number): number {
  const glyph = TEXT_GLYPHS[String(codePoint)];
  return glyph ? glyph[0] / GLYPH_UNITS : 0.5;
}

// --- Arabic shaping -------------------------------------------------------

const isMark = (cp: number) =>
  (cp >= 0x64b && cp <= 0x65f) || cp === 0x670 || (cp >= 0x6d6 && cp <= 0x6ed);
const isArabicLetter = (cp: number) =>
  (cp >= 0x621 && cp <= 0x64a) ||
  (cp >= 0x66e && cp <= 0x6d3) ||
  cp === 0x640;

function joiningClass(cp: number): 'dual' | 'right' | 'none' {
  if (cp === 0x640) return 'dual'; // tatweel
  const forms = ARABIC_FORMS[String(cp)];
  if (!forms) return 'none';
  if (forms.initial && forms.medial) return 'dual';
  if (forms.final) return 'right';
  return 'none';
}

const LAM_ALEF: Record<number, [number, number]> = {
  // alef variant -> [isolated ligature, final ligature]
  0x622: [0xfef5, 0xfef6],
  0x623: [0xfef7, 0xfef8],
  0x625: [0xfef9, 0xfefa],
  0x627: [0xfefb, 0xfefc],
};

/** Shape one Arabic run (logical order) into visual-order code points. */
function shapeArabicRun(chars: number[]): number[] {
  const shaped: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i];
    if (isMark(cp) || cp === 0x200d) {
      if (cp !== 0x200d) shaped.push(cp);
      continue;
    }
    // Neighbours, skipping transparent marks; ZWNJ breaks joining.
    let prev = -1;
    for (let j = i - 1; j >= 0; j--) {
      if (isMark(chars[j])) continue;
      prev = chars[j];
      break;
    }
    let next = -1;
    for (let j = i + 1; j < chars.length; j++) {
      if (isMark(chars[j])) continue;
      next = chars[j];
      break;
    }
    const joinsPrev =
      prev !== -1 &&
      prev !== 0x200c &&
      (joiningClass(prev) === 'dual' || prev === 0x200d) &&
      joiningClass(cp) !== 'none';
    const joinsNext =
      next !== -1 &&
      next !== 0x200c &&
      joiningClass(cp) === 'dual' &&
      joiningClass(next) !== 'none';

    // Lam-alef ligature: ل followed directly by an alef variant.
    if (cp === 0x644 && next !== -1 && LAM_ALEF[next]) {
      const between = chars.slice(i + 1, chars.indexOf(next, i + 1));
      if (between.every(isMark)) {
        shaped.push(LAM_ALEF[next][joinsPrev ? 1 : 0]);
        // Keep any marks between lam and alef, then skip the alef.
        for (const mark of between) shaped.push(mark);
        i = chars.indexOf(next, i + 1);
        continue;
      }
    }

    const forms = ARABIC_FORMS[String(cp)];
    if (!forms) {
      shaped.push(cp);
      continue;
    }
    const form =
      joinsPrev && joinsNext
        ? 'medial'
        : joinsPrev
          ? 'final'
          : joinsNext
            ? 'initial'
            : 'isolated';
    shaped.push(forms[form] ?? forms.isolated ?? cp);
  }
  return shaped.reverse();
}

/** Visual-order code points for one line, Arabic runs shaped. */
function shapeLine(line: string): number[] {
  const chars = Array.from(line).map((char) => char.codePointAt(0) ?? 0x3f);
  const firstStrong = chars.find(
    (cp) => isArabicLetter(cp) || (cp >= 0x41 && cp <= 0x24f),
  );
  const rtl = firstStrong !== undefined && isArabicLetter(firstStrong);

  // Split into Arabic / non-Arabic segments (spaces stay with what follows
  // in RTL so word gaps land on the correct side).
  const segments: { arabic: boolean; chars: number[] }[] = [];
  for (const cp of chars) {
    const arabic = isArabicLetter(cp) || isMark(cp) || cp === 0x200c || cp === 0x200d;
    const last = segments[segments.length - 1];
    if (last && last.arabic === arabic) last.chars.push(cp);
    else segments.push({ arabic, chars: [cp] });
  }
  const ordered = rtl ? [...segments].reverse() : segments;
  const visual: number[] = [];
  for (const segment of ordered) {
    if (segment.arabic) visual.push(...shapeArabicRun(segment.chars));
    else visual.push(...segment.chars);
  }
  return visual;
}

// --- Overlay drawing ------------------------------------------------------

function roundedRectPolygon(
  width: number,
  height: number,
  radius: number,
): Point[] {
  const points: Point[] = [];
  const corners: [number, number, number][] = [
    [width / 2 - radius, -height / 2 + radius, -90],
    [width / 2 - radius, height / 2 - radius, 0],
    [-width / 2 + radius, height / 2 - radius, 90],
    [-width / 2 + radius, -height / 2 + radius, 180],
  ];
  for (const [cx, cy, start] of corners) {
    for (let step = 0; step <= 6; step++) {
      const angle = ((start + step * 15) * Math.PI) / 180;
      points.push({
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      });
    }
  }
  return points;
}

export function drawTextOverlays(image: RasterImage, texts: TextOverlay[]): void {
  for (const overlay of texts) {
    const text = overlay.text.trim();
    if (!text) continue;
    const centreX = overlay.x * image.width;
    const centreY = overlay.y * image.height;
    const boxWidth = Math.max(1, overlay.widthRatio * image.width);
    const boxHeight = Math.max(1, overlay.heightRatio * image.height);
    const angle = (overlay.rotation * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const transform = (point: Point): Point => {
      const x = point.x * overlay.scale;
      const y = point.y * overlay.scale;
      return {
        x: centreX + x * cos - y * sin,
        y: centreY + x * sin + y * cos,
      };
    };

    if (overlay.backgroundColor) {
      const radius = Math.min(boxHeight / 2, boxWidth / 2, 18 * (image.width / 400));
      fillPolygons(
        image,
        [roundedRectPolygon(boxWidth, boxHeight, radius).map(transform)],
        parseColor(overlay.backgroundColor),
      );
    }

    const lines = text.split('\n').map(shapeLine);
    const fontSize = Math.max(4, overlay.fontSizeRatio * image.width);
    const naturalWidths = lines.map((line) =>
      line.reduce((sum, cp) => sum + glyphAdvance(cp), 0),
    );
    const maxNatural = Math.max(0.001, ...naturalWidths);
    // Fit the baked run to the measured preview box (minus padding) so the
    // export lands exactly where the user placed it.
    const paddingX = fontSize * 0.45;
    const fitX = Math.max(
      0.55,
      Math.min(1.5, (boxWidth - paddingX * 2) / (maxNatural * fontSize)),
    );
    const lineHeight = boxHeight / Math.max(1, lines.length);

    lines.forEach((line, lineIndex) => {
      const lineWidth = naturalWidths[lineIndex] * fontSize * fitX;
      let cursor = -lineWidth / 2;
      const baseline =
        -boxHeight / 2 + lineHeight * (lineIndex + 0.5) + fontSize * 0.36;
      for (const cp of line) {
        const advance = glyphAdvance(cp) * fontSize * fitX;
        if (cp !== 0x20) {
          const polygons = glyphPolygons(cp).map((polygon) =>
            polygon.map((point) =>
              transform({
                x: cursor + point.x * fontSize * fitX,
                y: baseline + point.y * fontSize,
              }),
            ),
          );
          if (polygons.length) {
            fillPolygons(image, polygons, parseColor(overlay.color));
          }
        }
        cursor += advance;
      }
    });
  }
}
