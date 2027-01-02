import { drawTextOverlays } from './textRaster';
import type { DrawingStroke, ImageAdjustments, TextOverlay } from './types';

/**
 * Colour adjustments are baked into the exported pixels, not left as a
 * preview-only style. expo-image-manipulator handles crop/rotate/resize but
 * has no colour matrix, so the editor exports a bounded PNG from it and this
 * small self-contained pipeline decodes, adjusts and re-encodes that PNG.
 * No extra dependency and no network/server work.
 */

interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59,
  67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4,
  5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10,
  11, 11, 12, 12, 13, 13,
];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

class BitReader {
  private byteIndex = 0;
  private bitBuffer = 0;
  private bitCount = 0;

  constructor(private readonly bytes: Uint8Array) {}

  read(count: number): number {
    while (this.bitCount < count) {
      if (this.byteIndex >= this.bytes.length) throw new Error('Truncated PNG data');
      this.bitBuffer |= this.bytes[this.byteIndex++] << this.bitCount;
      this.bitCount += 8;
    }
    const value = this.bitBuffer & ((1 << count) - 1);
    this.bitBuffer >>>= count;
    this.bitCount -= count;
    return value;
  }

  alignToByte(): void {
    const drop = this.bitCount % 8;
    if (drop) this.read(drop);
  }

  readAlignedByte(): number {
    this.alignToByte();
    return this.read(8);
  }
}

interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function buildHuffman(lengths: ArrayLike<number>): Huffman {
  const counts = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i++) counts[lengths[i]]++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let bits = 1; bits < 16; bits++) {
    offsets[bits] = offsets[bits - 1] + counts[bits - 1];
  }
  const symbols = new Uint16Array(lengths.length);
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const length = lengths[symbol];
    if (length) symbols[offsets[length]++] = symbol;
  }
  return { counts, symbols };
}

function decodeHuffman(reader: BitReader, huffman: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let length = 1; length < 16; length++) {
    code |= reader.read(1);
    const count = huffman.counts[length];
    if (code - first < count) return huffman.symbols[index + code - first];
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  throw new Error('Invalid PNG compression data');
}

