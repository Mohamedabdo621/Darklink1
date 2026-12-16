import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useTheme } from '../contexts/ThemeContext';

/**
 * قوائم وأوراق ناعمة في كل التطبيق (قرار Alex 2026-12-16):
 * أي قائمة بتفتح بتطلع بنابض هادي والخلفية بتتعتّم تدريجيًا،
 * وأي قفل — لمس بره، سحب لتحت، اختيار، زر رجوع — بينزّلها
 * لتحت بسلاسة لحد ما تختفي. مفيش قفل مرة واحدة أبدًا.
 *
 * المكوّن بيحتفظ بنفسه مركّبًا أثناء القفل حتى لو الأب خلّى
 * visible=false فورًا، وبيحتفظ بآخر محتوى عشان ما يختفيش
 * فجأة وهو نازل.
 */

/** مدد موحّدة لكل القوائم — أنعم من الافتراضي، بلا بطء مزعج */
export const SMOOTH = {
  backdropIn: 340,
  backdropOut: 300,
  sheetOut: 340,
  dialogIn: 320,
  dialogOut: 280,
  spring: { damping: 30, stiffness: 235, mass: 1.05 },
  returnSpring: { damping: 28, stiffness: 260, mass: 1 },
} as const;

const SHEET_TRAVEL = 640;

