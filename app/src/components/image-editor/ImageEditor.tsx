import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { open } from '@codebymanan/react-native-photo-editor';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../contexts/ThemeContext';
import { fonts, radius, spacing, type ThemeColors } from '../../theme';
import type {
  CropRatioId,
  EditedImage,
  ImageEditorSource,
  ImageEditorState,
} from './types';

export interface ImageEditorProps {
  sources: ImageEditorSource[];
  defaultRatio?: CropRatioId;
  /** Reopen a single photo on its previous result (see ImageEditorState). */
  initialState?: ImageEditorState;
  onCancel: () => void;
  onConfirm: (images: EditedImage[], states: ImageEditorState[]) => void;
}

type Rotation = 0 | 90 | 180 | 270;

interface Size {
  width: number;
  height: number;
}

const RATIOS: { id: CropRatioId; labelAr: string; labelEn: string }[] = [
  { id: 'free', labelAr: 'حر', labelEn: 'Free' },
  { id: '1:1', labelAr: '1:1', labelEn: '1:1' },
  { id: '4:5', labelAr: '4:5', labelEn: '4:5' },
  { id: '9:16', labelAr: '9:16', labelEn: '9:16' },
];

const MAX_EXPORT_SIDE = 2048;
const MAX_ZOOM = 4;

/**
 * Full Arabic map for every `pe_*` string key the native editor exposes
 * (Android honours all of them; iOS honours the subset its editor allows
 * and ignores the rest). Passed only in Arabic — in English the editor's
 * built-in strings are already correct.
 */
const AR_TRANSLATIONS: Record<string, string> = {
  pe_app_name: 'محرر الصور',
  pe_label_brush: 'فرشاة',
  pe_label_shape: 'أشكال',
  pe_label_oval: 'بيضاوي',
  pe_label_rectangle: 'مستطيل',
  pe_label_line: 'خط',
  pe_label_arrow: 'سهم',
  pe_label_emoji: 'إيموجي',
  pe_label_sticker: 'ملصق',
  pe_label_eraser: 'ممحاة',
  pe_label_eraser_mode: 'وضع الممحاة',
  pe_label_text: 'نص',
  pe_label_filter: 'فلاتر',
  pe_label_adjust: 'تعديل',
  pe_label_opacity: 'الشفافية',
  pe_label_undo: 'تراجع',
  pe_label_redo: 'إعادة',
  pe_label_close: 'إغلاق',
  pe_label_done: 'تم',
  pe_label_save: 'حفظ',
  pe_label_cancel: 'إلغاء',
  pe_label_discard: 'تجاهل',
  pe_msg_save_image: 'عايز تخرج من غير ما تحفظ الصورة؟',
  pe_msg_saving: 'جارٍ الحفظ…',
  pe_msg_save_failed: 'ما قدرناش نحفظ الصورة',
  pe_msg_drag_to_remove: 'اسحب هنا للحذف',
  pe_filter_none: 'بدون',
  pe_filter_auto_fix: 'إصلاح تلقائي',
  pe_filter_brightness: 'السطوع',
  pe_filter_contrast: 'التباين',
  pe_filter_documentary: 'وثائقي',
  pe_filter_duo_tone: 'لونان',
  pe_filter_fill_light: 'إضاءة تعبئة',
  pe_filter_fish_eye: 'عين السمكة',
  pe_filter_grain: 'حبيبات',
  pe_filter_gray_scale: 'رمادي',
  pe_filter_lomish: 'لوميش',
  pe_filter_negative: 'سلبي',
  pe_filter_posterize: 'بوستر',
  pe_filter_saturate: 'تشبع الألوان',
  pe_filter_sepia: 'سيبيا',
  pe_filter_sharpen: 'حدة',
  pe_filter_temperature: 'الحرارة',
  pe_filter_tint: 'صبغة',
  pe_filter_vignette: 'تظليل الأطراف',
  pe_filter_cross_process: 'معالجة متقاطعة',
  pe_filter_black_white: 'أبيض وأسود',
  pe_filter_flip_horizontal: 'قلب أفقي',
  pe_filter_flip_vertical: 'قلب رأسي',
  pe_filter_rotate: 'تدوير',
};

