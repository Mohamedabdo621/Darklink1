import React from 'react';
import { View } from 'react-native';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';

/** برواز الستوري (زي واتساب): لافندر رفيع متوهج للمشاهَد لأ،
 *  ورصاصي رفيع من غير توهج للمشاهَد — ومن غير برواز أصلاً لو مفيش ستوري.
 *  القطر الخارجي ثابت (= size) في الحالتين عشان الصف ميتزحزحش.
 *  لون الغير-مشاهَد من لون التمييز النشط (primaryBright) عشان يحترم
 *  اختيار Calm Blue؛ الثابت STORY_RING_UNSEEN بيفضل اللافندر #a78bfa
 *  للاستخدامات التانية (أيقونة الصورة في صندوق النشر). */
export const STORY_RING_UNSEEN = '#a78bfa';
export const STORY_RING_SEEN = '#9ca3af';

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
  /** true = كل ستوريهات الشخص دي اتشافت → رصاصي؛ false = فيه غير مشاهَد → لافندر متوهج */
  seen: boolean;
}) {
  const { colors } = useTheme();
  const color = seen ? STORY_RING_SEEN : colors.primaryBright;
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
        // توهج نيون خفيف حوالين اللافندر (iOS: ظل ملوّن؛ أندرويد: elevation + هالة)
        ...(!seen
          ? {
              shadowColor: colors.primaryBright,
              shadowOpacity: 0.9,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 0 },
              elevation: 8,
            }
          : {}),
      }}>
      {!seen ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -6,
            left: -6,
            right: -6,
            bottom: -6,
            borderRadius: (size + 12) / 2,
            borderWidth: 2,
            borderColor: `${colors.primaryBright}59`,
          }}
        />
      ) : null}
      <Avatar uri={uri} name={name} size={inner} />
    </View>
  );
}