function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduce(v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * ورقة سفلية ناعمة: فتح بنابض، قفل منزلق لتحت دايمًا، سحب لتحت
 * بيتبع الصباع ١:١ والتعتيم بيخف معاه، السحب الصغير بيرجعها
 * بنابض، والكبير أو الخبطة السريعة بيقفلها وهي نازلة.
 * السحب لفوق فيه مقاومة مطاطية.
 */
export function SmoothSheet({
  visible,
  onClose,
  children,
  sheetStyle,
  backdropColor,
  dragToClose = true,
  /** السحب من المقبض/العنوان بس — للأوراق اللي فيها قائمة بتتمرر */
  dragHandleOnly = false,
  keyboardAvoiding = false,
  /** بلا مقبض مرسوم (المحتوى بيرسم مقبضه بنفسه) */
  hideHandle = false,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
  backdropColor?: string;
  dragToClose?: boolean;
  dragHandleOnly?: boolean;
  keyboardAvoiding?: boolean;
  hideHandle?: boolean;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [sheetY] = useState(() => new Animated.Value(SHEET_TRAVEL));
  const [backdrop] = useState(() => new Animated.Value(0));
  const heightRef = useRef(320);
  const closingRef = useRef(false);
  const visibleRef = useRef(visible);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    visibleRef.current = visible;
    onCloseRef.current = onClose;
  }, [visible, onClose]);
  // آخر محتوى وهو مفتوح — يفضل ظاهر وهو نازل حتى لو الأب صفّر حالته
  const [lastChildren, setLastChildren] = useState<React.ReactNode>(children);
  if (visible && children !== lastChildren) setLastChildren(children);
  if (visible && !mounted) setMounted(true);
  if (!visible && mounted && reduceMotion) setMounted(false);

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      if (reduceMotion) {
        sheetY.setValue(0);
        backdrop.setValue(1);
        return;
      }
      sheetY.setValue(SHEET_TRAVEL);
      backdrop.setValue(0);
      Animated.parallel([
        Animated.timing(backdrop, {
          toValue: 1,
          duration: SMOOTH.backdropIn,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(sheetY, {
          toValue: 0,
          useNativeDriver: true,
          ...SMOOTH.spring,
        }),
      ]).start();
    } else if (mounted) {
      // القفل دايمًا منزلق لتحت بسلاسة — حتى لو الأب قفل فجأة
      closingRef.current = true;
      if (reduceMotion) return;
      Animated.parallel([
        Animated.timing(backdrop, {
          toValue: 0,
          duration: SMOOTH.backdropOut,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(sheetY, {
          toValue: Math.max(SHEET_TRAVEL, heightRef.current + 60),
          duration: SMOOTH.sheetOut,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished && !visibleRef.current) setMounted(false);
      });
    }
    // mounted مقصود بره الاعتماديات: الحركة بتتفعّل بتغيّر visible بس
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduceMotion, sheetY, backdrop]);

  const requestClose = () => {
    if (closingRef.current) return;
    onCloseRef.current();
  };

  // كولباكات السحب بتتنفذ عند اللمس مش أثناء الريندر
  /* eslint-disable react-hooks/refs */
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) =>
        Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4,
      onPanResponderMove: (_e, g) => {
        if (g.dy >= 0) {
          sheetY.setValue(g.dy);
          const h = Math.max(1, heightRef.current);
          backdrop.setValue(Math.max(0, 1 - g.dy / h));
        } else {
          // مقاومة مطاطية لفوق
          sheetY.setValue(g.dy * 0.32);
        }
      },
      onPanResponderRelease: (_e, g) => {
        const h = Math.max(1, heightRef.current);
        if (g.dy > h * 0.32 || g.vy > 0.55) {
          // تكملة النزول من مكان الصباع — بلا قفزة
          closingRef.current = true;
          Animated.parallel([
            Animated.timing(backdrop, {
              toValue: 0,
              duration: SMOOTH.backdropOut,
              easing: Easing.inOut(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(sheetY, {
              toValue: Math.max(SHEET_TRAVEL, h + 60),
              duration: SMOOTH.sheetOut,
              easing: Easing.inOut(Easing.cubic),
              useNativeDriver: true,
            }),
          ]).start(() => {
            if (!visibleRef.current) setMounted(false);
          });
          onCloseRef.current();
        } else {
          Animated.parallel([
            Animated.timing(backdrop, {
              toValue: 1,
              duration: 240,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.spring(sheetY, {
              toValue: 0,
              useNativeDriver: true,
              ...SMOOTH.returnSpring,
            }),
          ]).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.parallel([
          Animated.timing(backdrop, { toValue: 1, duration: 200, useNativeDriver: true }),
          Animated.spring(sheetY, {
            toValue: 0,
            useNativeDriver: true,
            ...SMOOTH.returnSpring,
          }),
        ]).start();
      },
    }),
  );
  /* eslint-enable react-hooks/refs */

  if (!mounted) return null;

  const sheet = (
    <Animated.View
      onLayout={(e) => {
        heightRef.current = e.nativeEvent.layout.height;
      }}
      style={[
        styles.sheetBase,
        { backgroundColor: colors.sheet },
        sheetStyle,
        { transform: [{ translateY: sheetY }] },
      ]}
      {...(dragToClose && !dragHandleOnly ? pan.panHandlers : {})}>
      {hideHandle ? null : (
        <View
          style={styles.handleZone}
          {...(dragToClose && dragHandleOnly ? pan.panHandlers : {})}>
          <View style={[styles.handle, { backgroundColor: colors.sheetHandle }]} />
        </View>
      )}
      {visible ? children : lastChildren}
    </Animated.View>
  );

  const body = (
    <View style={styles.root}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: backdropColor ?? colors.backdrop, opacity: backdrop },
        ]}
      />
      <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} />
      {sheet}
    </View>
  );

  return (
    <Modal transparent visible animationType="none" onRequestClose={requestClose}>
      {keyboardAvoiding ? (
        <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </Modal>
  );
}

/**
 * نافذة وسطية ناعمة (تأكيدات/تنبيهات): بتكبر من 0.94 وتتلاشى
 * داخلة، وبتقفل بنفس النعومة — مفيش اختفاء فجأة.
 */
export function SmoothDialog({
  visible,
  onClose,
  children,
  cardStyle,
  backdropColor,
  dismissOnBackdrop = true,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  cardStyle?: StyleProp<ViewStyle>;
  backdropColor?: string;
  dismissOnBackdrop?: boolean;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [anim] = useState(() => new Animated.Value(0));
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const [lastChildren, setLastChildren] = useState<React.ReactNode>(children);
  if (visible && children !== lastChildren) setLastChildren(children);
  if (visible && !mounted) setMounted(true);
  if (!visible && mounted && reduceMotion) setMounted(false);

  useEffect(() => {
    if (visible) {
      if (reduceMotion) {
        anim.setValue(1);
        return;
      }
      anim.setValue(0);
      Animated.timing(anim, {
        toValue: 1,
        duration: SMOOTH.dialogIn,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else if (mounted) {
      if (reduceMotion) return;
      Animated.timing(anim, {
        toValue: 0,
        duration: SMOOTH.dialogOut,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && !visibleRef.current) setMounted(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduceMotion, anim]);

  if (!mounted) return null;

  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [14, 0] });

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
        <View style={[styles.root, styles.dialogRoot]}>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: backdropColor ?? colors.backdrop, opacity: anim },
            ]}
          />
          {dismissOnBackdrop ? (
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          ) : null}
          <Animated.View
            style={[
              styles.dialogCard,
              { backgroundColor: colors.sheet },
              cardStyle,
              { opacity: anim, transform: [{ scale }, { translateY }] },
            ]}>
            {visible ? children : lastChildren}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** صف قائمة بيظهر ورا اللي قبله بتأخير خفيف — نفس إحساس النموذج */
export function SmoothStaggerItem({
  index,
  children,
  style,
}: {
  index: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduceMotion = useReduceMotion();
  const [anim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    const a = Animated.timing(anim, {
      toValue: 1,
      duration: 300,
      delay: 40 + index * 35,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [anim, index, reduceMotion]);
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });
  return (
    <Animated.View style={[style, { opacity: anim, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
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
  dialogRoot: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sheetBase: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 28,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    maxHeight: '88%',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 28,
    elevation: 12,
  },
  handleZone: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 8,
  },
  handle: {
    width: 44,
    height: 5,
    borderRadius: 999,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 28,
    elevation: 12,
  },
});
