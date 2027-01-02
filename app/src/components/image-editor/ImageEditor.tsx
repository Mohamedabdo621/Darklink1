import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../contexts/ThemeContext';
import { fonts, radius, spacing, type ThemeColors } from '../../theme';
import { adjustmentFilterStyle } from './colorPipeline';
import { cropGeometry, type Size } from './cropMath';
import { exportEditedImage } from './exportImage';
import { FILTER_PRESETS, scaleAdjustments } from './presets';
import {
  createEditorState,
  type CropRatioId,
  type DrawingStroke,
  type EditedImage,
  type EditorToolGroup,
  type ImageAdjustments,
  type ImageEditorSource,
  type ImageEditorState,
  type Rotation,
  type TextOverlay,
} from './types';

interface ImageEditorProps {
  sources: ImageEditorSource[];
  defaultRatio?: CropRatioId;
  /** Reopen a single photo with its previous crop/filter choices. */
  initialState?: ImageEditorState;
  onCancel: () => void;
  onConfirm: (images: EditedImage[], states: ImageEditorState[]) => void;
}

const RATIOS: { id: CropRatioId; labelAr: string; labelEn: string }[] = [
  { id: 'free', labelAr: 'حر', labelEn: 'Free' },
  { id: '1:1', labelAr: '1:1', labelEn: '1:1' },
  { id: '4:5', labelAr: '4:5', labelEn: '4:5' },
  { id: '9:16', labelAr: '9:16', labelEn: '9:16' },
];

const TOOL_GROUPS: {
  id: EditorToolGroup;
  icon: keyof typeof Ionicons.glyphMap;
  labelAr: string;
  labelEn: string;
}[] = [
  { id: 'crop', icon: 'crop-outline', labelAr: 'قص', labelEn: 'Crop' },
  { id: 'adjust', icon: 'options-outline', labelAr: 'تعديل', labelEn: 'Adjust' },
  { id: 'filters', icon: 'color-filter-outline', labelAr: 'فلاتر', labelEn: 'Filters' },
  { id: 'draw', icon: 'brush-outline', labelAr: 'رسم', labelEn: 'Draw' },
  { id: 'text', icon: 'text-outline', labelAr: 'نص', labelEn: 'Text' },
];

const PEN_COLORS = [
  '#ffffff',
  '#111111',
  '#7c3aed',
  '#ec4899',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#38bdf8',
];
const PEN_WIDTHS = [3, 6, 12, 20];
const TEXT_BACKGROUNDS: (string | null)[] = [
  null,
  'rgba(0,0,0,0.55)',
  'rgba(255,255,255,0.88)',
  'rgba(124,58,237,0.88)',
  'rgba(236,72,153,0.88)',
];

function AdjustmentSlider({
  label,
  value,
  colors,
  onChange,
  min = -100,
  max = 100,
}: {
  label: string;
  value: number;
  colors: ThemeColors;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  const [width, setWidth] = useState(1);
  const setFromX = useCallback(
    (x: number) => {
      const ratio = Math.max(0, Math.min(1, x / Math.max(1, width)));
      onChange(Math.round(min + ratio * (max - min)));
    },
    [max, min, onChange, width],
  );
  const gesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Pan()
          .onBegin((event) => runOnJS(setFromX)(event.x))
          .onUpdate((event) => runOnJS(setFromX)(event.x)),
        Gesture.Tap().onEnd((event) => runOnJS(setFromX)(event.x)),
      ),
    [setFromX],
  );
  const position = ((value - min) / (max - min)) * 100;

  return (
    <View style={sliderStyles.row}>
      <Text style={[sliderStyles.label, { color: colors.text }]}>{label}</Text>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ min, max, now: value }}
          accessibilityActions={[
            { name: 'increment', label: '+10' },
            { name: 'decrement', label: '-10' },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') {
              onChange(Math.min(max, value + 10));
            } else if (event.nativeEvent.actionName === 'decrement') {
              onChange(Math.max(min, value - 10));
            }
          }}
          onLayout={(event: LayoutChangeEvent) =>
            setWidth(Math.max(1, event.nativeEvent.layout.width))
          }
          style={sliderStyles.trackWrap}>
          <View style={[sliderStyles.track, { backgroundColor: colors.surfaceLight }]} />
          {min < 0 ? (
            <View
              style={[
                sliderStyles.centre,
                { backgroundColor: colors.muted },
              ]}
            />
          ) : null}
          <View
            style={[
              sliderStyles.thumb,
              {
                backgroundColor: colors.primary,
                left: `${position}%` as `${number}%`,
              },
            ]}
          />
        </View>
      </GestureDetector>
      <Text style={[sliderStyles.value, { color: colors.muted }]}>
        {min >= 0 ? `${value}%` : value > 0 ? `+${value}` : value}
      </Text>
    </View>
  );
}

const sliderStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  label: { width: 72, fontSize: fonts.sizes.sm, fontWeight: '700' },
  trackWrap: { flex: 1, height: 44, justifyContent: 'center' },
  track: { height: 4, borderRadius: radius.full },
  centre: {
    position: 'absolute',
    left: '50%',
    width: 2,
    height: 12,
    marginLeft: -1,
    borderRadius: 1,
  },
  thumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    marginLeft: -11,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  value: { width: 38, textAlign: 'center', fontSize: fonts.sizes.sm, fontWeight: '700' },
});

function DrawingOverlay({
  strokes,
  frame,
}: {
  strokes: DrawingStroke[];
  frame: Size;
}) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {strokes.slice(0, 100).flatMap((rawStroke, strokeIndex) => {
        const stroke =
          rawStroke.points.length > 24
            ? {
                ...rawStroke,
                points: rawStroke.points.filter(
                  (_, i) =>
                    i % Math.ceil(rawStroke.points.length / 24) === 0 ||
                    i === rawStroke.points.length - 1,
                ),
              }
            : rawStroke;
        const thickness = Math.max(1, stroke.widthRatio * frame.width);
        if (stroke.points.length === 1) {
          const point = stroke.points[0];
          return [
            <View
              key={`${strokeIndex}-dot`}
              style={{
                position: 'absolute',
                left: point.x * frame.width - thickness / 2,
                top: point.y * frame.height - thickness / 2,
                width: thickness,
                height: thickness,
                borderRadius: thickness / 2,
                backgroundColor: stroke.color,
              }}
            />,
          ];
        }
        return stroke.points.slice(1).map((point, pointIndex) => {
          const previous = stroke.points[pointIndex];
          const x1 = previous.x * frame.width;
          const y1 = previous.y * frame.height;
          const x2 = point.x * frame.width;
          const y2 = point.y * frame.height;
          const length = Math.max(thickness, Math.hypot(x2 - x1, y2 - y1));
          const angle = Math.atan2(y2 - y1, x2 - x1);
          return (
            <View
              key={`${strokeIndex}-${pointIndex}`}
              style={{
                position: 'absolute',
                left: (x1 + x2) / 2 - length / 2,
                top: (y1 + y2) / 2 - thickness / 2,
                width: length,
                height: thickness,
                borderRadius: thickness / 2,
                backgroundColor: stroke.color,
                transform: [{ rotate: `${angle}rad` }],
              }}
            />
          );
        });
      })}
    </View>
  );
}

