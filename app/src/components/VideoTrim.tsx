import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from 'expo-router';
import { setAudioModeAsync } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { spacing } from '../theme';
import { isAppRTL } from '../lib/direction';
import { formatClock, recordLastVideoError } from '../lib/videoProcess';
import { useVideoPreviewsHeld } from '../lib/videoPreviewHold';

/**
 * معاينة فيديو بصوت مكررة — في المعرض فوق أثناء الاختيار (الصوت
 * بيطلع وهو شغال زي ما Alex طلب)، وفي القص داخل النافذة. زر سماعة
 * للكتم، والدوس على المعاينة يوقف/يشغّل، وبتقف لما الشاشة تخرج
 * من التركيز (مثلاً «التالي» لصفحة القص) عشان صوتين ما يشتغلوش.
 */
export function PreviewVideo({
  uri,
  start = 0,
  end,
  style,
  posterUri,
}: {
  uri: string;
  start?: number;
  end?: number;
  style: StyleProp<ViewStyle>;
  /** صورة ثابتة بتظهر أثناء تحرير المفكك لتجهيز فيديو للنشر */
  posterUri?: string | null;
}) {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [focused, setFocused] = useState(true);
  // خطأ المشغل (كودك مش مدعوم/ملف تالف) حالة باينة + حاول تاني
  // بدل أسود صامت — والمصدر بيتفصل فالمفكك يتحرر لحد المحاولة
  const [failed, setFailed] = useState(false);
  // أثناء تجهيز فيديو للنشر المصدر بيبقى null فالمفكك العتادي
  // بيتحرر لمحرك القص/الضغط (وإلا NO_MEMORY مع HEVC)، وبيتعرض
  // poster ثابت بدل المعاينة لحد ما التجهيز يخلص
  const held = useVideoPreviewsHeld();
  const player = useVideoPlayer(held || failed ? null : uri, (p) => {
    p.loop = true;
    p.muted = false;
    p.volume = 1;
    if (!held) p.play();
  });
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  // اختيار فيديو جديد من المعرض يشغّله من الأول بصوته
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlaying(true);
    setFailed(false);
  }, [uri]);
  useEventListener(player, 'statusChange', ({ status, error }) => {
    if (status === 'error') {
      setFailed((prev) => {
        if (!prev) {
          recordLastVideoError(
            new Error(`preview_playback_error: ${error?.message ?? 'unknown_player_error'}`),
            'playback',
          );
        }
        return true;
      });
    }
  });
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.muted = muted;
      if (held || failed) {
        player.pause();
      } else if (playing && focused) {
        if (!muted) {
          // الصوت يطلع حتى لو مفتاح الصامت شغال (iOS)
          setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
        }
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // المشغل اتفك — تجاهل
    }
  }, [player, muted, playing, focused, held, failed]);
  useEffect(() => {
    if (held) return;
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.currentTime = start;
    } catch {
      // المشغل لسه بيجهز — حدث الوقت هيظبطه
    }
  }, [player, start, uri, held]);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (end !== undefined && currentTime >= end) {
      try {
        // eslint-disable-next-line react-hooks/immutability
      player.currentTime = start;
      } catch {
        // تجاهل — اللوب الطبيعي هيكمل
      }
    }
  });
  return (
    <View style={[style, { backgroundColor: '#000' }]}>
      {held || failed ? (
        // المفكك محرر لمحرك التجهيز/بعد خطأ — صورة ثابتة بدل الـ VideoView
        posterUri ? (
          <Image
            source={{ uri: posterUri }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
        ) : null
      ) : (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          nativeControls={false}
        />
      )}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => setPlaying((v) => !v)}
        accessibilityLabel={playing ? (ar ? 'إيقاف' : 'Pause') : ar ? 'تشغيل' : 'Play'}
      />
      {failed && !held ? (
        <View style={previewStyles.errorOverlay}>
          <Ionicons name="videocam-off-outline" size={28} color="#ffffff" />
          <Text style={previewStyles.errorText}>
            {ar ? 'المعاينة مش بتشتغل دلوقتي' : "Preview can't play right now"}
          </Text>
          <TouchableOpacity
            style={previewStyles.retryBtn}
            hitSlop={8}
            onPress={() => setFailed(false)}
            accessibilityLabel={ar ? 'حاول تاني' : 'Retry'}>
            <Ionicons name="refresh" size={16} color="#ffffff" />
            <Text style={previewStyles.retryText}>{ar ? 'حاول تاني' : 'Retry'}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {!playing && !failed ? (
        <View style={previewStyles.playBadge} pointerEvents="none">
          <Ionicons name="play" size={26} color="#ffffff" />
        </View>
      ) : null}
      <TouchableOpacity
        style={previewStyles.soundBtn}
        hitSlop={8}
        onPress={() => setMuted((v) => !v)}
        accessibilityLabel={muted ? (ar ? 'تشغيل الصوت' : 'Unmute') : ar ? 'كتم الصوت' : 'Mute'}
        accessibilityState={{ selected: muted }}>
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={19} color="#ffffff" />
      </TouchableOpacity>
    </View>
  );
}

const previewStyles = StyleSheet.create({
  soundBtn: {
    position: 'absolute',
    top: 10,
    start: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 24,
  },
  errorText: { color: '#ffffff', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minHeight: 40,
  },
  retryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  playBadge: {
    position: 'absolute',
    top: '50%',
    start: '50%',
    width: 56,
    height: 56,
    marginTop: -28,
    marginStart: -28,
    borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});


/**
 * شريط القص: نافذة اختيار واضحة بإطار بنفسجي ومقبضان رفيعان (16)
 * على حافتيها من بره — المنطقة بره النافذة مظللة. في العربي البداية
 * من اليمين زي النموذج المعتمد.
 */
export function TrimBar({
  duration,
  range,
  thumbs,
  onChange,
}: {
  duration: number;
  range: { start: number; end: number };
  thumbs: string[];
  onChange: (r: { start: number; end: number }) => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeTrimStyles(colors), [colors]);
  const [barW, setBarW] = useState(0);
  const rangeRef = useRef(range);
  // eslint-disable-next-line react-hooks/refs
  rangeRef.current = range;
  const rtl = isAppRTL();
  const secPerPx = barW > 0 && duration > 0 ? duration / barW : 0;
  const xFor = (sec: number) => (duration > 0 ? (sec / duration) * barW : 0);
  // مواضع فيزيائية: في RTL البداية يمين
  const startX = rtl ? barW - xFor(range.start) : xFor(range.start);
  const endX = rtl ? barW - xFor(range.end) : xFor(range.end);
  const winLeft = Math.min(startX, endX);
  const winWidth = Math.abs(endX - startX);

  const makePan = (which: 'start' | 'end' | 'window') =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        (makePan as unknown as { from: { start: number; end: number } }).from = {
          ...rangeRef.current,
        };
      },
      onPanResponderMove: (_e, g) => {
        const from = (makePan as unknown as { from: { start: number; end: number } }).from;
        const dSec = (rtl ? -g.dx : g.dx) * secPerPx;
        if (which === 'start') onChange({ start: from.start + dSec, end: from.end });
        else if (which === 'end') onChange({ start: from.start, end: from.end + dSec });
        else onChange({ start: from.start + dSec, end: from.end + dSec });
      },
    });
  /* eslint-disable react-hooks/refs */
  const startPan = useMemo(() => makePan('start'), [barW, duration, rtl]); // eslint-disable-line react-hooks/exhaustive-deps
  const endPan = useMemo(() => makePan('end'), [barW, duration, rtl]); // eslint-disable-line react-hooks/exhaustive-deps
  const winPan = useMemo(() => makePan('window'), [barW, duration, rtl]); // eslint-disable-line react-hooks/exhaustive-deps
  /* eslint-enable react-hooks/refs */

  return (
    <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.md }}>
      <View style={styles.trimMeta}>
        <Text style={styles.trimDur}>
          {t('reels.duration')} {formatClock(range.end - range.start)}
        </Text>
        <Text style={styles.trimRange}>
          {formatClock(range.start)} – {formatClock(range.end)}
        </Text>
      </View>
      <View
        style={styles.trimBar}
        onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
        <View style={styles.filmstrip}>
          {thumbs.length
            ? thumbs.map((uri, i) =>
                uri ? (
                  <Image key={i} source={{ uri }} style={styles.filmCell} resizeMode="cover" />
                ) : (
                  <View key={i} style={[styles.filmCell, { backgroundColor: colors.surfaceLight }]} />
                ),
              )
            : Array.from({ length: 10 }, (_, i) => (
                <View key={i} style={[styles.filmCell, { backgroundColor: colors.surfaceLight }]} />
              ))}
        </View>
        {/* تظليل بره النافذة */}
        <View style={[styles.trimShade, { left: 0, width: winLeft }]} pointerEvents="none" />
        <View
          style={[styles.trimShade, { left: winLeft + winWidth, right: 0 }]}
          pointerEvents="none"
        />
        {/* النافذة */}
        <View
          {...winPan.panHandlers}
          style={[styles.trimWindow, { left: winLeft, width: winWidth }]}
        />
        {/* مقبضان رفيعان بره الحافتين */}
        <View
          {...startPan.panHandlers}
          style={[
            styles.trimHandle,
            rtl
              ? { left: startX, borderTopRightRadius: 8, borderBottomRightRadius: 8 }
              : { left: startX - 16, borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
          ]}>
          <View style={styles.trimGrip} />
        </View>
        <View
          {...endPan.panHandlers}
          style={[
            styles.trimHandle,
            rtl
              ? { left: endX - 16, borderTopLeftRadius: 8, borderBottomLeftRadius: 8 }
              : { left: endX, borderTopRightRadius: 8, borderBottomRightRadius: 8 },
          ]}>
          <View style={styles.trimGrip} />
        </View>
      </View>
    </View>
  );
}


const makeTrimStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    trimMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.sm,
    },
    trimDur: {
      color: colors.white,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 5,
      fontWeight: '700',
      overflow: 'hidden',
    },
    trimRange: { color: colors.muted, fontWeight: '600' },
    trimBar: { height: 56, marginHorizontal: 16 },
    filmstrip: { flexDirection: 'row', height: 56, borderRadius: 8, overflow: 'hidden' },
    filmCell: { flex: 1, height: 56 },
    trimShade: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.62)',
    },
    trimWindow: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      borderTopWidth: 3,
      borderBottomWidth: 3,
      borderColor: colors.accent,
    },
    trimHandle: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: 16,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    trimGrip: { width: 3, height: 22, borderRadius: 2, backgroundColor: colors.white },
  });
