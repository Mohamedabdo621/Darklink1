import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { readLocalFileBytes } from '../../lib/media/localFile';
import {
  applyAdjustmentsToPngAsync,
  hasAdjustments,
} from './colorPipeline';
import { cropGeometry, cropRect, type Size } from './cropMath';
import type { EditedImage, ImageEditorSource, ImageEditorState } from './types';

const MAX_EXPORT_SIDE = 2048;
const MAX_ADJUSTED_SIDE = 1200;

async function writePngBytes(bytes: Uint8Array): Promise<string> {
  if (Platform.OS === 'web') {
    return URL.createObjectURL(
      new Blob([bytes as unknown as BlobPart], { type: 'image/png' }),
    );
  }
  const file = new File(
    Paths.cache,
    `darklink-image-editor-${Date.now()}-${Math.round(Math.random() * 1e9)}.png`,
  );
  const writer = file.writableStream().getWriter();
  await writer.write(bytes);
  await writer.close();
  return file.uri;
}

/**
 * One export path for posts and stories:
 * rotate → crop the exact preview rectangle → optional baked colour
 * adjustments → JPEG. The original file is never modified.
 */
export async function exportEditedImage(
  source: ImageEditorSource,
  state: ImageEditorState,
  stage: Size,
): Promise<EditedImage> {
  const geometry = cropGeometry(source, state.rotation, state.ratio, stage, state.scale);
  const rect = cropRect(geometry, state.scale, state.offsetX, state.offsetY);

  let context = ImageManipulator.manipulate(source.uri);
  if (state.rotation !== 0) context = context.rotate(state.rotation);
  context = context.crop(rect);

  const texts = state.texts ?? [];
  const adjusted =
    hasAdjustments(state.adjustments) ||
    state.strokes.length > 0 ||
    texts.some((item) => item.text.trim().length > 0);
  const maxSide = adjusted ? MAX_ADJUSTED_SIDE : MAX_EXPORT_SIDE;
  const longest = Math.max(rect.width, rect.height);
  if (longest > maxSide) {
    const scale = maxSide / longest;
    context = context.resize({
      width: Math.max(1, Math.round(rect.width * scale)),
      height: Math.max(1, Math.round(rect.height * scale)),
    });
  }

  const rendered = await context.renderAsync();
  if (!adjusted) {
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.94 });
    if (!saved.uri) throw new Error('Image export failed');
    return { uri: saved.uri, width: saved.width, height: saved.height };
  }

  const png = await rendered.saveAsync({ format: SaveFormat.PNG, compress: 1 });
  if (!png.uri) throw new Error('Image export failed');
  const adjustedPng = await applyAdjustmentsToPngAsync(
    await readLocalFileBytes(png.uri),
    state.adjustments,
    state.strokes,
    texts,
  );
  const adjustedUri = await writePngBytes(adjustedPng);
  const jpeg = await ImageManipulator.manipulate(adjustedUri)
    .renderAsync()
    .then((image) => image.saveAsync({ format: SaveFormat.JPEG, compress: 0.94 }));
  if (!jpeg.uri) throw new Error('Image export failed');
  return { uri: jpeg.uri, width: jpeg.width, height: jpeg.height };
}
