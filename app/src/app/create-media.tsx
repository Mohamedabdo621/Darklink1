import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as MediaLibrary from 'expo-media-library/legacy';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

type Asset = MediaLibrary.Asset;

/**
 * نشر — الصفحة الأولى: اختيار الفيديو (أو الصورة) من المعرض.
 * معاينة كبيرة فوق + شبكة تحت، والضغطة تكبّر العنصر في المعاينة،
 * و«التالي» يفتح الصفحة التانية (قص/نشر). حدود Alex: مصدر لحد
 * ٣٠ دقيقة، ريلز ١٥–٣٠ ثانية، ستوري ١٠–٦٠ ثانية.
 */
export default function CreateMedia() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{ destination?: string; audience?: string }>();
  const dest = 'story' as const;
  /** جمهور الستوري: الكل أو المقربون بس — بيبدأ بالاختيار اللي جاي
   *  من شاشة الستوري (params.audience) عشان «مقربون» ما تضيعش
   *  عند الانتقال للفيديو وترجع «الكل» */
  const [audience, setAudience] = useState<'all' | 'close_friends'>(
    params.audience === 'close_friends' ? 'close_friends' : 'all',
  );
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState<Asset | null>(null);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const perm = await MediaLibrary.requestPermissionsAsync(
        false,
        ['photo'],
      );
      if (!perm.granted) {
        if (live) setDenied(true);
        return;
      }
      const page = await MediaLibrary.getAssetsAsync({
        first: 120,
        mediaType: ['photo'],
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
  }, []);

  // URI محلي قابل للقراءة/القص (iOS ph:// محتاج localUri)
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

  const canNext = !!selected && !!localUri;

  const openTrim = () => {
    if (!selected || !localUri || !canNext) return;
    router.push({
      pathname: '/create-media-trim',
      params: {
        uri: localUri,
        mediaType: 'photo',
        width: String(selected.width),
        height: String(selected.height),
        destination: dest,
        audience,
      },
    });
  };

  const cell = Math.floor((winW - 3) / 4);
  const previewH = Math.round(winW * 1.05);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity hitSlop={10} onPress={() => router.back()}>
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('reels.create')}</Text>
        <TouchableOpacity hitSlop={10} disabled={!canNext} onPress={openTrim}>
          <Text style={[styles.next, !canNext && styles.nextOff]}>{t('reels.next')}</Text>
        </TouchableOpacity>
      </View>

      {/* جمهور الستوري: الكل / مقربون */}
      {true ? (
        <View style={styles.destRow}>
          {(['all', 'close_friends'] as const).map((a) => (
            <TouchableOpacity
              key={a}
              style={[styles.destChip, audience === a && styles.destChipOn]}
              onPress={() => setAudience(a)}>
              <Text style={[styles.destText, audience === a && styles.destTextOn]}>
                {a === 'all'
                  ? L('privacy.audienceAll', 'الكل', 'Everyone')
                  : L('privacy.audienceClose', 'مقربون', 'Close friends')}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {denied ? (
        <Text style={styles.empty}>{t('reels.galleryPermission')}</Text>
      ) : (
        <>
          <View style={[styles.preview, { height: previewH }]}>
            {selected && localUri ? (
              <Image source={{ uri: localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <ActivityIndicator color={colors.primaryBright} />
            )}
          </View>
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
      )}
    </View>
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
    next: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontWeight: '700', minWidth: 48, textAlign: 'center' },
    nextOff: { color: colors.faint },
    destRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    destChip: {
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: colors.surface,
    },
    destChipOn: { backgroundColor: colors.primary },
    destText: { color: colors.muted, fontWeight: '700' },
    destTextOn: { color: colors.white },
    preview: { width: '100%', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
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
  });