function TextOverlayView({
  overlay,
  frame,
  selected,
  editable,
  onSelect,
  onChange,
}: {
  overlay: TextOverlay;
  frame: Size;
  selected: boolean;
  editable: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<TextOverlay>) => void;
}) {
  const [size, setSize] = useState({ width: 1, height: 1 });
  const startX = useSharedValue(overlay.x);
  const startY = useSharedValue(overlay.y);
  const startScale = useSharedValue(overlay.scale);
  const startRotation = useSharedValue(overlay.rotation);

  const begin = useCallback(() => {
    startX.set(overlay.x);
    startY.set(overlay.y);
    startScale.set(overlay.scale);
    startRotation.set(overlay.rotation);
    onSelect();
  }, [onSelect, overlay, startRotation, startScale, startX, startY]);
  const move = useCallback(
    (translationX: number, translationY: number) => {
      onChange({
        x: Math.max(0, Math.min(1, startX.value + translationX / frame.width)),
        y: Math.max(0, Math.min(1, startY.value + translationY / frame.height)),
      });
    },
    [frame.height, frame.width, onChange, startX, startY],
  );
  const pinchTo = useCallback(
    (scale: number) => {
      onChange({
        scale: Math.max(0.4, Math.min(3, startScale.value * scale)),
      });
    },
    [onChange, startScale],
  );
  const rotateTo = useCallback(
    (rotation: number) => {
      const degrees = startRotation.value + (rotation * 180) / Math.PI;
      onChange({ rotation: ((degrees + 540) % 360) - 180 });
    },
    [onChange, startRotation],
  );

  const gesture = useMemo(
    () =>
      Gesture.Simultaneous(
        Gesture.Tap().onEnd(() => runOnJS(onSelect)()),
        Gesture.Pan()
          .minDistance(2)
          .onBegin(() => runOnJS(begin)())
          .onUpdate((event) =>
            runOnJS(move)(event.translationX, event.translationY),
          ),
        Gesture.Pinch()
          .onBegin(() => runOnJS(begin)())
          .onUpdate((event) => runOnJS(pinchTo)(event.scale)),
        Gesture.Rotation()
          .onBegin(() => runOnJS(begin)())
          .onUpdate((event) => runOnJS(rotateTo)(event.rotation)),
      ),
    [begin, move, onSelect, pinchTo, rotateTo],
  );

  const fontSize = Math.max(10, overlay.fontSizeRatio * frame.width);
  const arabic = /[\u0600-\u06ff]/.test(overlay.text);
  const content = (
    <View
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (Math.abs(width - size.width) > 1 || Math.abs(height - size.height) > 1) {
          setSize({ width, height });
        }
        const widthRatio = width / frame.width;
        const heightRatio = height / frame.height;
        if (
          Math.abs(widthRatio - overlay.widthRatio) > 0.004 ||
          Math.abs(heightRatio - overlay.heightRatio) > 0.004
        ) {
          onChange({ widthRatio, heightRatio });
        }
      }}
      style={{
        position: 'absolute',
        left: overlay.x * frame.width - size.width / 2,
        top: overlay.y * frame.height - size.height / 2,
        paddingHorizontal: fontSize * 0.45,
        paddingVertical: fontSize * 0.18,
        borderRadius: 16,
        backgroundColor: overlay.backgroundColor ?? 'transparent',
        borderWidth: selected && editable ? 1.5 : 0,
        borderStyle: 'dashed',
        borderColor: '#ffffff',
        transform: [
          { scale: overlay.scale },
          { rotate: `${overlay.rotation}deg` },
        ],
      }}>
      <Text
        style={{
          color: overlay.color,
          fontSize,
          lineHeight: fontSize * 1.3,
          fontWeight: '800',
          textAlign: 'center',
          writingDirection: arabic ? 'rtl' : 'ltr',
        }}>
        {overlay.text}
      </Text>
    </View>
  );

  if (!editable) return <View pointerEvents="none">{content}</View>;
  return <GestureDetector gesture={gesture}>{content}</GestureDetector>;
}