function inflate(bytes: Uint8Array): Uint8Array {
  // zlib stream: two header bytes, DEFLATE body, Adler-32 trailer.
  if (bytes.length < 2) throw new Error('Invalid PNG compression data');
  const reader = new BitReader(bytes.subarray(2));
  const output: number[] = [];

  for (;;) {
    const finalBlock = reader.read(1) === 1;
    const blockType = reader.read(2);

    if (blockType === 0) {
      reader.alignToByte();
      const length = reader.readAlignedByte() | (reader.readAlignedByte() << 8);
      reader.readAlignedByte();
      reader.readAlignedByte();
      for (let i = 0; i < length; i++) output.push(reader.readAlignedByte());
    } else {
      let literalLengths: Uint8Array;
      let distanceLengths: Uint8Array;

      if (blockType === 1) {
        literalLengths = new Uint8Array(288);
        literalLengths.fill(8, 0, 144);
        literalLengths.fill(9, 144, 256);
        literalLengths.fill(7, 256, 280);
        literalLengths.fill(8, 280, 288);
        distanceLengths = new Uint8Array(32).fill(5);
      } else if (blockType === 2) {
        const literalCount = reader.read(5) + 257;
        const distanceCount = reader.read(5) + 1;
        const codeCount = reader.read(4) + 4;
        const codeLengths = new Uint8Array(19);
        for (let i = 0; i < codeCount; i++) {
          codeLengths[CODE_ORDER[i]] = reader.read(3);
        }
        const codeHuffman = buildHuffman(codeLengths);
        const lengths = new Uint8Array(literalCount + distanceCount);
        let index = 0;
        while (index < lengths.length) {
          const symbol = decodeHuffman(reader, codeHuffman);
          if (symbol < 16) {
            lengths[index++] = symbol;
          } else if (symbol === 16) {
            if (index === 0) throw new Error('Invalid PNG compression data');
            const previous = lengths[index - 1];
            const repeat = 3 + reader.read(2);
            for (let i = 0; i < repeat; i++) lengths[index++] = previous;
          } else if (symbol === 17) {
            index += 3 + reader.read(3);
          } else {
            index += 11 + reader.read(7);
          }
        }
        literalLengths = lengths.subarray(0, literalCount);
        distanceLengths = lengths.subarray(literalCount);
      } else {
        throw new Error('Invalid PNG compression data');
      }

      const literalHuffman = buildHuffman(literalLengths);
      const distanceHuffman = buildHuffman(distanceLengths);
      for (;;) {
        const symbol = decodeHuffman(reader, literalHuffman);
        if (symbol < 256) {
          output.push(symbol);
        } else if (symbol === 256) {
          break;
        } else {
          const lengthIndex = symbol - 257;
          if (lengthIndex >= LENGTH_BASE.length) {
            throw new Error('Invalid PNG compression data');
          }
          const length =
            LENGTH_BASE[lengthIndex] + reader.read(LENGTH_EXTRA[lengthIndex]);
          const distanceSymbol = decodeHuffman(reader, distanceHuffman);
          if (distanceSymbol >= DIST_BASE.length) {
            throw new Error('Invalid PNG compression data');
          }
          const distance =
            DIST_BASE[distanceSymbol] + reader.read(DIST_EXTRA[distanceSymbol]);
          if (distance > output.length) throw new Error('Invalid PNG compression data');
          let from = output.length - distance;
          for (let i = 0; i < length; i++) output.push(output[from++]);
        }
      }
    }

    if (finalBlock) return Uint8Array.from(output);
  }
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(bytes: Uint8Array): RgbaImage {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((value, i) => bytes[i] !== value)) {
    throw new Error('Unsupported image data');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const compressed: Uint8Array[] = [];
  let compressedLength = 0;

  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const data = bytes.subarray(dataStart, dataStart + length);
    if (type === 'IHDR') {
      width = readUint32(data, 0);
      height = readUint32(data, 4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      compressed.push(data);
      compressedLength += data.length;
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + length + 4;
  }

  if (!width || !height || interlace !== 0 || (bitDepth !== 8 && bitDepth !== 16)) {
    throw new Error('Unsupported image data');
  }
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error('Unsupported image data');

  const joined = new Uint8Array(compressedLength);
  let joinedOffset = 0;
  for (const part of compressed) {
    joined.set(part, joinedOffset);
    joinedOffset += part.length;
  }
  const raw = inflate(joined);
  const bytesPerSample = bitDepth / 8;
  const bytesPerPixel = channels * bytesPerSample;
  const rowBytes = width * bytesPerPixel;
  if (raw.length < height * (rowBytes + 1)) throw new Error('Unsupported image data');

  const rows = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const source = y * (rowBytes + 1) + 1;
    const target = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= bytesPerPixel ? rows[target + x - bytesPerPixel] : 0;
      const up = y > 0 ? rows[target - rowBytes + x] : 0;
      const upperLeft =
        y > 0 && x >= bytesPerPixel ? rows[target - rowBytes + x - bytesPerPixel] : 0;
      const predictor =
        filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth(left, up, upperLeft);
      rows[target + x] = (raw[source + x] + predictor) & 255;
    }
  }

  const sample = (pixel: number, channel: number): number => {
    const index = pixel * bytesPerPixel + channel * bytesPerSample;
    return rows[index];
  };
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const out = pixel * 4;
    if (colorType === 0) {
      const grey = sample(pixel, 0);
      data[out] = grey;
      data[out + 1] = grey;
      data[out + 2] = grey;
      data[out + 3] = 255;
    } else if (colorType === 2) {
      data[out] = sample(pixel, 0);
      data[out + 1] = sample(pixel, 1);
      data[out + 2] = sample(pixel, 2);
      data[out + 3] = 255;
    } else if (colorType === 3) {
      const index = sample(pixel, 0);
      if (!palette || index * 3 + 2 >= palette.length) throw new Error('Unsupported image data');
      data[out] = palette[index * 3];
      data[out + 1] = palette[index * 3 + 1];
      data[out + 2] = palette[index * 3 + 2];
      data[out + 3] = transparency && index < transparency.length ? transparency[index] : 255;
    } else if (colorType === 4) {
      const grey = sample(pixel, 0);
      data[out] = grey;
      data[out + 1] = grey;
      data[out + 2] = grey;
      data[out + 3] = sample(pixel, 1);
    } else {
      data[out] = sample(pixel, 0);
      data[out + 1] = sample(pixel, 1);
      data[out + 2] = sample(pixel, 2);
      data[out + 3] = sample(pixel, 3);
    }
  }
  return { width, height, data };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function encodePng(image: RgbaImage): Uint8Array {
  const rowBytes = image.width * 4;
  const raw = new Uint8Array(image.height * (rowBytes + 1));
  for (let y = 0; y < image.height; y++) {
    raw.set(
      image.data.subarray(y * rowBytes, (y + 1) * rowBytes),
      y * (rowBytes + 1) + 1,
    );
  }

  // Stored DEFLATE blocks: larger than compressed PNG, but this file is only
  // an intermediate that ImageManipulator immediately converts to JPEG.
  const blocks = Math.ceil(raw.length / 65535);
  const idat = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  idat[0] = 0x78;
  idat[1] = 0x01;
  let source = 0;
  let target = 2;
  while (source < raw.length) {
    const length = Math.min(65535, raw.length - source);
    idat[target++] = source + length >= raw.length ? 1 : 0;
    idat[target++] = length & 255;
    idat[target++] = length >> 8;
    const inverse = 0xffff ^ length;
    idat[target++] = inverse & 255;
    idat[target++] = inverse >> 8;
    idat.set(raw.subarray(source, source + length), target);
    source += length;
    target += length;
  }
  new DataView(idat.buffer).setUint32(target, adler32(raw));

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, image.width);
  ihdrView.setUint32(4, image.height);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function hasAdjustments(adjustments: ImageAdjustments): boolean {
  return (
    adjustments.brightness !== 0 ||
    adjustments.contrast !== 0 ||
    adjustments.saturation !== 0 ||
    adjustments.warmth !== 0 ||
    adjustments.fade !== 0 ||
    adjustments.vignette !== 0
  );
}

