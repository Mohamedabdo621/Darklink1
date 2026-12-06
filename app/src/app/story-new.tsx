import React, { useState, useMemo } from 'react';
import { I18nManager, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { appAlert } from '../lib/dialog';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { compressImage } from '../lib/compressImage';
import { createImageStory, createTextStory } from '../services/stories';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/** إنشاء قصة جديدة (نصية أو صورة) — تختفي بعد ٢٤ ساعة */
export default function StoryNew() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me, activeIdentityId } = useAuth();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // قصة صورة: الصورة المختارة + التعليق (caption) قبل النشر
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [caption, setCaption] = useState('');

  if (!me) return <Screen>{null}</Screen>;

  const frozen = me.identity_mode === 'ghost'
    ? { identity_scope: 'ghost' as const, shown_name: me.ghost_alias ?? null, folderId: activeIdentityId }
    : {
        identity_scope: 'public' as const,
        shown_name:
          me.identity_mode === 'public' && me.share_info
            ? (me.display_name ?? me.anonymous_alias)
            : me.anonymous_alias,
        folderId: activeIdentityId,
      };

  const postText = async () => {
    if (!text.trim()) return;
    if (me.identity_mode === 'ghost' && !me.ghost_alias) {
      appAlert(t('common.error'), 'اختار اسم للشبح الأول من تعديل الملف');
      return;
    }
    setBusy(true);
    const ok = await createTextStory(me.id, text, frozen);
    setBusy(false);
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  const pickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      // قص 9:16 من الاختيار نفسه (أندرويد) — والقص البرمجي قبل الرفع
      // بيضمن المقاس على كل المنصات (على iOS قص المعاينة مربع دايمًا).
      allowsEditing: true,
      aspect: [9, 16],
      quality: 0.85,
    });
    if (res.canceled || !res.assets[0]) return;
    setImageUri(res.assets[0].uri);
    setImageSize({ width: res.assets[0].width, height: res.assets[0].height });
  };

  const postImage = async () => {
    if (!imageUri) return;
    setBusy(true);
    // قص مركزي 9:16 قبل الرفع — بيضمن إن الصورة تملا شاشة العارض
    // على كل المنصات حتى لو قص المعاينة اتخطى (على iOS القص مربع).
    // أي فشل هنا بيكمل بالصورة الأصلية — القص عمره ما يكسر رفع.
    let uploadUri = imageUri;
    if (imageSize && imageSize.width > 0 && imageSize.height > 0) {
      const target = 9 / 16;
      const ratio = imageSize.width / imageSize.height;
      if (Math.abs(ratio - target) > 0.01) {
        let cropW = imageSize.width;
        let cropH = imageSize.height;
        let ox = 0;
        let oy = 0;
        if (ratio > target) {
          cropW = Math.round(imageSize.height * target);
          ox = Math.round((imageSize.width - cropW) / 2);
        } else {
          cropH = Math.round(imageSize.width / target);
          oy = Math.round((imageSize.height - cropH) / 2);
        }
        try {
          const cropped = await ImageManipulator.manipulate(imageUri)
            .crop({ originX: ox, originY: oy, width: cropW, height: cropH })
            .renderAsync();
          const saved = await cropped.saveAsync({ format: SaveFormat.JPEG });
          uploadUri = saved.uri || imageUri;
        } catch {
          uploadUri = imageUri;
        }
      }
    }
    // ضغط قبل الرفع: أطول ضلع 1080 @ 80% — والضغط بيرجع الأصلي لو فشل.
    const uri = await compressImage(uploadUri, { maxSide: 1080, quality: 0.8 });
    const ok = await createImageStory(me.id, uri, caption, frozen);
    setBusy(false);
    if (ok) router.back();
    else appAlert(t('common.error'), t('common.error'));
  };

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={{ color: colors.text, fontSize: 22 }}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{t('home.addStory')}</Text>
        <View style={{ width: 22 }} />
      </View>

      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={t('stories.newText')}
        placeholderTextColor={colors.faint}
        style={styles.input}
        multiline
        maxLength={200}
      />
      <NeonButton title={t('stories.post')} onPress={postText} loading={busy} />

      <View style={{ height: spacing.lg }} />
      {imageUri ? (
        <View>
          <Image source={{ uri: imageUri }} style={styles.preview} />
          {/* تعليق القصة: من غير أي صندوق أو إطار — بس خط المؤشر | زي واتساب */}
          <TextInput
            value={caption}
            onChangeText={(v) => setCaption(v.slice(0, 200))}
            placeholder="اكتب تعليقًا على القصة…"
            placeholderTextColor={colors.faint}
            style={styles.captionInput}
            multiline
            maxLength={200}
          />
          <NeonButton title={t('stories.post')} onPress={postImage} loading={busy} />
          <TouchableOpacity
            onPress={() => {
              setImageUri(null);
              setImageSize(null);
              setCaption('');
            }}
            style={{ marginTop: spacing.sm, alignSelf: 'center' }}>
            <Text style={{ color: colors.danger, fontSize: fonts.sizes.sm }}>
              إزالة الصورة
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <NeonButton
          title={t('stories.imageStory')}
          icon="image-outline"
          onPress={pickImage}
          loading={busy}
          variant="ghost"
        />
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: fonts.sizes.md,
    padding: spacing.md,
    minHeight: 110,
    textAlignVertical: 'top',
    textAlign: I18nManager.isRTL ? 'right' : 'left',
    marginBottom: spacing.md,
  },
  /** معاينة بنفس مقاس الستوري 9:16 — بعرض أصغر عشان شاشة النشر
      مش بتسكرول (معاينة بعرض كامل 9:16 كانت هتزق زرار النشر برّه الشاشة) */
  preview: {
    width: '64%',
    aspectRatio: 9 / 16,
    alignSelf: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
    marginBottom: spacing.md,
  },
  /** تعليق قصة الصورة: من غير أي صندوق أو إطار — النص على الخلفية مباشرة
   *  وبس خط المؤشر | زي واتساب (نفس نمط كومبوزر البوست). */
  captionInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    minHeight: 48,
    textAlignVertical: 'top',
    textAlign: I18nManager.isRTL ? 'right' : 'left',
    marginBottom: spacing.md,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.text } as unknown as object ),
  },
});