function ratioValue(ratio: CropRatioId, rotated: Size): number {
  switch (ratio) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '9:16':
      return 9 / 16;
    case 'free':
    default:
      return rotated.width / Math.max(1, rotated.height);
  }
}

function rotatedSize(source: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: source.height, height: source.width }
    : { width: source.width, height: source.height };
}

/**
 * Crop export through the expo-image-manipulator builder API:
 * rotate first, then crop the exact rectangle the preview showed
 * (cover fit × user zoom, panned from the frame centre), capped at
 * MAX_EXPORT_SIDE, saved as JPEG. The original file is never modified.
 */
async function exportCrop(
  source: ImageEditorSource,
  rotation: Rotation,
  frame: Size,
  zoom: number,
  offsetX: number,
  offsetY: number,
): Promise<EditedImage> {
  const rotated = rotatedSize(source, rotation);
  const baseScale = Math.max(
    frame.width / Math.max(1, rotated.width),
    frame.height / Math.max(1, rotated.height),
  );
  const effectiveScale = baseScale * zoom;
  const width = Math.min(
    rotated.width,
    Math.max(1, Math.round(frame.width / effectiveScale)),
  );
  const height = Math.min(
    rotated.height,
    Math.max(1, Math.round(frame.height / effectiveScale)),
  );
  const centreX = rotated.width / 2 - offsetX / effectiveScale;
  const centreY = rotated.height / 2 - offsetY / effectiveScale;
  const rect = {
    originX: Math.max(
      0,
      Math.min(rotated.width - width, Math.round(centreX - width / 2)),
    ),
    originY: Math.max(
      0,
      Math.min(rotated.height - height, Math.round(centreY - height / 2)),
    ),
    width,
    height,
  };

  let context = ImageManipulator.manipulate(source.uri);
  if (rotation !== 0) context = context.rotate(rotation);
  context = context.crop(rect);

  const longest = Math.max(rect.width, rect.height);
  if (longest > MAX_EXPORT_SIDE) {
    const scale = MAX_EXPORT_SIDE / longest;
    context = context.resize({
      width: Math.max(1, Math.round(rect.width * scale)),
      height: Math.max(1, Math.round(rect.height * scale)),
    });
  }

  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.94,
  });
  if (!saved.uri) throw new Error('Image export failed');
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

function imageSize(uri: string, fallback: Size): Promise<Size> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) =>
        resolve(
          width > 0 && height > 0 ? { width, height } : fallback,
        ),
      () => resolve(fallback),
    );
  });
}

function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * DARKLINK image editor: our own calm crop step first (ratios, pan/pinch,
 * double-tap reset, rotate), then the native photo editor for filters,
 * drawing and text. Multi-source queues run strictly one photo at a time;
 * cancelling the native editor returns to the crop step, and a native
 * failure offers retry or continuing with the cropped photo as-is.
 * On web there is no native editor, so the crop result is the final image.
 */
export function ImageEditor(props: ImageEditorProps) {
  const queueKey = props.sources.map((item) => item.uri).join('|');
  return <ImageEditorInner key={queueKey} {...props} />;
}