function parseHexColor(color: string): [number, number, number] {
  const match = /^#([0-9a-fA-F]{6})$/.exec(color.trim());
  if (!match) return [255, 255, 255];
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function drawStrokes(image: RgbaImage, strokes: DrawingStroke[]): void {
  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    const [red, green, blue] = parseHexColor(stroke.color);
    const radius = Math.max(0.75, (stroke.widthRatio * image.width) / 2);
    const stamp = (cx: number, cy: number) => {
      const minX = Math.max(0, Math.floor(cx - radius));
      const maxX = Math.min(image.width - 1, Math.ceil(cx + radius));
      const minY = Math.max(0, Math.floor(cy - radius));
      const maxY = Math.min(image.height - 1, Math.ceil(cy + radius));
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          if (Math.hypot(x - cx, y - cy) > radius) continue;
          const index = (y * image.width + x) * 4;
          image.data[index] = red;
          image.data[index + 1] = green;
          image.data[index + 2] = blue;
          image.data[index + 3] = 255;
        }
      }
    };

    const sampled =
      stroke.points.length > 400
        ? stroke.points.filter(
            (_, i) =>
              i % Math.ceil(stroke.points.length / 400) === 0 ||
              i === stroke.points.length - 1,
          )
        : stroke.points;
    const points = sampled.map((point) => ({
      x: Math.max(0, Math.min(1, point.x)) * (image.width - 1),
      y: Math.max(0, Math.min(1, point.y)) * (image.height - 1),
    }));
    stamp(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1];
      const to = points[i];
      const steps = Math.max(
        1,
        Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)),
      );
      for (let step = 1; step <= steps; step++) {
        stamp(
          from.x + ((to.x - from.x) * step) / steps,
          from.y + ((to.y - from.y) * step) / steps,
        );
      }
    }
  }
}

