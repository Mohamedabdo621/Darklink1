import React from 'react';
import { Image, StyleSheet, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Download, X } from 'lucide-react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { radius, spacing } from '../theme';
import { downloadMedia, fileNameFromPath } from '../lib/mediaDownload';
import { appAlert } from '../lib/dialog';

/** عارض وسائط بملء الشاشة داخل التطبيق (صورة أو فيديو) — تشغيل بس،
 *  من غير أي نشر فيديو. Vibely: أزرار زجاجية دائرية بأيقونات Lucide. */
export default function MediaViewer() {
  const { t } = useTranslation();
  const { url, type } = useLocalSearchParams<{ url: string; type: string }>();
  const player = useVideoPlayer(type === 'video' ? (url ?? null) : null, (p) => {
    p.loop = false;
    p.play();
  });

  /** تنزيل الوسائط إلى المعرض (أو تحميلها على الويب) */
  const onDownload = async () => {
    if (!url) return;
    const clean = url.split('?')[0];
    const result = await downloadMedia(url, fileNameFromPath(clean));
    if (result === 'ok') appAlert('✓', t('chat.downloaded'));
    else appAlert(t('common.error'), t('chat.downloadFailed'));
  };

  return (
    <View style={styles.root}>
      <TouchableOpacity
        onPress={() => router.back()}
        hitSlop={8}
        style={[styles.glassBtn, styles.close]}>
        <X size={20} color="#ffffff" />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onDownload}
        hitSlop={8}
        style={[styles.glassBtn, styles.download]}>
        <Download size={22} color="#ffffff" />
      </TouchableOpacity>
      {type === 'video' ? (
        <VideoView
          player={player}
          style={styles.media}
          contentFit="contain"
          nativeControls
        />
      ) : (
        <Image source={{ uri: url }} style={styles.media} resizeMode="contain" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  media: { width: '100%', height: '100%' },
  /** زر زجاجي دائري فوق الوسائط — نفس لغة GlassIconButton (inverse)
   *  بس بأيقونة Lucide، عشان المكوّن المشترك لسه Ionicons بس. */
  glassBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  close: {
    position: 'absolute',
    top: 48,
    end: spacing.md,
  },
  download: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
  },
});
