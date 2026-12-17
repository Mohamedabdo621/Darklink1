import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import i18n from '../i18n';
import { logError } from '../services/errorLog';
import { fonts, spacing, type ThemeColors } from '../theme';
import { NeonButton } from './ui';

// فشل تحميل chunk بعد تحديث (نسخة قديمة متخزنة في المتصفح طلبت ملف
// مبقاش موجود) — أشهرها AsyncRequireError: Loading module ... failed.
function isChunkLoadError(error: Error): boolean {
  const msg = `${error.name} ${error.message}`;
  return /loading module|chunkloaderror|loading chunk|failed to fetch|dynamically imported module/i.test(
    msg,
  );
}

// حاجز أخطاء: لو حصل خطأ برمجي أثناء عرض شاشة، نعرض رسالة هادية
// وزر إعادة محاولة بيعيد بناء الشجرة — من غير stack خام للمستخدم
// (التفاصيل بتتسجل في error_logs بس).
interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  /** مفتاح إعادة البناء: تغييره بيركّب الشجرة من الصفر عند المحاولة */
  attempt: number;
}

class ErrorBoundaryInner extends React.Component<
  Props & { colors: ThemeColors },
  State
> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error) {
    void logError(error, 'error-boundary');
    // ويب بس: لو الخطأ فشل تحميل ملف بعد تحديث، حدّث الصفحة مرة واحدة
    // (النسخة الجديدة هتتحمل) بدل شاشة الخطأ — والعلامة في
    // sessionStorage بتمنع loop لو التحديث نفسه فشل
    if (Platform.OS === 'web' && isChunkLoadError(error)) {
      try {
        if (
          typeof window !== 'undefined' &&
          window.sessionStorage?.getItem('darklink:chunk-reload') !== '1'
        ) {
          window.sessionStorage.setItem('darklink:chunk-reload', '1');
          window.location.reload();
        }
      } catch {
        // التخزين مش متاح — اعرض شاشة الخطأ عادي
      }
    }
  }

  retry = () => {
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  render() {
    const { colors } = this.props;
    const styles = makeStyles(colors);
    if (this.state.error) {
      return (
        <View style={styles.wrap}>
          <Text style={styles.title}>{i18n.t('misc.appErrorTitle')}</Text>
          <Text style={styles.hint}>{i18n.t('misc.appErrorBody')}</Text>
          <NeonButton title={i18n.t('common.retry')} onPress={this.retry} />
        </View>
      );
    }
    return (
      <React.Fragment key={this.state.attempt}>
        {this.props.children}
      </React.Fragment>
    );
  }
}

export function ErrorBoundary({ children }: Props) {
  const { colors } = useTheme();
  return <ErrorBoundaryInner colors={colors}>{children}</ErrorBoundaryInner>;
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      flex: 1,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xl,
      gap: spacing.md,
    },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.xl,
      fontWeight: fonts.weights.bold,
      textAlign: 'center',
    },
    hint: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      lineHeight: 22,
      textAlign: 'center',
    },
  });
