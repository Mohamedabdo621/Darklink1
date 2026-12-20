import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import {
  MAX_SOURCE_SEC,
  clampTrim,
  formatClock,
  maxClipSec,
} from '../lib/videoProcess';
import { PreviewVideo, TrimBar } from './VideoTrim';
import { OnceIcon } from './OnceIcon';
import { isAppRTL } from '../lib/direction';
import { VIDEO_ENABLED } from '../lib/featureFlags';

export interface ChatVideoSelection {
  uri: string;
  startSec: number;
  endSec: number;
  width: number;
  height: number;
  viewOnce: boolean;
}

/**
 * اختيار فيديو للشات زي النموذج المعتمد: معرض بمعاينة كبيرة فوق
 * وشبكة تحت (الضغطة تكبّر)، و«التالي» للقص بمقبضين رفيعين على
 * حافتي النافذة، وأيقونة ١ لمرة واحدة جنب الإرسال (أبيض ليلي/
 * أسود نهاري). المصدر لحد ٣٠ دقيقة والقص لحد ٦٠ ثانية.
 */
export function ChatVideoPicker({
  visible,
  initial,
  onClose,
  onSend,
}: {
  visible: boolean;
  /** فيديو مختار أصلًا من معرض الصور — بيفتح على القص على طول */
  initial?: { uri: string; duration: number; width: number; height: number } | null;
  onClose: () => void;
  onSend: (sel: ChatVideoSelection) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const [selected, setSelected] = useState<MediaLibrary.Asset | null>(null);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [step, setStep] = useState<'gallery' | 'trim'>('gallery');
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [viewOnce, setViewOnce] = useState(false);
  const [denied, setDenied] = useState(false);

  const duration = initial && step === 'trim' && !selected ? initial.duration : (selected?.duration ?? 0);
  const uri = selected ? localUri : (initial?.uri ?? null);
  const width = selected?.width ?? initial?.width ?? 720;
  const height = selected?.height ?? initial?.height ?? 1280;
  const tooLong = duration > MAX_SOURCE_SEC;
  const canNext = !!uri && duration > 0 && !tooLong;

  const loadThumbs = (u: string, dur: number) => {
    setThumbs([]);
    const times = Array.from({ length: 10 }, (_, i) =>
      Math.max(0, Math.floor(((dur * 1000) / 10) * i)),
    );
    Promise.all(
      times.map((time) =>
        VideoThumbnails.getThumbnailAsync(u, { time, quality: 0.4 })
          .then((r) => r.uri)
          .catch(() => ''),
      ),
    ).then(setThumbs);
  };

  useEffect(() => {
    // الفيديو متوقف مؤقتًا: لا تحميل معرض فيديو أصلًا
    if (!visible || !VIDEO_ENABLED) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setViewOnce(false);
    if (initial) {
      setSelected(null);
      setStep('trim');
      setRange(clampTrim(0, Math.min(initial.duration, maxClipSec('chat')), initial.duration, 'chat'));
      loadThumbs(initial.uri, initial.duration);
      return;
    }
    setStep('gallery');
    let live = true;
    (async () => {
      const perm = await MediaLibrary.requestPermissionsAsync(false, ['video']);
      if (!perm.granted) {
        if (live) setDenied(true);
        return;
      }
      const page = await MediaLibrary.getAssetsAsync({
        first: 120,
        mediaType: ['video'],
        sortBy: [['creationTime', false]],
      });
      if (!live) return;
      setAssets(page.assets);
      setSelected(page.assets[0] ?? null);
    })().catch(() => {
      if (live) setDenied(true);
    });
    return () => {
      live = false;
    };
  }, [visible, initial]);

  useEffect(() => {
    let live = true;
    if (!selected) return;
    MediaLibrary.getAssetInfoAsync(selected)
      .then((info) => {
        if (live) setLocalUri(info.localUri ?? selected.uri);
      })
      .catch(() => {
        if (live) setLocalUri(selected.uri);
      });
    return () => {
      live = false;
    };
  }, [selected]);


  const openTrim = () => {
    if (!canNext || !uri) return;
    setRange(clampTrim(0, Math.min(duration, maxClipSec('chat')), duration, 'chat'));
    setStep('trim');
    loadThumbs(uri, duration);
  };

  const cell = Math.floor((winW - 3) / 4);
  const previewH = Math.round(winW * 1.05);

  return (
    <Modal visible={visible && VIDEO_ENABLED} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <TouchableOpacity
            hitSlop={10}
            onPress={() => (step === 'trim' && !initial ? setStep('gallery') : onClose())}
            accessibilityLabel={t('chat.viewOnceClose')}>
            <Ionicons
              name={step === 'trim' && !initial ? 'arrow-forward' : 'close'}
              size={24}
              color={colors.text}
            />
          </TouchableOpacity>
          <Text style={styles.title}>{t('chat.attachVideo')}</Text>
          {step === 'gallery' ? (
            <TouchableOpacity hitSlop={10} disabled={!canNext} onPress={openTrim}>
              <Text style={[styles.next, !canNext && styles.nextOff]}>{t('reels.next')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 48 }} />
          )}
        </View>

        {denied && step === 'gallery' ? (
          <Text style={styles.empty}>{t('reels.galleryPermission')}</Text>
        ) : step === 'gallery' ? (
          <>
            <View style={[styles.preview, { height: previewH }]}>
              {uri ? (
                <PreviewVideo uri={uri} posterUri={selected?.uri ?? null} style={StyleSheet.absoluteFill} />
              ) : (
                <ActivityIndicator color={colors.primaryBright} />
              )}
              {duration > 0 ? (
                <View style={styles.durBadge}>
                  <Text style={styles.durText}>{formatClock(duration)}</Text>
                </View>
              ) : null}
            </View>
            {tooLong ? <Text style={styles.hint}>{t('reels.sourceTooLong')}</Text> : null}
            <FlatList
              data={assets}
              keyExtractor={(a) => a.id}
              numColumns={4}
              contentContainerStyle={{ paddingBottom: insets.bottom + spacing.md }}
              ListEmptyComponent={<Text style={styles.empty}>{t('reels.emptyGallery')}</Text>}
              renderItem={({ item }) => {
                const on = item.id === selected?.id;
                return (
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => setSelected(item)}
                    style={{ width: cell, height: cell, marginEnd: 1, marginBottom: 1 }}>
                    <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                    <View style={styles.cellBadge}>
                      <Ionicons name="play" size={10} color={colors.white} />
                      <Text style={styles.cellDur}>{formatClock(item.duration)}</Text>
                    </View>
                    {on ? (
                      <View style={styles.cellOn}>
                        <View style={styles.cellCheck}>
                          <Ionicons name="checkmark" size={14} color={colors.white} />
                        </View>
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              }}
            />
          </>
        ) : (
          <View style={{ flex: 1 }}>
            <View style={[styles.preview, { height: previewH }]}>
              {uri ? (
                <PreviewVideo uri={uri} start={range.start} end={range.end} posterUri={selected?.uri ?? thumbs.find(Boolean) ?? null} style={StyleSheet.absoluteFill} />
              ) : null}
            </View>
            <TrimBar
              duration={duration}
              range={range}
              thumbs={thumbs}
              onChange={(r) => setRange(clampTrim(r.start, r.end, duration, 'chat'))}
            />
            <View
              style={[
                styles.sendRow,
                { marginBottom: insets.bottom + spacing.md },
              ]}>
              <TouchableOpacity
                onPress={() => setViewOnce((v) => !v)}
                hitSlop={6}
                style={[styles.oncePill, viewOnce && styles.oncePillOn]}
                accessibilityLabel={t('chat.viewOnce')}
                accessibilityState={{ selected: viewOnce }}>
                <OnceIcon size={26} active={viewOnce} />
                <Text style={[styles.onceText, viewOnce && styles.onceTextOn]}>
                  {t('chat.viewOnce')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.send}
                disabled={!uri}
                onPress={() =>
                  uri &&
                  onSend({
                    uri,
                    startSec: range.start,
                    endSec: range.end,
                    width,
                    height,
                    viewOnce,
                  })
                }>
                <Ionicons
                  name="paper-plane"
                  size={17}
                  color="#ffffff"
                  style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }}
                />
                <Text style={styles.sendText}>{t('common.send')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
    next: {
      color: colors.primaryBright,
      fontSize: fonts.sizes.md,
      fontWeight: '700',
      minWidth: 48,
      textAlign: 'center',
    },
    nextOff: { color: colors.faint },
    preview: {
      width: '100%',
      backgroundColor: '#000',
      alignItems: 'center',
      justifyContent: 'center',
    },
    durBadge: {
      position: 'absolute',
      bottom: 10,
      end: 10,
      backgroundColor: 'rgba(0,0,0,0.55)',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    durText: { color: colors.white, fontSize: 12, fontWeight: '700' },
    hint: { color: colors.danger, textAlign: 'center', paddingVertical: spacing.sm, fontWeight: '600' },
    empty: { color: colors.muted, textAlign: 'center', padding: spacing.xl },
    cellBadge: {
      position: 'absolute',
      bottom: 4,
      end: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      backgroundColor: 'rgba(0,0,0,0.55)',
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    cellDur: { color: colors.white, fontSize: 10, fontWeight: '700' },
    cellOn: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      borderWidth: 2,
      borderColor: colors.white,
      backgroundColor: 'rgba(0,0,0,0.25)',
    },
    cellCheck: {
      position: 'absolute',
      top: 4,
      end: 4,
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // شيت إرسال هادي بنفس لغة شيتات التطبيق
    sendRow: {
      marginTop: 'auto',
      marginHorizontal: spacing.md,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.sm,
      backgroundColor: colors.sheet,
      borderRadius: 20,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.28,
      shadowRadius: 16,
      elevation: 8,
    },
    oncePill: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: 'transparent',
      borderRadius: 999,
      paddingHorizontal: 14,
    },
    oncePillOn: {
      backgroundColor: colors.tabActiveBg,
      borderColor: colors.tabActiveBorder,
    },
    onceText: {
      color: colors.text,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
    },
    onceTextOn: { color: colors.tabActiveFg },
    send: {
      flex: 1,
      height: 48,
      flexDirection: 'row',
      gap: 8,
      backgroundColor: colors.primaryCalm,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendText: { color: colors.white, fontWeight: '700', fontSize: fonts.sizes.md },
  });
