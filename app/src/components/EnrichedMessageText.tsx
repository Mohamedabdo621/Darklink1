import React, { useMemo } from 'react';
import { Linking, Text, type TextStyle } from 'react-native';
import { EnrichedText } from 'react-native-enriched-html';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { appAlert } from '../lib/dialog';
import { runOnce } from '../lib/guards/actionGuard';
import { findByUsername } from '../services/timeline';
import { useTheme } from '../contexts/ThemeContext';

/**
 * نص رسالة غني (EnrichedText الأصلي) للروابط والمنشن والهاشتاج بس.
 * الرسالة العادية تفضل Text خفيف — المكوّن الأصلي ما يتركبش إلا
 * لما يكون فيه رابط/منشن/هاشتاج فعلًا، عشان قائمة الشات ما تتقلش.
 * النص الخام بيتهرّب HTML الأول (المكتبة ما بتعقمش على الموبايل)
 * فمفيش حقن من رسالة حد تاني، والروابط http(s) بس.
 */
const TOKEN_RE = /(https?:\/\/[^\s]+|@[^\s@#]+|#[^\s@#]+)/g;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toHtml(text: string): string {
  const parts = text.split(TOKEN_RE);
  const html = parts
    .map((part) => {
      if (!part) return '';
      if (/^https?:\/\//i.test(part)) {
        const clean = part.replace(/[),.;!?]+$/, '');
        const tail = part.slice(clean.length);
        return `<a href="${escapeHtml(clean)}">${escapeHtml(clean)}</a>${escapeHtml(tail)}`;
      }
      if ((part.startsWith('@') || part.startsWith('#')) && part.length > 1) {
        const clean = part.replace(/[),.;!?]+$/, '');
        const tail = part.slice(clean.length);
        return `<mention indicator="${clean[0]}">${escapeHtml(clean)}</mention>${escapeHtml(tail)}`;
      }
      return escapeHtml(part);
    })
    .join('')
    .replace(/\n/g, '<br>');
  return `<p>${html}</p>`;
}

export function hasRichTokens(text: string | null | undefined): boolean {
  if (!text) return false;
  return /https?:\/\/|@[^\s@#]|#[^\s@#]/.test(text);
}

export function EnrichedMessageText({
  text,
  style,
  linkColor,
}: {
  text: string;
  style: TextStyle;
  linkColor: string;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const html = useMemo(() => toHtml(text), [text]);

  if (!hasRichTokens(text)) return <Text style={style}>{text}</Text>;

  const openMention = (name: string) =>
    runOnce(`mention-${name.toLowerCase()}`, async () => {
      let u: Awaited<ReturnType<typeof findByUsername>>;
      try {
        u = await findByUsername(name);
      } catch {
        appAlert(t('common.error'), t('misc.mentionOpenFailed'));
        return;
      }
      if (u) {
        router.push({ pathname: '/user/[id]', params: { id: u.public_code ?? u.id } });
      } else {
        appAlert(t('common.error'), t('timeline.userNotFound'));
      }
    });

  return (
    <EnrichedText
      style={style}
      htmlStyle={{
        a: { color: linkColor, textDecorationLine: 'underline', pressColor: colors.primaryBright },
        mention: {
          '@': { color: linkColor, pressColor: colors.primaryBright },
          '#': { color: linkColor, pressColor: colors.primaryBright },
        },
      }}
      onLinkPress={({ url }) => {
        if (/^https?:\/\//i.test(url)) Linking.openURL(url).catch(() => {});
      }}
      onMentionPress={({ text: mentionText, indicator }) => {
        const name = mentionText.replace(/^[@#]/, '').trim();
        if (!name) return;
        if (indicator === '#') {
          router.navigate({ pathname: '/(tabs)/timeline', params: { tag: name } });
        } else {
          void openMention(name);
        }
      }}>
      {html}
    </EnrichedText>
  );
}
