import React, { useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { formatClock } from '../lib/videoProcess';
import { useTheme } from '../contexts/ThemeContext';
import { useVideoPreviewsHeld } from '../lib/videoPreviewHold';

/**
 * ريلز في التغذية: تشغيل تلقائي صامت لما يظهر على الشاشة ويقف لما
 * يخرج منها، شارة «ريلز»، كتم/صوت، شريط تقدم وعدّاد. الدوسة على
 * الفيديو نفسه بتتولاها البطاقة (ملء شاشة في media-viewer).
 *
 * إطار الفيديو في التغذية 4:5 (قرار Alex 2026-12-18) والمحتوى
 * cover عشان يملأ الإطار من غير فراغات.
 */
export function ReelVideo({ url }: { url: string }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const wrapRef = useRef<React.ElementRef<typeof View>>(null);
  const [muted, setMuted] = useState(true);
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(true);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);

  // أثناء تجهيز فيديو للنشر المصدر null فالمفكك يتحرر للمحرك
  const held = useVideoPreviewsHeld();
  const player = useVideoPlayer(held ? null : url, (p) => {
    p.loop = true;
    p.muted = true;
    p.timeUpdateEventInterval = 0.25;
  });

  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // ظهور فعلي على الشاشة: قياس دوري خفيف لموضع الإطار
  useEffect(() => {
    const check = () => {
      wrapRef.current?.measureInWindow((_x, y, _w, h) => {
        const winH = Dimensions.get('window').height;
        setVisible(y + h > 80 && y < winH - 80);
      });
    };
    check();
    const id = setInterval(check, 450);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.muted = muted;
      if (visible && focused && !held) player.play();
      else player.pause();
    } catch {
      // المشغل اتفك — تجاهل
    }
  }, [player, visible, focused, muted, held]);

  useEventListener(player, 'sourceLoad', ({ duration: d }) => {
    if (d > 0) setDuration(d);
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const d = player.duration || 0;
    if (d > 0) {
      setDuration(d);
      setProgress(Math.min(1, currentTime / d));
    }
  });

  return (
    <View ref={wrapRef} style={{ width: '100%', aspectRatio: 4 / 5, backgroundColor: '#000' }}>
      {held ? null : (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          nativeControls={false}
        />
      )}
      <View style={styles.badge} pointerEvents="none">
        <Ionicons name="play" size={11} color={colors.white} />
        <Text style={styles.badgeText}>{t('reels.reel')}</Text>
      </View>
      <View style={styles.bottomRow} pointerEvents="box-none">
        <Text style={styles.clock}>
          {formatClock(progress * duration)} / {formatClock(duration)}
        </Text>
        <TouchableOpacity
          hitSlop={10}
          style={styles.muteBtn}
          onPress={() => setMuted((m) => !m)}>
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={18} color={colors.white} />
        </TouchableOpacity>
      </View>
      <View style={styles.progressTrack} pointerEvents="none">
        <View style={[styles.progressFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: 10,
    start: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  bottomRow: {
    position: 'absolute',
    bottom: 12,
    start: 12,
    end: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clock: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  muteBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  progressFill: { height: 3 },
});
