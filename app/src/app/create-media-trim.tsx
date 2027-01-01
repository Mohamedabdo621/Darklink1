import React, { useMemo, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import { appAlert } from '../lib/dialog';
import { compressImage } from '../lib/compressImage';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, uploadMediaWithProgress } from '../lib/mediaStorage';

/**
 * نشر — الصفحة التانية: قص + تعليق + نشر.
 * بتستلم العنصر المختار من صفحة الاختيار (create-media)، والرجوع
 * بيرجع لها، والنشر الناجح بيقفل الصفحتين ويرجع لمكان ما بدأ.
 * أثناء الرفع بيظهر الرقم بس (٪) بتصميم التطبيق — زي فقاعة فيديو
 * الشات — من غير سبينر ولا نص إضافي.
 */
export default function CreateMediaTrim() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{
    uri?: string;
    mediaType?: string;
    duration?: string;
    width?: string;
    height?: string;
    destination?: string;
    audience?: string;
  }>();
  const { profile: me } = useAuth();
  const audience: 'all' | 'close_friends' =
    params.audience === 'close_friends' ? 'close_friends' : 'all';
  const localUri = params.uri ?? null;

  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState<'upload' | null>(null);
  const [uploadPct, setUploadPct] = useState(0);

  const onUploadProgress = (ratio: number) =>
    setUploadPct(Math.min(100, Math.max(0, Math.round(ratio * 100))));

  /** إنشاء ستوري صورة/فيديو مع الجمهور المختار عند الإنشاء نفسه */
  const createStory = async (uri: string): Promise<boolean> => {
    if (!me) return false;
    const bytes = await readLocalFileBytes(uri);
    const stored = await uploadMediaWithProgress(
      'stories',
      `${me.id}/${Date.now()}.jpg`,
      bytes,
      'image/jpeg',
      { onProgress: onUploadProgress },
    );
    if (!stored) return false;
    const { error } = await supabase.from('stories').insert({
      user_id: me.id,
      type: 'image',
      media_path: stored,
      caption: caption.trim() ? caption.trim() : null,
      audience,
      shown_name: null,
      author_avatar_url: null,
    });
    if (error) {
      await deleteMedia('stories', stored);
      return false;
    }
    return true;
  };

  const publish = async () => {
    if (!localUri || !me || busy) return;
    try {
      setBusy('upload');
      setUploadPct(0);
      const uri = await compressImage(localUri, { maxSide: 1080, quality: 0.8 });
      const ok = await createStory(uri);
      if (!ok) throw new Error('story_failed');
      router.dismiss(2);
    } catch {
      setBusy(null);
      appAlert(t('common.error'), t('reels.uploadFailed'));
    }
  };

  const previewH = Math.round(winW * 1.05);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* التعليق وزرار النشر فوق الكيبورد بارتفاعه الفعلي */}
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <View style={styles.header}>
        <TouchableOpacity hitSlop={10} onPress={() => router.back()}>
          <Ionicons name="arrow-forward" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('reels.create')}</Text>
        <View style={{ width: 48 }} />
      </View>

      <View style={{ flex: 1 }}>
        <View style={[styles.preview, { height: previewH, flexShrink: 1, minHeight: 160 }]}>
          {localUri ? (
            <Image source={{ uri: localUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : null}
        </View>
        <TextInput
          value={caption}
          onChangeText={(v) => setCaption(v.slice(0, 500))}
          placeholder={t('reels.caption')}
          placeholderTextColor={colors.faint}
          style={styles.caption}
          multiline
          maxLength={500}
        />
        <View style={{ padding: spacing.md, paddingBottom: insets.bottom + spacing.md }}>
          <TouchableOpacity
            style={[
              styles.publish,
              !!busy && styles.publishOff,
            ]}
            disabled={!!busy || !localUri}
            onPress={() => void publish()}>
            {busy === 'upload' ? (
              // نسبة التحميل بس — الرقم لوحده زي فقاعة فيديو الشات
              <Text style={styles.publishPct}>{`${uploadPct}%`}</Text>
            ) : (
              <Text style={styles.publishText}>{t('reels.publishStory')}</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
      </KeyboardAvoidingView>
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
    preview: { width: '100%', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
    hint: { color: colors.danger, textAlign: 'center', paddingVertical: spacing.sm, fontWeight: '600' },
    caption: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      minHeight: 52,
      textAlignVertical: 'top',
      outlineWidth: 0,
      outlineStyle: 'none' as 'solid',
    },
    publish: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 14,
      alignItems: 'center',
    },
    publishOff: { opacity: 0.6 },
    publishText: { color: colors.white, fontWeight: '700', fontSize: fonts.sizes.md },
    publishPct: { color: colors.white, fontWeight: '800', fontSize: fonts.sizes.lg },
  });
