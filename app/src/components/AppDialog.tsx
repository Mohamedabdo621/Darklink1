import React, { useEffect, useRef, useState, useSyncExternalStore, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  closeDialog,
  getDialog,
  setDialogOkLabel,
  subscribeDialog,
  type AppDialogButton,
  type AppDialogState,
} from '../lib/dialog';
import { SmoothDialog, SmoothSheet, SmoothStaggerItem } from './SmoothSheet';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
/**
 * عارض النوافذ المنبثقة بستايل DARKLINK — يُركَّب مرة واحدة في جذر التطبيق.
 * الاستخدام من أي مكان: appAlert / appPrompt من lib/dialog.
 * الفتح والقفل ناعمين دايمًا (قرار Alex 2026-12-16): الورقة بتطلع
 * بنابض هادي وبتنزل منزلقة وهي بتقفل، والنافذة الوسطية بتكبر
 * وتتلاشى — مفيش قفل مرة واحدة في أي قائمة في التطبيق.
 */
export default function AppDialog() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const dialog = useSyncExternalStore(subscribeDialog, getDialog);
  const [pv, setPv] = useState<{ id: number; v: string }>({ id: 0, v: '' });
  // آخر حوار ظاهر — يفضل مرسوم وهو بيقفل بنعومة بدل ما يختفي فجأة
  const [shown, setShown] = useState<AppDialogState | null>(null);
  const actedIdRef = useRef(-1);
  if (dialog && dialog !== shown) setShown(dialog);

  useEffect(() => {
    setDialogOkLabel(t('common.ok'));
  }, [t]);

  if (!shown) return null;
  const current = shown;

  // قيمة حقل الإدخال مرتبطة بهوية النافذة — نافذة جديدة تعني قيمة فارغة
  const promptValue = pv.id === current.id ? pv.v : '';
  const setPromptValue = (v: string) => setPv({ id: current.id, v });

  // دوسة واحدة = إجراء واحد: أول اختيار يقفل الحوار ده فورًا،
  // فالدوس أثناء أنيميشن القفل ما يجدولش الإجراء مرتين (حذف/حظر/
  // خروج/حذف حساب…). كل حوار جديد بهوية جديدة يبدأ مفتوح.
  const press = (b: AppDialogButton) => {
    if (actedIdRef.current === current.id) return;
    actedIdRef.current = current.id;
    if (b.style === 'destructive') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else {
      Haptics.selectionAsync().catch(() => {});
    }
    closeDialog();
    // الإجراء بعد ما القائمة تنزل بنعومة — لو فتح حوار تاني أو
    // شاشة، بييجوا بعد القفل مش فوقه وهو بيختفي فجأة
    if (b.onPress) setTimeout(() => b.onPress?.(), 300);
  };

  const buttons = current.buttons;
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
    if (actedIdRef.current === current.id) return;
    if (isSheet || hasCancel || !buttons.length) {
      actedIdRef.current = current.id;
      closeDialog();
    }
  };

  const content = (
    <>
      {current.icon ? (
        <Ionicons
          name={current.icon as React.ComponentProps<typeof Ionicons>['name']}
          size={34}
          color={colors.primaryBright}
          style={{ alignSelf: 'center', marginBottom: spacing.sm }}
        />
      ) : null}
      {current.title ? <Text style={styles.title}>{current.title}</Text> : null}
      {current.message ? <Text style={styles.message}>{current.message}</Text> : null}

      {current.prompt ? (
        <View style={{ width: '100%' }}>
          <TextInput
            value={promptValue}
            onChangeText={setPromptValue}
            placeholder={current.message ? undefined : current.title}
            placeholderTextColor={colors.faint}
            style={styles.promptInput}
            autoFocus
            secureTextEntry={current.prompt.secure}
            keyboardType={current.prompt.numeric ? 'number-pad' : 'default'}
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
                if (actedIdRef.current === current.id) return;
                actedIdRef.current = current.id;
                const v = promptValue;
                const submit = current.prompt?.onSubmit;
                closeDialog();
                if (v.trim() && submit) setTimeout(() => submit(v), 300);
              }}>
              <Text style={styles.btnPrimaryText}>{current.prompt.submitText}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : isSheet ? (
        <View style={{ width: '100%', marginTop: spacing.sm }}>
          {sheetButtons.map((b, i) => (
            <SmoothStaggerItem key={i} index={i}>
              <TouchableOpacity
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
            </SmoothStaggerItem>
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
                  b.style === 'cancel' ? styles.btnGhostText : styles.btnPrimaryText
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
    </>
  );

  if (isSheet) {
    return (
      <SmoothSheet
        visible={!!dialog}
        onClose={dismiss}
        sheetStyle={styles.sheetCard}>
        {content}
      </SmoothSheet>
    );
  }
  return (
    <SmoothDialog
      visible={!!dialog}
      onClose={dismiss}
      dismissOnBackdrop={hasCancel || !buttons.length}
      cardStyle={styles.card}>
      {content}
    </SmoothDialog>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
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
