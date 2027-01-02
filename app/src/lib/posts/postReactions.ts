export const POST_REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'] as const;
export type PostReactionEmoji = (typeof POST_REACTIONS)[number];
export interface PostReactionSummary { emoji: string; count: number; mine: boolean }
export function summarizePostReactions(
  rows: { emoji: string; user_id: string }[],
  me: string,
): PostReactionSummary[] {
  const map = new Map<string, PostReactionSummary>();
  for (const r of rows) {
    if (!POST_REACTIONS.includes(r.emoji as PostReactionEmoji)) continue;
    const cur = map.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
    cur.count += 1;
    if (r.user_id === me) cur.mine = true;
    map.set(r.emoji, cur);
  }
  return POST_REACTIONS.filter((e) => map.has(e)).map((e) => map.get(e)!);
}
export function withMyPostReaction(
  cur: PostReactionSummary[],
  emoji: string | null,
): PostReactionSummary[] {
  const rows: { emoji: string; user_id: string }[] = [];
  for (const s of cur) {
    const others = s.count - (s.mine ? 1 : 0);
    for (let i = 0; i < others; i++) rows.push({ emoji: s.emoji, user_id: `o${i}` });
  }
  if (emoji) rows.push({ emoji, user_id: 'me' });
  return summarizePostReactions(rows, 'me');
}