function ImageEditorInner({
  sources,
  defaultRatio = 'free',
  initialState,
  onCancel,
  onConfirm,
}: ImageEditorProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { i18n } = useTranslation();
  const ar = !!i18n.language?.startsWith('ar');
  const label = useCallback(
    (arText: string, enText: string) => (ar ? arText : enText),
    [ar],
  );

  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<EditedImage[]>([]);
  const [resultStates, setResultStates] = useState<ImageEditorState[]>([]);
  const [ratio, setRatio] = useState<CropRatioId>(
    initialState?.ratio ?? defaultRatio,
  );
  const [rotation, setRotation] = useState<Rotation>(0);
  const [busy, setBusy] = useState(false);
  // A failed attempt keeps the cropped photo (when we got that far) so
  // "continue as-is" can accept it and "retry" can reopen the native
  // editor on it without re-cropping.
  const [failure, setFailure] = useState<{ cropped?: EditedImage } | null>(
    null,
  );
  const busyRef = useRef(false);

  const scale = useSharedValue(1);
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedOffsetX = useSharedValue(0);
  const savedOffsetY = useSharedValue(0);

  const resetTransform = () => {
    scale.value = 1;
    offsetX.value = 0;
    offsetY.value = 0;
    savedScale.value = 1;
    savedOffsetX.value = 0;
    savedOffsetY.value = 0;
  };

  // Re-editing opens on the previous result, not the original, so native
  // edits neither stack from zero nor disappear.
  const source = useMemo<ImageEditorSource | undefined>(
    () =>
      index === 0 && initialState?.resultUri && sources[0]
        ? {
            uri: initialState.resultUri,
            width: initialState.resultWidth ?? sources[0].width,
            height: initialState.resultHeight ?? sources[0].height,
          }
        : sources[index],
    [index, initialState, sources],
  );

  // Responsive crop frame: derived from the live window size and safe
  // area, leaving room for the top bar, hint and ratio panel.
  const stage: Size = {
    width: Math.max(1, Math.min(window.width - spacing.lg * 2, 680)),
    height: Math.max(
      160,
      window.height - insets.top - insets.bottom - 280,
    ),
  };

  const geometry = useMemo(() => {
    if (!source) return null;
    const rotated = rotatedSize(source, rotation);
    const value = ratioValue(ratio, rotated);
    const frameWidth = Math.min(stage.width, stage.height * value);
    const frame: Size = {
      width: Math.max(1, frameWidth),
      height: Math.max(1, frameWidth / value),
    };
    const baseScale = Math.max(
      frame.width / Math.max(1, rotated.width),
      frame.height / Math.max(1, rotated.height),
    );
    const display: Size = {
      width: rotated.width * baseScale,
      height: rotated.height * baseScale,
    };
    return { frame, display };
    // stage is rebuilt every render from window/insets; depend on its
    // primitive parts instead of the object identity.
  }, [source, rotation, ratio, stage.width, stage.height]);

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      if (!geometry) return;
      scale.value = Math.max(
        1,
        Math.min(MAX_ZOOM, savedScale.value * event.scale),
      );
      const maxX = Math.max(
        0,
        (geometry.display.width * scale.value - geometry.frame.width) / 2,
      );
      const maxY = Math.max(
        0,
        (geometry.display.height * scale.value - geometry.frame.height) / 2,
      );
      offsetX.value = Math.max(-maxX, Math.min(maxX, offsetX.value));
      offsetY.value = Math.max(-maxY, Math.min(maxY, offsetY.value));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      savedOffsetX.value = offsetX.value;
      savedOffsetY.value = offsetY.value;
    });

  const pan = Gesture.Pan()
    .maxPointers(1)
    .minDistance(4)
    .onUpdate((event) => {
      if (!geometry) return;
      const maxX = Math.max(
        0,
        (geometry.display.width * scale.value - geometry.frame.width) / 2,
      );
      const maxY = Math.max(
        0,
        (geometry.display.height * scale.value - geometry.frame.height) / 2,
      );
      offsetX.value = Math.max(
        -maxX,
        Math.min(maxX, savedOffsetX.value + event.translationX),
      );
      offsetY.value = Math.max(
        -maxY,
        Math.min(maxY, savedOffsetY.value + event.translationY),
      );
    })
    .onEnd(() => {
      savedOffsetX.value = offsetX.value;
      savedOffsetY.value = offsetY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(300)
    .onEnd(() => {
      scale.value = withTiming(1, { duration: 220 });
      offsetX.value = withTiming(0, { duration: 220 });
      offsetY.value = withTiming(0, { duration: 220 });
      savedScale.value = 1;
      savedOffsetX.value = 0;
      savedOffsetY.value = 0;
    });

  const imageGesture = Gesture.Simultaneous(pinch, pan, doubleTap);

  const imageAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: offsetX.value },
      { translateY: offsetY.value },
      { scale: scale.value },
      { rotate: `${rotation}deg` },
    ],
  }));

  if (!source || !geometry) return null;

  const sideways = rotation === 90 || rotation === 270;
  const innerWidth = sideways ? geometry.display.height : geometry.display.width;
  const innerHeight = sideways ? geometry.display.width : geometry.display.height;
  const isLast = index + 1 >= sources.length;

  const chooseRatio = (next: CropRatioId) => {
    setRatio(next);
    resetTransform();
  };

  const rotate = () => {
    setRotation((current) => ((current + 90) % 360) as Rotation);
    resetTransform();
  };

  const resetAll = () => {
    setRatio(index === 0 && initialState ? initialState.ratio : defaultRatio);
    setRotation(0);
    setFailure(null);
    resetTransform();
  };

  const finishImage = (image: EditedImage) => {
    const nextResults = [...results, image];
    const nextStates: ImageEditorState[] = [
      ...resultStates,
      {
        ratio,
        resultUri: image.uri,
        resultWidth: image.width,
        resultHeight: image.height,
      },
    ];
    if (!isLast) {
      setResults(nextResults);
      setResultStates(nextStates);
      setIndex(index + 1);
      setRatio(defaultRatio);
      setRotation(0);
      setFailure(null);
      resetTransform();
    } else {
      onConfirm(nextResults, nextStates);
    }
  };

  /**
   * One attempt for the current photo: export the crop (unless a previous
   * attempt already produced it), then hand it to the native editor.
   * Web skips the native step entirely.
   */
  const attempt = async (existingCropped?: EditedImage) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    let cropped = existingCropped;
    try {
      if (!cropped) {
        cropped = await exportCrop(
          source,
          rotation,
          geometry.frame,
          scale.value,
          offsetX.value,
          offsetY.value,
        );
      }
      if (Platform.OS === 'web') {
        finishImage(cropped);
        return;
      }
      const editedPath = await open({
        path: cropped.uri,
        language: ar ? 'ar' : 'en',
        translations: ar ? AR_TRANSLATIONS : undefined,
      });
      // The native editor resolves an absolute path without a scheme.
      const uri = /^[a-z][a-z0-9+.-]*:/i.test(editedPath)
        ? editedPath
        : `file://${editedPath}`;
      const size = await imageSize(uri, cropped);
      finishImage({ uri, width: size.width, height: size.height });
    } catch (error) {
      if (errorCode(error) === 'E_CANCELLED') {
        // Backing out of the native editor returns to the crop step —
        // not an error, and the queue does not advance.
        return;
      }
      setFailure({ cropped });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const continueAsIs = () => {
    if (busyRef.current) return;
    // Native failure: accept the cropped photo. Crop failure: accept the
    // working photo untouched rather than losing it.
    finishImage(failure?.cropped ?? source);
  };

  const confirmLabel =
    Platform.OS === 'web'
      ? isLast
        ? label('تم', 'Done')
        : label('التالي', 'Next')
      : label('تعديل', 'Edit');

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!busy) onCancel();
      }}>
      <View
        style={[
          styles.root,
          {
            paddingTop: insets.top + spacing.sm,
            paddingBottom: insets.bottom + spacing.md,
          },
        ]}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={onCancel}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={label('إلغاء', 'Cancel')}>
            <Ionicons name="close-outline" size={24} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.titleWrap}>
            <Text style={styles.title}>{label('قص الصورة', 'Crop photo')}</Text>
            {sources.length > 1 ? (
              <Text style={styles.count}>
                {index + 1}/{sources.length}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity
            style={[styles.confirmButton, busy && styles.disabled]}
            onPress={() => void attempt()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={confirmLabel}>
            {busy ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <>
                <Ionicons
                  name={
                    Platform.OS === 'web'
                      ? 'checkmark-outline'
                      : 'color-wand-outline'
                  }
                  size={19}
                  color={colors.onPrimary}
                />
                <Text style={styles.confirmText}>{confirmLabel}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.stage}>
          <GestureDetector gesture={imageGesture}>
            <View
              style={[
                styles.cropFrame,
                { width: geometry.frame.width, height: geometry.frame.height },
              ]}>
              <Animated.Image
                source={{ uri: source.uri }}
                resizeMode="cover"
                style={[
                  styles.image,
                  {
                    width: innerWidth,
                    height: innerHeight,
                    left: (geometry.frame.width - innerWidth) / 2,
                    top: (geometry.frame.height - innerHeight) / 2,
                  },
                  imageAnimatedStyle,
                ]}
              />
              <View pointerEvents="none" style={styles.grid}>
                <View style={[styles.gridLineV, { left: '33.333%' }]} />
                <View style={[styles.gridLineV, { left: '66.666%' }]} />
                <View style={[styles.gridLineH, { top: '33.333%' }]} />
                <View style={[styles.gridLineH, { top: '66.666%' }]} />
              </View>
            </View>
          </GestureDetector>
          <Text style={styles.hint}>
            {label(
              'حرّك الصورة أو كبّرها بإصبعين، واضغط مرتين للإعادة',
              'Drag the photo or pinch to zoom — double-tap to reset',
            )}
          </Text>
          {failure ? (
            <View style={styles.errorBox}>
              <Text style={styles.error}>
                {label(
                  'ما قدرناش نكمل تعديل الصورة',
                  'Could not finish editing this photo',
                )}
              </Text>
              <View style={styles.errorActions}>
                <TouchableOpacity
                  style={[styles.retryButton, busy && styles.disabled]}
                  onPress={() => void attempt(failure.cropped)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={label('حاول تاني', 'Retry')}>
                  <Ionicons
                    name="refresh-outline"
                    size={18}
                    color={colors.onPrimary}
                  />
                  <Text style={styles.confirmText}>
                    {label('حاول تاني', 'Retry')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.continueButton, busy && styles.disabled]}
                  onPress={continueAsIs}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={label('كمّل زي ما هي', 'Continue as-is')}>
                  <Text style={styles.continueText}>
                    {label('كمّل زي ما هي', 'Continue as-is')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.panel}>
          <View style={styles.chipRow}>
            {RATIOS.map((item) => {
              const selected = ratio === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.chip, selected && styles.chipOn]}
                  onPress={() => chooseRatio(item.id)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}>
                  <Text style={[styles.chipText, selected && styles.chipTextOn]}>
                    {label(item.labelAr, item.labelEn)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.actionButton}
              onPress={rotate}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={label('تدوير', 'Rotate')}>
              <Ionicons name="refresh-outline" size={21} color={colors.text} />
              <Text style={styles.actionText}>{label('تدوير', 'Rotate')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.actionButton}
              onPress={resetAll}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={label('إعادة تعيين', 'Reset')}>
              <Ionicons name="reload-outline" size={21} color={colors.text} />
              <Text style={styles.actionText}>
                {label('إعادة تعيين', 'Reset')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      backgroundColor: colors.bg,
      paddingHorizontal: spacing.lg,
    },
    topBar: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
    },
    iconButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
    },
    titleWrap: { flex: 1, alignItems: 'center', gap: 2 },
    title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: '800' },
    count: { color: colors.muted, fontSize: fonts.sizes.xs, fontWeight: '700' },
    confirmButton: {
      minWidth: 72,
      flexShrink: 1,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: colors.primary,
    },
    confirmText: {
      color: colors.onPrimary,
      fontSize: fonts.sizes.sm,
      fontWeight: '800',
    },
    disabled: { opacity: 0.55 },
    stage: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      paddingVertical: spacing.md,
    },
    cropFrame: {
      overflow: 'hidden',
      backgroundColor: '#000000',
      borderWidth: 1,
      borderColor: colors.surfaceLight,
    },
    image: { position: 'absolute' },
    grid: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    gridLineV: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(255,255,255,0.45)',
    },
    gridLineH: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(255,255,255,0.45)',
    },
    hint: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
    },
    errorBox: {
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
    },
    error: {
      color: colors.danger,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
    },
    errorActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    retryButton: {
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: colors.primary,
    },
    continueButton: {
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
    },
    continueText: {
      color: colors.text,
      fontSize: fonts.sizes.sm,
      fontWeight: '800',
    },
    panel: {
      backgroundColor: colors.sheet,
      borderRadius: 24,
      padding: spacing.md,
      gap: spacing.md,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    chip: {
      minWidth: 64,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
    },
    chipOn: { backgroundColor: colors.primary },
    chipText: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: '800',
    },
    chipTextOn: { color: colors.onPrimary },
    actionRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing.lg,
    },
    actionButton: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.md,
    },
    actionText: {
      color: colors.text,
      fontSize: fonts.sizes.sm,
      fontWeight: '800',
    },
  });
