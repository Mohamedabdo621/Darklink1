import React from 'react';
import { View } from 'react-native';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';

/** برواز الستوري (إعادة تصميم 2026-12-11): حلقة لافندر رفيعة مسطّحة
 *  للمشاهَد لأ، ورمادي باهت للمشاهَد — من غير توهج ولا هالة ولا تدرّج.
 *  القطر الخارجي ثابت (= size) في الحالتين عشان الصف ميتزحزحش. */
const RING_WIDTH = 2;
const RING_GAP = 3;

export function StoryRing({
  uri,
  name,
  size = 72,
  seen,
}: {
  uri?: string | null;
  name?: string | null;
  size?: number;
  /** true = كل ستوريهات الشخص دي اتشافت → رمادي باهت؛ false = فيه غير مشاهَد → لافندر */
  seen: boolean;
}) {
  const { colors } = useTheme();
  const color = seen ? colors.faint : colors.accent;
  const inner = size - 2 * (RING_WIDTH + RING_GAP);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: RING_WIDTH,
        borderColor: color,
        padding: RING_GAP,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Avatar uri={uri} name={name} size={inner} />
    </View>
  );
}
