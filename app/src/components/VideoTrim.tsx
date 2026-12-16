import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { spacing } from '../theme';
import { isAppRTL } from '../lib/direction';
import { formatClock } from '../lib/videoProcess';

/** معاينة فيديو صامتة مكررة — في المعرض فوق، وفي القص داخل النافذة. */
export function PreviewVideo({
  uri,
  start = 0,
  end,
  style,
}: {
  uri: string;
  start?: number;
  end?: number;
  style: StyleProp<ViewStyle>;
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.currentTime = start;
      player.play();
    } catch {
      // المشغل لسه بيجهز — حدث الوقت هيظبطه
    }
  }, [player, start, uri]);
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
  return <VideoView player={player} style={style} contentFit="cover" nativeControls={false} />;
}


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
