import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizePostReactions, withMyPostReaction } from '../src/lib/posts/postReactions.ts';

test('ملخص التفاعلات: عدّ وتفاعلي والغريب يترمي', () => {
  const s = summarizePostReactions([
    { emoji: '❤️', user_id: 'me' }, { emoji: '❤️', user_id: 'a' },
    { emoji: '😂', user_id: 'b' }, { emoji: '💣', user_id: 'c' },
  ], 'me');
  assert.deepEqual(s, [
    { emoji: '❤️', count: 2, mine: true },
    { emoji: '😂', count: 1, mine: false },
  ]);
});
test('تبديل تفاعلي فوري وإلغاؤه', () => {
  const s = [{ emoji: '❤️', count: 2, mine: true }];
  assert.deepEqual(withMyPostReaction(s, '🔥'), [
    { emoji: '❤️', count: 1, mine: false },
    { emoji: '🔥', count: 1, mine: true },
  ]);
  assert.deepEqual(withMyPostReaction(s, null), [{ emoji: '❤️', count: 1, mine: false }]);
});
