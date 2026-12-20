import React from 'react';
import { View } from 'react-native';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';

/** برواز الستوري الهادي: حلقة بلون تمييز الثيم رفيعة للمشاهَد لأ، ورمادية
 *  رفيعة للمشاهَد — بلا توهج ولا هالة. القطر الخارجي ثابت
 *  (= size) في الحالتين عشان الصف ميتزحزحش. */

const RING_WIDTH = 2.5;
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
  /** true = كل ستوريهات الشخص دي اتشافت → رمادي؛ false = فيه غير مشاهَد → لون الثيم */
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