function VignetteOverlay({ strength }: { strength: number }) {
  if (strength <= 0) return null;
  const alpha = Math.min(0.42, (strength / 100) * 0.42);
  const edge = `rgba(0,0,0,${alpha})`;
  return (
    <>
      <LinearGradient
        pointerEvents="none"
        colors={[edge, 'transparent', edge]}
        locations={[0, 0.5, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        pointerEvents="none"
        colors={[edge, 'transparent', edge]}
        locations={[0, 0.5, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </>
  );
}

/**
 * Grouped image editor used before a post or story is created.
 * Tools stay in three related groups — crop, adjust, filters — and nothing
 * reaches the composer until the user confirms each image.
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
  const ar = i18n.language?.startsWith('ar');
  const label = useCallback(
    (arText: string, enText: string) => (ar ? arText : enText),
    [ar],
  );

  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<EditedImage[]>([]);
  const [resultStates, setResultStates] = useState<ImageEditorState[]>([]);
  const [tool, setTool] = useState<EditorToolGroup>('crop');
  const [state, setState] = useState<ImageEditorState>(() =>
    initialState
      ? {
          ...initialState,
          adjustments: { ...initialState.adjustments },
          strokes: initialState.strokes.map((stroke) => ({
            ...stroke,
            points: [...stroke.points],
          })),
          texts: (initialState.texts ?? []).map((item) => ({ ...item })),
        }
      : createEditorState(defaultRatio),
  );
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [penColor, setPenColor] = useState(PEN_COLORS[2]);
  const [penWidth, setPenWidth] = useState(PEN_WIDTHS[1]);
  const [stage, setStage] = useState<Size>({
    width: Math.max(1, window.width - spacing.lg * 2),
    height: Math.max(240, window.height * 0.46),
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const busyRef = useRef(false);

  const scale = useSharedValue(initialState?.scale ?? 1);
  const offsetX = useSharedValue(initialState?.offsetX ?? 0);
  const offsetY = useSharedValue(initialState?.offsetY ?? 0);
  const savedScale = useSharedValue(initialState?.scale ?? 1);
  const savedOffsetX = useSharedValue(initialState?.offsetX ?? 0);
  const savedOffsetY = useSharedValue(initialState?.offsetY ?? 0);

  const resetTransform = () => {
    scale.set(1);
    offsetX.set(0);
    offsetY.set(0);
    savedScale.set(1);
    savedOffsetX.set(0);
    savedOffsetY.set(0);
  };

  const source = sources[index];
  const previewStage = useMemo<Size>(
    () => ({
      width: stage.width,
      // Leave room for the hint/error line under the crop frame.
      height: Math.max(180, stage.height - 52),
    }),
    [stage],
  );
  const geometry = useMemo(
    () =>
      source
        ? cropGeometry(source, state.rotation, state.ratio, previewStage, 1)
        : null,
    [previewStage, source, state.ratio, state.rotation],
  );

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      scale.value = Math.max(1, Math.min(4, savedScale.value * event.scale));
      if (geometry) {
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
      }
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      savedOffsetX.value = offsetX.value;
      savedOffsetY.value = offsetY.value;
    });

  const pan = Gesture.Pan()
    .maxPointers(1)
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

  const imageGesture = Gesture.Simultaneous(pinch, pan);

  const drawingPoint = useCallback(
    (x: number, y: number) => {
      if (!geometry) return null;
      return {
        x: Math.max(0, Math.min(1, x / geometry.frame.width)),
        y: Math.max(0, Math.min(1, y / geometry.frame.height)),
      };
    },
    [geometry],
  );
  const beginStroke = (x: number, y: number) => {
    const point = drawingPoint(x, y);
    if (!point || !geometry) return;
    const stroke: DrawingStroke = {
      color: penColor,
      widthRatio: penWidth / geometry.frame.width,
      points: [point],
    };
    setState((current) => {
      const totalPoints = current.strokes.reduce(
        (sum, item) => sum + item.points.length,
        0,
      );
      if (current.strokes.length >= 100 || totalPoints >= 1500) {
        return current;
      }
      return { ...current, strokes: [...current.strokes, stroke] };
    });
  };
  const extendStroke = (x: number, y: number) => {
    const point = drawingPoint(x, y);
    if (!point) return;
    setState((current) => {
      const lastStroke = current.strokes[current.strokes.length - 1];
      if (!lastStroke) return current;
      const lastPoint = lastStroke.points[lastStroke.points.length - 1];
      if (lastStroke.points.length >= 400) return current;
      if (Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y) < 0.006) {
        return current;
      }
      return {
        ...current,
        strokes: [
          ...current.strokes.slice(0, -1),
          { ...lastStroke, points: [...lastStroke.points, point] },
        ],
      };
    });
  };
  const drawGesture = Gesture.Pan()
    .maxPointers(1)
    .minDistance(0)
    .onBegin((event) => runOnJS(beginStroke)(event.x, event.y))
    .onUpdate((event) => runOnJS(extendStroke)(event.x, event.y));

  const imageAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: offsetX.value },
      { translateY: offsetY.value },
      { scale: scale.value },
      { rotate: `${state.rotation}deg` },
    ],
  }));

  if (!source || !geometry) return null;

  const sideways = state.rotation === 90 || state.rotation === 270;
  const innerWidth = sideways ? geometry.display.height : geometry.display.width;
  const innerHeight = sideways ? geometry.display.width : geometry.display.height;
  const filterStyle = adjustmentFilterStyle(state.adjustments);

  const chooseRatio = (ratio: CropRatioId) => {
    setState((current) => ({ ...current, ratio }));
    resetTransform();
  };

  const rotate = () => {
    setState((current) => ({
      ...current,
      rotation: ((current.rotation + 90) % 360) as Rotation,
    }));
    resetTransform();
  };

  const resetAll = () => {
    setSelectedTextId(null);
    setState(createEditorState(defaultRatio));
    resetTransform();
  };

  const setAdjustment = (key: keyof ImageAdjustments, value: number) => {
    setState((current) => ({
      ...current,
      filterId: 'custom',
      filterIntensity: 100,
      adjustments: { ...current.adjustments, [key]: value },
    }));
  };

  const selectFilter = (presetId: string) => {
    const preset = FILTER_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setState((current) => ({
      ...current,
      filterId: preset.id,
      filterIntensity: 100,
      adjustments: { ...preset.adjustments },
    }));
  };

  const setFilterIntensity = (intensity: number) => {
    const preset = FILTER_PRESETS.find((item) => item.id === state.filterId);
    if (!preset || preset.id === 'original') return;
    setState((current) => ({
      ...current,
      filterIntensity: intensity,
      adjustments: scaleAdjustments(preset.adjustments, intensity),
    }));
  };

  const selectedText =
    state.texts.find((item) => item.id === selectedTextId) ?? null;

  const updateText = (id: string, patch: Partial<TextOverlay>) => {
    setState((current) => ({
      ...current,
      texts: current.texts.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  };

  const addText = () => {
    const overlay: TextOverlay = {
      id: `text-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      text: label('اكتب هنا', 'Write here'),
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      fontSizeRatio: 0.08,
      color: '#ffffff',
      backgroundColor: 'rgba(0,0,0,0.55)',
      widthRatio: 0.4,
      heightRatio: 0.12,
    };
    setState((current) => ({ ...current, texts: [...current.texts, overlay] }));
    setSelectedTextId(overlay.id);
  };

  const deleteSelectedText = () => {
    if (!selectedTextId) return;
    setState((current) => ({
      ...current,
      texts: current.texts.filter((item) => item.id !== selectedTextId),
    }));
    setSelectedTextId(null);
  };

  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const finalState: ImageEditorState = {
        ...state,
        adjustments: { ...state.adjustments },
        strokes: state.strokes.map((stroke) => ({
          ...stroke,
          points: [...stroke.points],
        })),
        texts: state.texts
          .filter((item) => item.text.trim().length > 0)
          .map((item) => ({ ...item })),
        scale: scale.value,
        offsetX: offsetX.value,
        offsetY: offsetY.value,
      };
      const edited = await exportEditedImage(source, finalState, previewStage);
      const nextResults = [...results, edited];
      const nextStates = [...resultStates, finalState];
      if (index + 1 < sources.length) {
        setResults(nextResults);
        setResultStates(nextStates);
        setIndex(index + 1);
        setTool('crop');
        setSelectedTextId(null);
        setState(createEditorState(defaultRatio));
        resetTransform();
      } else {
        onConfirm(nextResults, nextStates);
      }
    } catch {
      setFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!busy) onCancel();
      }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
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
            <Ionicons name="close" size={24} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.titleWrap}>
            <Text style={styles.title}>{label('تعديل الصورة', 'Edit photo')}</Text>
            {sources.length > 1 ? (
              <Text style={styles.count}>
                {index + 1}/{sources.length}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity
            style={[styles.confirmButton, busy && styles.disabled]}
            onPress={() => void confirm()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={
              index + 1 < sources.length
                ? label('التالي', 'Next')
                : label('تم', 'Done')
            }>
            {busy ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <>
                <Ionicons name="checkmark" size={19} color={colors.onPrimary} />
                <Text style={styles.confirmText}>
                  {index + 1 < sources.length
                    ? label('التالي', 'Next')
                    : label('تم', 'Done')}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        <View
          style={styles.stage}
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            if (
              Math.abs(width - stage.width) > 1 ||
              Math.abs(height - stage.height) > 1
            ) {
              setStage({ width: Math.max(1, width), height: Math.max(1, height) });
            }
          }}>
          <View
            style={{
              width: geometry.frame.width,
              height: geometry.frame.height,
              overflow: 'hidden',
            }}>
          <GestureDetector
            gesture={
              tool === 'draw'
                ? drawGesture
                : tool === 'text'
                  ? Gesture.Tap().onEnd(() => runOnJS(setSelectedTextId)(null))
                  : imageGesture
            }>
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
                    filter: filterStyle,
                  },
                  imageAnimatedStyle,
                ]}
              />
              <VignetteOverlay strength={state.adjustments.vignette} />
              <DrawingOverlay
                strokes={state.strokes}
                frame={geometry.frame}
              />
              <View pointerEvents="none" style={styles.grid}>
                <View style={[styles.gridLineV, { left: '33.333%' }]} />
                <View style={[styles.gridLineV, { left: '66.666%' }]} />
                <View style={[styles.gridLineH, { top: '33.333%' }]} />
                <View style={[styles.gridLineH, { top: '66.666%' }]} />
              </View>
            </View>
          </GestureDetector>
          {state.texts.map((overlay) => (
            <TextOverlayView
              key={overlay.id}
              overlay={overlay}
              frame={geometry.frame}
              selected={overlay.id === selectedTextId}
              editable={tool === 'text'}
              onSelect={() => setSelectedTextId(overlay.id)}
              onChange={(patch) => updateText(overlay.id, patch)}
            />
          ))}
          </View>
          <Text style={styles.hint}>
            {tool === 'text'
              ? label(
                  'اسحب النص أو كبّره ودوّره بإصبعين',
                  'Drag the text, or pinch to scale and rotate',
                )
              : tool === 'draw'
                ? label('ارسم أو اكتب بإصبعك في أي مكان', 'Draw or write anywhere with your finger')
              : label(
                  'حرّك الصورة أو كبّرها بإصبعين',
                  'Drag the photo or pinch to zoom',
                )}
          </Text>
          {failed ? (
            <Text style={styles.error}>
              {label(
                'ما قدرناش نجهز الصورة، جرّب تاني',
                'Could not prepare this photo — try again',
              )}
            </Text>
          ) : null}
        </View>

        <View style={styles.panel}>
          {tool === 'crop' ? (
            <View style={styles.toolPanel}>
              <View style={styles.chipRow}>
                {RATIOS.map((ratio) => {
                  const selected = state.ratio === ratio.id;
                  return (
                    <TouchableOpacity
                      key={ratio.id}
                      style={[styles.chip, selected && styles.chipOn]}
                      onPress={() => chooseRatio(ratio.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}>
                      <Text style={[styles.chipText, selected && styles.chipTextOn]}>
                        {label(ratio.labelAr, ratio.labelEn)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.actionButton}
                  onPress={rotate}
                  accessibilityRole="button"
                  accessibilityLabel={label('تدوير', 'Rotate')}>
                  <Ionicons name="refresh-outline" size={21} color={colors.primaryBright} />
                  <Text style={styles.actionText}>{label('تدوير', 'Rotate')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionButton}
                  onPress={resetAll}
                  accessibilityRole="button"
                  accessibilityLabel={label('إعادة تعيين', 'Reset')}>
                  <Ionicons name="reload-outline" size={21} color={colors.primaryBright} />
                  <Text style={styles.actionText}>{label('إعادة تعيين', 'Reset')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {tool === 'adjust' ? (
            <View style={styles.toolPanel}>
              <AdjustmentSlider
                label={label('السطوع', 'Brightness')}
                value={state.adjustments.brightness}
                colors={colors}
                onChange={(value) => setAdjustment('brightness', value)}
              />
              <AdjustmentSlider
                label={label('التباين', 'Contrast')}
                value={state.adjustments.contrast}
                colors={colors}
                onChange={(value) => setAdjustment('contrast', value)}
              />
              <AdjustmentSlider
                label={label('تشبع الألوان', 'Saturation')}
                value={state.adjustments.saturation}
                colors={colors}
                onChange={(value) => setAdjustment('saturation', value)}
              />
            </View>
          ) : null}

          {tool === 'filters' ? (
            <View style={styles.filterPanel}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}>
                {FILTER_PRESETS.map((preset) => {
                  const selected = state.filterId === preset.id;
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      style={styles.filterItem}
                      onPress={() => selectFilter(preset.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}>
                      <View
                        style={[
                          styles.filterThumbWrap,
                          selected && styles.filterThumbOn,
                        ]}>
                        <Image
                          source={{ uri: source.uri }}
                          resizeMode="cover"
                          style={[
                            styles.filterThumb,
                            { filter: adjustmentFilterStyle(preset.adjustments) },
                          ]}
                        />
                        <VignetteOverlay strength={preset.adjustments.vignette} />
                      </View>
                      <Text
                        style={[
                          styles.filterLabel,
                          selected && styles.filterLabelOn,
                        ]}>
                        {label(preset.labelAr, preset.labelEn)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
              {state.filterId !== 'original' && state.filterId !== 'custom' ? (
                <AdjustmentSlider
                  label={label('الشدة', 'Intensity')}
                  value={state.filterIntensity}
                  min={0}
                  max={100}
                  colors={colors}
                  onChange={setFilterIntensity}
                />
              ) : (
                <View style={styles.intensityPlaceholder} />
              )}
            </View>
          ) : null}

          {tool === 'draw' ? (
            <View style={styles.toolPanel}>
              <View style={styles.penColorRow}>
                {PEN_COLORS.map((color) => {
                  const selected = penColor === color;
                  return (
                    <TouchableOpacity
                      key={color}
                      style={[
                        styles.penColor,
                        { backgroundColor: color },
                        selected && styles.penColorOn,
                      ]}
                      onPress={() => setPenColor(color)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={label('لون القلم', 'Pen colour')}
                    />
                  );
                })}
              </View>
              <View style={styles.penWidthRow}>
                {PEN_WIDTHS.map((width) => {
                  const selected = penWidth === width;
                  return (
                    <TouchableOpacity
                      key={width}
                      style={[styles.penWidthButton, selected && styles.chipOn]}
                      onPress={() => setPenWidth(width)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={label('سمك القلم', 'Pen thickness')}>
                      <View
                        style={[
                          styles.penWidthLine,
                          {
                            height: width,
                            borderRadius: width / 2,
                            backgroundColor: selected ? colors.onPrimary : colors.text,
                          },
                        ]}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[
                    styles.actionButton,
                    state.strokes.length === 0 && styles.disabled,
                  ]}
                  disabled={state.strokes.length === 0}
                  onPress={() =>
                    setState((current) => ({
                      ...current,
                      strokes: current.strokes.slice(0, -1),
                    }))
                  }
                  accessibilityRole="button"
                  accessibilityLabel={label('تراجع', 'Undo')}>
                  <Ionicons name="arrow-undo-outline" size={21} color={colors.primaryBright} />
                  <Text style={styles.actionText}>{label('تراجع', 'Undo')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.actionButton,
                    state.strokes.length === 0 && styles.disabled,
                  ]}
                  disabled={state.strokes.length === 0}
                  onPress={() =>
                    setState((current) => ({ ...current, strokes: [] }))
                  }
                  accessibilityRole="button"
                  accessibilityLabel={label('مسح الرسم', 'Clear drawing')}>
                  <Ionicons name="trash-outline" size={21} color={colors.danger} />
                  <Text style={[styles.actionText, { color: colors.danger }]}>
                    {label('مسح', 'Clear')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {tool === 'text' ? (
            <View style={styles.textPanel}>
              <View style={styles.textInputRow}>
                <TextInput
                  value={selectedText?.text ?? ''}
                  onChangeText={(value) => {
                    if (selectedText) updateText(selectedText.id, { text: value });
                  }}
                  editable={!!selectedText}
                  multiline
                  maxLength={120}
                  placeholder={label('اكتب النص هنا', 'Type your text')}
                  placeholderTextColor={colors.muted}
                  accessibilityLabel={label('نص على الصورة', 'Text on photo')}
                  style={[
                    styles.textInput,
                    {
                      color: colors.text,
                      backgroundColor: colors.surface,
                      textAlign: ar ? 'right' : 'left',
                      writingDirection: ar ? 'rtl' : 'ltr',
                    },
                  ]}
                />
                <TouchableOpacity
                  style={styles.addTextButton}
                  onPress={addText}
                  accessibilityRole="button"
                  accessibilityLabel={label('إضافة نص', 'Add text')}>
                  <Ionicons name="add" size={20} color={colors.onPrimary} />
                  <Text style={styles.confirmText}>{label('نص', 'Text')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.iconButton,
                    !selectedText && styles.disabled,
                  ]}
                  disabled={!selectedText}
                  onPress={deleteSelectedText}
                  accessibilityRole="button"
                  accessibilityLabel={label('حذف النص', 'Delete text')}>
                  <Ionicons name="trash-outline" size={21} color={colors.danger} />
                </TouchableOpacity>
              </View>

              <View style={styles.penColorRow}>
                {PEN_COLORS.map((color) => {
                  const selected = selectedText?.color === color;
                  return (
                    <TouchableOpacity
                      key={color}
                      style={[
                        styles.penColor,
                        { backgroundColor: color },
                        selected && styles.penColorOn,
                        !selectedText && styles.disabled,
                      ]}
                      disabled={!selectedText}
                      onPress={() =>
                        selectedText &&
                        updateText(selectedText.id, { color })
                      }
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={label('لون النص', 'Text colour')}
                    />
                  );
                })}
              </View>

              <View style={styles.penColorRow}>
                {TEXT_BACKGROUNDS.map((background) => {
                  const selected = selectedText?.backgroundColor === background;
                  return (
                    <TouchableOpacity
                      key={background ?? 'none'}
                      style={[
                        styles.penColor,
                        styles.textBackgroundSwatch,
                        {
                          backgroundColor: background ?? colors.surface,
                        },
                        selected && styles.penColorOn,
                        !selectedText && styles.disabled,
                      ]}
                      disabled={!selectedText}
                      onPress={() =>
                        selectedText &&
                        updateText(selectedText.id, {
                          backgroundColor: background,
                        })
                      }
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={label('خلفية النص', 'Text background')}>
                      {background === null ? (
                        <Ionicons name="ban-outline" size={19} color={colors.muted} />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
              </View>

              <AdjustmentSlider
                label={label('حجم الخط', 'Font size')}
                value={Math.round((selectedText?.fontSizeRatio ?? 0.08) * 100)}
                min={4}
                max={16}
                colors={colors}
                onChange={(value) => {
                  if (selectedText) {
                    updateText(selectedText.id, { fontSizeRatio: value / 100 });
                  }
                }}
              />
            </View>
          ) : null}

          <View style={styles.groupRow}>
            {TOOL_GROUPS.map((group) => {
              const selected = tool === group.id;
              return (
                <TouchableOpacity
                  key={group.id}
                  style={[styles.groupButton, selected && styles.groupButtonOn]}
                  onPress={() => setTool(group.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}>
                  <Ionicons
                    name={group.icon}
                    size={21}
                    color={selected ? colors.onPrimary : colors.muted}
                  />
                  <Text style={[styles.groupText, selected && styles.groupTextOn]}>
                    {label(group.labelAr, group.labelEn)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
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
      minWidth: 82,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: colors.primary,
    },
    confirmText: { color: colors.onPrimary, fontSize: fonts.sizes.sm, fontWeight: '800' },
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
    hint: { color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center' },
    error: { color: colors.danger, fontSize: fonts.sizes.sm, textAlign: 'center' },
    panel: {
      backgroundColor: colors.sheet,
      borderRadius: 24,
      padding: spacing.md,
      gap: spacing.md,
    },
    toolPanel: { minHeight: 132, justifyContent: 'center', gap: spacing.md },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm },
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
    chipText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '800' },
    chipTextOn: { color: colors.onPrimary },
    actionRow: { flexDirection: 'row', justifyContent: 'center', gap: spacing.lg },
    actionButton: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.md,
    },
    actionText: { color: colors.primaryBright, fontSize: fonts.sizes.sm, fontWeight: '800' },
    filterPanel: { minHeight: 160, justifyContent: 'center', gap: spacing.xs },
    filterRow: {
      minHeight: 104,
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.xs,
    },
    filterItem: { alignItems: 'center', gap: 6, width: 72 },
    filterThumbWrap: {
      width: 68,
      height: 76,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.surfaceLight,
    },
    filterThumb: {
      width: '100%',
      height: '100%',
      backgroundColor: colors.surfaceLight,
    },
    intensityPlaceholder: { height: 44 },
    filterThumbOn: { borderWidth: 2, borderColor: colors.primary },
    filterLabel: { color: colors.muted, fontSize: fonts.sizes.xs, fontWeight: '700' },
    filterLabelOn: { color: colors.primaryBright },
    penColorRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    penColor: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    penColorOn: { borderWidth: 3, borderColor: colors.primary },
    penWidthRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    penWidthButton: {
      width: 58,
      minHeight: 44,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
    },
    penWidthLine: { width: 32 },
    textPanel: { justifyContent: 'center', gap: spacing.sm },
    textInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    textInput: {
      flex: 1,
      minHeight: 48,
      maxHeight: 84,
      borderRadius: 16,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      fontSize: fonts.sizes.md,
      fontWeight: '700',
    },
    addTextButton: {
      minHeight: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.primary,
    },
    textBackgroundSwatch: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    groupRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingTop: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    groupButton: {
      flex: 1,
      minHeight: 50,
      borderRadius: radius.full,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 2,
      backgroundColor: colors.surface,
    },
    groupButtonOn: { backgroundColor: colors.primary },
    groupText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '800' },
    groupTextOn: { color: colors.onPrimary },
  });