function adjustImageRows(
  image: RgbaImage,
  adjustments: ImageAdjustments,
  yStart: number,
  yEnd: number,
): void {
  const brightness = 1 + adjustments.brightness / 100;
  const contrast = 1 + adjustments.contrast / 100;
  const saturation = 1 + adjustments.saturation / 100;
  const fade = Math.max(0, Math.min(100, adjustments.fade)) / 100;
  const vignette = Math.max(0, Math.min(100, adjustments.vignette)) / 100;
  const centreX = (image.width - 1) / 2;
  const centreY = (image.height - 1) / 2;
  const maxDistance = Math.max(1, Math.hypot(centreX, centreY));

  for (let y = yStart; y < yEnd; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      let r = image.data[i] * brightness;
      let g = image.data[i + 1] * brightness;
      let b = image.data[i + 2] * brightness;

      r = (r - 128) * contrast + 128;
      g = (g - 128) * contrast + 128;
      b = (b - 128) * contrast + 128;

      const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = grey + (r - grey) * saturation;
      g = grey + (g - grey) * saturation;
      b = grey + (b - grey) * saturation;

      // Warmth: warm looks lift red and pull blue down; cool looks reverse it.
      r += adjustments.warmth * 0.35;
      g += adjustments.warmth * 0.12;
      b -= adjustments.warmth * 0.35;

      // Fade lifts blacks and softens whites instead of washing out the
      // whole image with a flat overlay.
      const fadeScale = 1 - fade * 0.18;
      const fadeLift = fade * 28;
      r = r * fadeScale + fadeLift;
      g = g * fadeScale + fadeLift;
      b = b * fadeScale + fadeLift;

      if (vignette > 0) {
        const distance = Math.hypot(x - centreX, y - centreY) / maxDistance;
        const edge = Math.max(0, Math.min(1, (distance - 0.42) / 0.58));
        const factor = 1 - vignette * 0.48 * edge * edge;
        r *= factor;
        g *= factor;
        b *= factor;
      }

      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
    }
  }
}

export function applyAdjustmentsToPng(
  pngBytes: Uint8Array,
  adjustments: ImageAdjustments,
  strokes: DrawingStroke[] = [],
  texts: TextOverlay[] = [],
): Uint8Array {
  const image = decodePng(pngBytes);
  adjustImageRows(image, adjustments, 0, image.height);
  drawStrokes(image, strokes);
  drawTextOverlays(image, texts);
  return encodePng(image);
}

/** نسخة مجزأة: معالجة الصفوف على دفعات مع تنازل لخيط الواجهة
 *  بينها، فالتصدير ما يجمّدش موبايل متوسط ثواني متواصلة. */
export async function applyAdjustmentsToPngAsync(
  pngBytes: Uint8Array,
  adjustments: ImageAdjustments,
  strokes: DrawingStroke[] = [],
  texts: TextOverlay[] = [],
): Promise<Uint8Array> {
  const image = decodePng(pngBytes);
  const yieldToUi = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));
  for (let y = 0; y < image.height; y += 48) {
    adjustImageRows(
      image,
      adjustments,
      y,
      Math.min(image.height, y + 48),
    );
    await yieldToUi();
  }
  drawStrokes(image, strokes);
  await yieldToUi();
  drawTextOverlays(image, texts);
  await yieldToUi();
  return encodePng(image);
}

export function adjustmentFilterStyle(adjustments: ImageAdjustments): string {
  const brightness = Math.max(0, 1 + adjustments.brightness / 100);
  const contrast = Math.max(0, 1 + adjustments.contrast / 100);
  const saturation = Math.max(0, 1 + adjustments.saturation / 100);
  const sepia = Math.max(0, adjustments.warmth) / 220;
  const hue = adjustments.warmth < 0 ? adjustments.warmth * 0.12 : 0;
  const fadeBrightness = 1 + adjustments.fade / 500;
  const fadeContrast = 1 - adjustments.fade / 450;
  return [
    `brightness(${brightness * fadeBrightness})`,
    `contrast(${contrast * fadeContrast})`,
    `saturate(${saturation})`,
    `sepia(${sepia})`,
    `hue-rotate(${hue}deg)`,
  ].join(' ');
}
