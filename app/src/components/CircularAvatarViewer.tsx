// DARKLINK — عارض صورة الملف المدورة (2026-12-27)
//
// دوسة صورة الغلاف المدورة في أي ملف (ملفك وملف غيرك)
// تفتحها دائرة كاملة في نص الشاشة على خلفية معتمة،
// والإغلاق بالدوس بره الدائرة أو ✕ (وزر الرجوع على
// أندرويد). صورة الغير بلا زر تحميل وبلا قائمة حفظ على
// الويب زي عارض الوسائط قبل كده؛ صورتك انت زر التحميل
// بتاعها باقي تحت الدائرة.
import React, { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { AvatarInitial } from './Avatar';
import { GlassIconButton } from './GlassIconButton';
import { appAlert } from '../lib/dialog';
import { downloadMedia, fileNameFromPath } from '../lib/mediaDownload';
import { spacing } from '../theme';

export function CircularAvatarViewer({
  uri,
  name,
  visible,
  downloadable = false,
  onClose,
}: {
  uri: string | null;
  name?: string | null;
  visible: boolean;
  /** صورتك انت بس — صورة الغير ممنوع تحميلها */
  downloadable?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // دائرة كاملة بأكبر مقاس يسيب هامش دوس بره حوالينها
  const circleSize = Math.max(
    0,
    Math.min(Math.min(width, height) - 32, 520),
  );
  // رابط موقّع منتهي: دائرة الحرف الأول بدل دائرة فاضية
  // (تصفير الخطأ عند تغيير الرابط أثناء الرسم زي Avatar)
  const [imgError, setImgError] = useState(false);
  const [prevUri, setPrevUri] = useState(uri);
  if (prevUri !== uri) {
    setPrevUri(uri);
    setImgError(false);
  }

  const onDownload = async () => {
    if (!downloadable || !uri) return;
    const clean = uri.split('?')[0];
    const result = await downloadMedia(uri, fileNameFromPath(clean));
    if (result === 'ok') appAlert(t('common.success'), t('chat.downloaded'));
    else appAlert(t('common.error'), t('chat.downloadFailed'));
  };

  return (
    <Modal
      visible={visible && !!uri}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}>
      <Pressable
        style={styles.root}
        onPress={onClose}
        // على الويب: منع قائمة «حفظ الصورة» لصورة بروفايل الغير
        {...(!downloadable && Platform.OS === 'web'
          ? {
              onContextMenu: (e: { preventDefault: () => void }) =>
                e.preventDefault(),
            }
          : {})}>
        {/* الدائرة نفسها ما بتقفلش — الدوس بره بس */}
        <Pressable onPress={() => {}} accessibilityRole="image">
          {uri && !imgError ? (
            <Image
              source={{ uri }}
              style={{
                width: circleSize,
                height: circleSize,
                borderRadius: circleSize / 2,
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.18)',
              }}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={uri}
              onError={() => setImgError(true)}
            />
          ) : (
            <AvatarInitial name={name} size={circleSize} />
          )}
        </Pressable>
        <View
          style={[
            styles.close,
            { top: insets.top + spacing.sm, end: spacing.md },
          ]}>
          <GlassIconButton
            name="close"
            size={20}
            inverse
            circular
            onPress={onClose}
          />
        </View>
        {downloadable ? (
          <View
            style={[
              styles.download,
              { bottom: insets.bottom + spacing.lg },
            ]}>
            <GlassIconButton
              name="download-outline"
              size={22}
              inverse
              circular
              onPress={() => void onDownload()}
            />
          </View>
        ) : null}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // خلفية معتمة تمامًا والدائرة في النص بالظبط
  root: {
    flex: 1,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: { position: 'absolute', zIndex: 10 },
  download: { position: 'absolute', alignSelf: 'center', zIndex: 10 },
});
