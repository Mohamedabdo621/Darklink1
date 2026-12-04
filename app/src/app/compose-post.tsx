import React, { useState, useMemo } from 'react';
import { I18nManager, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router } from 'expo-router';
import { ArrowLeft, ChartColumn, CirclePlus, CircleStop, CircleX, Image as ImageIcon, Mic } from 'lucide-react-native';
import {
  AudioModule,
  RecordingPresets,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../components/ui';
import { appAlert } from '../lib/dialog';
import { createPost, pickPostImage } from '../services/timeline';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function ComposePost() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const [body, setBody] = useState('');
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'image' | 'voice' | null>(null);
  const [voiceDuration, setVoiceDuration] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // الاستطلاع: سؤال اختياري + خيارين لحد 4
  const [pollOn, setPollOn] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  // الفويس: تسجيل سريع من نفس الشاشة
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: false,
  });
  const recState = useAudioRecorderState(recorder, 500);
  const [recording, setRecording] = useState(false);

  const clearMedia = () => {
    setMediaUri(null);
    setMediaType(null);
    setVoiceDuration(null);
  };

  const startVoice = async () => {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      appAlert(t('common.error'), t('timeline.voicePermission'));
      return;
    }
    try {
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  const stopVoice = async () => {
    try {
      await recorder.stop();
    } catch {
      // المسجل واقف أصلًا
    }
    const uri = recorder.uri;
    const dur = Math.max(1, Math.round(recState.durationMillis / 1000));
    setRecording(false);
    if (uri) {
      setMediaUri(uri);
      setMediaType('voice');
      setVoiceDuration(dur);
    }
  };

  const submit = async () => {
    if (body.trim().length < 1) {
      appAlert(t('common.error'), t('timeline.empty'));
      return;
    }
    const options = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0);
    if (pollOn && options.length < 2) {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
      return;
    }
    setBusy(true);
    const res = await createPost(
      body.trim(),
      mediaUri,
      mediaType,
      voiceDuration,
      pollOn ? { question: pollQuestion.trim(), options } : null,
    );
    setBusy(false);
    if (res.ok) {
      appAlert('✓', t('timeline.posted'), [
        { text: t('common.ok'), onPress: () => router.back() },
      ]);
    } else if (res.reason === 'daily_limit') {
      appAlert(t('common.error'), t('timeline.dailyLimit'));
    } else if (res.reason === 'bad_poll') {
      appAlert(t('common.error'), t('timeline.pollNeedTwo'));
    } else if (res.reason === 'upload_failed') {
      appAlert(t('common.error'), 'تعذّر رفع الملف — اتأكد من النت وحاول تاني');
    } else if (res.reason === 'not_authenticated') {
      appAlert(t('common.error'), 'انتهت جلستك — سجّل دخولك من جديد وحاول تاني');
    } else {
      appAlert(t('common.error'), 'حصل خطأ غير متوقع — حاول تاني');
    }
  };

  return (
    <Screen>
      <KeyboardAwareScrollView showsVerticalScrollIndicator={false}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          hitSlop={8}>
          <ArrowLeft size={24} color={colors.text} />
          <Text style={styles.backText}>{t('common.back')}</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{t('timeline.compose')}</Text>
        <GlowCard>
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={(v) => setBody(v.slice(0, 500))}
            placeholder={t('timeline.placeholder')}
            placeholderTextColor={colors.faint}
            multiline
            autoFocus
          />
          <Text style={styles.counter}>{body.length}/500</Text>

          {mediaUri && mediaType === 'image' ? (
            <View>
              <Image source={{ uri: mediaUri }} style={styles.preview} />
              <TouchableOpacity onPress={clearMedia}>
                <Text style={styles.remove}>{t('timeline.removePhoto')}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {mediaUri && mediaType === 'voice' ? (
            <View style={styles.voiceRow}>
              <Mic size={22} color={colors.primaryBright} />
              <Text style={styles.voiceText}>
                {fmt(voiceDuration ?? 0)}
              </Text>
              <TouchableOpacity onPress={clearMedia}>
                <Text style={styles.remove}>{t('timeline.removeVoice')}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.attachRow}>
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={async () => {
                const uri = await pickPostImage();
                if (uri) {
                  setMediaUri(uri);
                  setMediaType('image');
                  setVoiceDuration(null);
                }
              }}>
              <ImageIcon size={22} color={colors.primaryBright} />
              <Text style={styles.attachText}>{t('timeline.photo')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={() => void (recording ? stopVoice() : startVoice())}>
              {recording ? (
                <CircleStop size={22} color={colors.danger} />
              ) : (
                <Mic size={22} color={colors.primaryBright} />
              )}
              <Text style={[styles.attachText, recording && { color: colors.danger }]}>
                {recording ? `${t('timeline.recording')} ${fmt(recState.durationMillis / 1000)}` : t('timeline.voice')}
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.pollToggle, pollOn && styles.pollToggleOn]}
            onPress={() => setPollOn((v) => !v)}>
            <ChartColumn size={22} color={colors.primaryBright} />
            <Text style={styles.attachText}>{t('timeline.addPoll')}</Text>
          </TouchableOpacity>
          {pollOn ? (
            <View style={styles.pollBox}>
              <TextInput
                style={styles.pollInput}
                value={pollQuestion}
                onChangeText={(v) => setPollQuestion(v.slice(0, 100))}
                placeholder={t('timeline.pollQuestion')}
                placeholderTextColor={colors.faint}
              />
              {pollOptions.map((opt, i) => (
                <View key={i} style={styles.pollOptRow}>
                  <TextInput
                    style={[styles.pollInput, { flex: 1 }]}
                    value={opt}
                    onChangeText={(v) => {
                      const next = [...pollOptions];
                      next[i] = v.slice(0, 50);
                      setPollOptions(next);
                    }}
                    placeholder={`${t('timeline.pollOption')} ${i + 1}`}
                    placeholderTextColor={colors.faint}
                  />
                  {pollOptions.length > 2 ? (
                    <TouchableOpacity
                      onPress={() => setPollOptions(pollOptions.filter((_, j) => j !== i))}>
                      <CircleX size={22} color={colors.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
              {pollOptions.length < 4 ? (
                <TouchableOpacity
                  onPress={() => setPollOptions([...pollOptions, ''])}
                  style={styles.addOpt}>
                  <CirclePlus size={20} color={colors.primaryBright} />
                  <Text style={styles.attachText}>{t('timeline.addOption')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </GlowCard>
        <View style={{ marginTop: spacing.lg }}>
          <NeonButton title={t('timeline.post')} onPress={submit} loading={busy} />
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: spacing.sm,
    marginTop: spacing.sm,
  },
  backText: {
    color: colors.text,
    fontFamily: fonts.families.jakartaBold,
    fontSize: fonts.sizes.md,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
    marginVertical: spacing.md,
  },
  /** حقل الكتابة الرئيسي: من غير أي صندوق أو إطار — النص على الكارت
   *  الزجاجي مباشرة وبس خط المؤشر | زي واتساب. نفس نمط كومبوزر الشات:
   *  outlineWidth: 0 لوحده ما شالوش، فلازم outlineStyle: 'none'
   *  (والـ cast عشان 'none' مش في اتحاد أنواع RN). */
  input: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
    lineHeight: 23,
    minHeight: 120,
    textAlignVertical: 'top',
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    // caretColor مش في أنواع RN — بس React Native Web بيمررها لـ CSS،
    // والـ cast ده عشان tsc يعدّيها.
    ...( { caretColor: colors.text } as unknown as object ),
  },
  counter: {
    color: colors.faint,
    fontSize: fonts.sizes.xs,
    fontFamily: fonts.families.inter,
    textAlign: I18nManager.isRTL ? 'left' : 'right',
    marginTop: 4,
  },
  preview: {
    width: '100%',
    height: 220,
    borderRadius: radius.lg,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceLight,
  },
  remove: {
    color: colors.danger,
    fontSize: fonts.sizes.sm,
    fontFamily: fonts.families.interMedium,
    marginTop: spacing.sm,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.glassBorder,
  },
  voiceText: {
    color: colors.text,
    fontFamily: fonts.families.jakartaSemiBold,
    flex: 1,
  },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, marginTop: spacing.md },
  attachBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  attachText: {
    color: colors.primaryBright,
    fontFamily: fonts.families.jakartaSemiBold,
  },
  pollToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.full,
    alignSelf: 'flex-start',
  },
  /** الاستطلاع شغال: خلفية خفيفة حوالين الزرار عشان الحالة تبان */
  pollToggleOn: { backgroundColor: colors.card },
  pollBox: { gap: spacing.sm, marginTop: spacing.sm },
  /** حقول الاستطلاع الصغيرة: بتفضل بإطارها الزجاجي المستدير الخفيف،
   *  بس من غير إطار التركيز المستطيل بتاع المتصفح — نفس نمط الكومبوزر. */
  pollInput: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceLight,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...( { caretColor: colors.text } as unknown as object ),
  },
  pollOptRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  addOpt: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
