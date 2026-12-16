import React, { useEffect, useState, useSyncExternalStore, useMemo } from 'react';
import {
  Animated as RNAnimated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type ViewStyle,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, SlideInDown, ZoomIn } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import {
  closeDialog,
  getDialog,
  setDialogOkLabel,
  subscribeDialog,
  type AppDialogButton,
} from '../lib/dialog';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/**
 * عارض النوافذ المنبثقة بستايل DARKLINK — يُركَّب مرة واحدة في جذر التطبيق.
 * الاستخدام من أي مكان: appAlert / appPrompt من lib/dialog.
 */
export default function AppDialog() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const dialog = useSyncExternalStore(subscribeDialog, getDialog);
  const [pv, setPv] = useState<{ id: number; v: string }>({ id: 0, v: '' });
  // سحب الورقة لتحت للإغلاق (زي باقي أوراق التطبيق): بتتبع
  // الإصبع، والإفلات بعد مسافة/سرعة بيقفلها وهي نازلة،
  // والسحب الصغير بيرجعها مكانها بنابض.
  const [sheetY] = useState(() => new RNAnimated.Value(0));
  const [sheetPan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) =>
        g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
      onPanResponderMove: (_e, g) => {
        sheetY.setValue(Math.max(0, g.dy));
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 70 || g.vy > 0.6) {
          RNAnimated.timing(sheetY, {
            toValue: 480,
            duration: 200,
            useNativeDriver: true,
          }).start(() => {
            sheetY.setValue(0);
            closeDialog();
          });
        } else {
          RNAnimated.spring(sheetY, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 0,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        RNAnimated.spring(sheetY, {
          toValue: 0,
          useNativeDriver: true,
          bounciness: 0,
        }).start();
      },
    }),
  );

  useEffect(() => {
    setDialogOkLabel(t('common.ok'));
  }, [t]);

  useEffect(() => {
    if (dialog) sheetY.setValue(0);
  }, [dialog, sheetY]);

  if (!dialog) return null;

  // قيمة حقل الإدخال مرتبطة بهوية النافذة — نافذة جديدة تعني قيمة فارغة
  const promptValue = pv.id === dialog.id ? pv.v : '';
  const setPromptValue = (v: string) => setPv({ id: dialog.id, v });

  const press = (b: AppDialogButton) => {
    if (b.style === 'destructive') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else {
      Haptics.selectionAsync().catch(() => {});
    }
    closeDialog();
    b.onPress?.();
  };

  const buttons = dialog.buttons;
  const isSheet = buttons.length > 2;
  // ترتيب الشيت: الخيارات العادية الأول، الخطر التحذيري آخر خيار
  // فعلي، والإلغاء بعده منفصل — مهما كان ترتيب الاستدعاء.
  const sheetButtons = isSheet
    ? [
        ...buttons.filter((b) => b.style !== 'destructive' && b.style !== 'cancel'),
        ...buttons.filter((b) => b.style === 'destructive'),
        ...buttons.filter((b) => b.style === 'cancel'),
      ]
    : buttons;
  const hasCancel = buttons.some((b) => b.style === 'cancel');
  // الورقة بتقفل بلمس بره حتى من غير صف إلغاء (قاعدة Alex للأوراق)
  const dismiss = () => {
    if (isSheet || hasCancel || !buttons.length) closeDialog();
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={dismiss}>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <Pressable
        style={[styles.backdrop, isSheet && styles.backdropSheet]}
        onPress={dismiss}>
        <Animated.View
          entering={FadeIn.duration(140)}
          style={[styles.center, isSheet && styles.centerSheet]}>
          <Pressable onPress={() => {}}>
            <RNAnimated.View
              {...(isSheet ? sheetPan.panHandlers : {})}
              style={isSheet ? { transform: [{ translateY: sheetY }] } : undefined}>
            <Animated.View
              entering={isSheet ? SlideInDown.duration(220) : ZoomIn.duration(180)}
              style={[styles.card, isSheet && styles.sheetCard]}>
              {isSheet ? <View style={styles.grabHandle} /> : null}
              {dialog.icon ? (
                <Ionicons
                  name={dialog.icon as React.ComponentProps<typeof Ionicons>['name']}
                  size={34}
                  color={colors.primaryBright}
                  style={{ alignSelf: 'center', marginBottom: spacing.sm }}
                />
              ) : null}
              {dialog.title ? <Text style={styles.title}>{dialog.title}</Text> : null}
              {dialog.message ? (
                <Text style={styles.message}>{dialog.message}</Text>
              ) : null}

              {dialog.prompt ? (
                <View style={{ width: '100%' }}>
                  <TextInput
                    value={promptValue}
                    onChangeText={setPromptValue}
                    placeholder={dialog.message ? undefined : dialog.title}
                    placeholderTextColor={colors.faint}
                    style={styles.promptInput}
                    autoFocus
                    secureTextEntry={dialog.prompt.secure}
                    keyboardType={dialog.prompt.numeric ? 'number-pad' : 'default'}
                  />
                  <View style={styles.rowBtns}>
                    <TouchableOpacity
                      style={[styles.btn, styles.btnGhost]}
                      onPress={() => closeDialog()}>
                      <Text style={styles.btnGhostText}>{t('common.cancel')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btn, styles.btnPrimary]}
                      onPress={() => {
                        const v = promptValue;
                        closeDialog();
                        if (v.trim()) dialog.prompt?.onSubmit(v);
                      }}>
                      <Text style={styles.btnPrimaryText}>
                        {dialog.prompt.submitText}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : isSheet ? (
                <View style={{ width: '100%', marginTop: spacing.sm }}>
                  {sheetButtons.map((b, i) => (
                    <TouchableOpacity
                      key={i}
                      style={[
                        styles.sheetBtn,
                        i > 0 && styles.sheetDivider,
                        b.style === 'cancel' && styles.sheetCancel,
                      ]}
                      onPress={() => press(b)}>
                      <Text
                        style={[
                          styles.sheetBtnText,
                          b.style === 'destructive' && { color: colors.danger },
                          b.style === 'cancel' && { color: colors.muted },
                        ]}>
                        {b.text}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : buttons.length === 2 ? (
                <View style={styles.rowBtns}>
                  {buttons.map((b, i) => (
                    <TouchableOpacity
                      key={i}
                      style={[
                        styles.btn,
                        b.style === 'cancel'
                          ? styles.btnGhost
                          : b.style === 'destructive'
                            ? styles.btnDanger
                            : styles.btnPrimary,
                      ]}
                      onPress={() => press(b)}>
                      <Text
                        style={
                          b.style === 'cancel'
                            ? styles.btnGhostText
                            : styles.btnPrimaryText
                        }>
                        {b.text}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                buttons.map((b, i) => (
                  <TouchableOpacity
                    key={i}
                    style={[
                      styles.singleBtn,
                      b.style === 'destructive' ? styles.btnDanger : styles.btnPrimary,
                    ]}
                    onPress={() => press(b)}>
                    <Text style={styles.btnPrimaryText}>{b.text}</Text>
                  </TouchableOpacity>
                ))
              )}
            </Animated.View>
            </RNAnimated.View>
          </Pressable>
        </Animated.View>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
    // على الويب: ثبّت الخلفية على الشاشة نفسها — من غيره حاوية الـ Modal
    // بتتمدد بطول الصفحة والكارت بينزل تحت (كان بيظهر خارج الشاشة)
    // 'fixed' مش في أنواع RN فبتتكتب بتحويل — شغالة على الويب بس
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        } as unknown as ViewStyle)
      : null),
  },
  /** قايمة الأكشنات (>2 زرار) بتنزل شيت من تحت — ثابتة على حافة الشاشة
   *  فمستحيل تظهر برّه، وده النمط الطبيعي للقوايم على الموبايل */
  backdropSheet: {
    justifyContent: 'flex-end',
    padding: 0,
  },
  center: { width: '100%', maxWidth: 420 },
  centerSheet: { maxWidth: 560, alignSelf: 'center' },
  // سطح صلب هادي من الثيم — معتم تمامًا، بلا شفافية ولا توهج بنفسجي
  // ولا إطار متوهج؛ ظل محايد خفيف بس لفصل الحوار عن الخلفية المعتّمة.
  card: {
    backgroundColor: colors.sheet,
    borderRadius: 22,
    padding: spacing.lg,
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 28,
    elevation: 12,
  },
  /** شيت سفلي ملتصق بحافة الشاشة: زوايا علوية بس + مقبض سحب */
  sheetCard: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    alignItems: 'stretch',
  },
  grabHandle: {
    width: 44,
    height: 5,
    borderRadius: radius.full,
    backgroundColor: colors.sheetHandle,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  message: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    lineHeight: 23,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  // حقل بلا صندوق/إطار — المؤشر وخط سفلي هادي بس (قاعدة ثابتة)
  promptInput: {
    backgroundColor: 'transparent',
    borderBottomWidth: 1.5,
    borderBottomColor: colors.divider,
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingHorizontal: 2,
    paddingVertical: 11,
    marginTop: spacing.md,
    textAlign: isAppRTL() ? 'right' : 'left',
  },
  rowBtns: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
    width: '100%',
  },
  btn: {
    flex: 1,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: { backgroundColor: colors.primary },
  btnDanger: { backgroundColor: colors.danger },
  btnGhost: {
    backgroundColor: colors.surfaceLight,
  },
  btnPrimaryText: {
    color: colors.onPrimary,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  btnGhostText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
  },
  singleBtn: {
    width: '100%',
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  // صفوف خيارات واضحة بمحاذاة بداية السطر وفاصل خفيف بينها
  sheetBtn: {
    paddingVertical: 15,
    paddingHorizontal: spacing.xs,
    alignItems: 'flex-start',
    width: '100%',
  },
  sheetDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  sheetCancel: { marginTop: spacing.sm },
  sheetBtnText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
  },
});
