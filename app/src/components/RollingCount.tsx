// DARKLINK — عدّاد متدحرج هادي: الرقم بيعدّ بنعومة لقيمته
// الجديدة بدل ما يقفز، من غير أي حركة زايدة.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Text, type TextStyle } from 'react-native';

export function RollingCount({
  value,
  style,
}: {
  value: number;
  style?: TextStyle;
}) {
  const [display, setDisplay] = useState(value);
  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const fromRef = useRef(value);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value) {
      setDisplay(value);
      return;
    }
    const v = new Animated.Value(0);
    const id = v.addListener(({ value: p }) => {
      setDisplay(Math.round(from + (value - from) * p));
    });
    animRef.current?.stop();
    animRef.current = Animated.timing(v, {
      toValue: 1,
      duration: 420,
      useNativeDriver: false,
    });
    animRef.current.start(({ finished }) => {
      v.removeListener(id);
      if (finished) {
        fromRef.current = value;
        setDisplay(value);
      }
    });
    return () => {
      v.removeListener(id);
      animRef.current?.stop();
    };
  }, [value]);

  return <Text style={style}>{display}</Text>;
}
