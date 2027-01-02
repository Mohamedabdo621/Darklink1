// اختبارات الستة + الروابط: بناء الروابط وفهمها رايح جاي.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import {
  inviteDeepLink,
  inviteLink,
  parseDarklinkUrl,
  postDeepLink,
  postLink,
  profileLink,
  storyDeepLink,
  storyLink,
} from '../src/lib/links.ts';

test('الروابط العامة بأشكالها الصح', () => {
  assert.equal(postLink('abc'), 'https://darklinkeg.vercel.app/post/abc');
  assert.equal(profileLink('A-1'), 'https://darklinkeg.vercel.app/u/A-1');
  assert.equal(inviteLink('A-1'), 'https://darklinkeg.vercel.app/r/A-1');
  assert.equal(storyLink('u1', 's1'), 'https://darklinkeg.vercel.app/story/u1?s=s1');
});

test('فهم الروابط العامة وروابط التطبيق', () => {
  assert.deepEqual(parseDarklinkUrl(postLink('abc')), { kind: 'post', id: 'abc' });
  assert.deepEqual(parseDarklinkUrl(postDeepLink('abc')), { kind: 'post', id: 'abc' });
  assert.deepEqual(parseDarklinkUrl(profileLink('A-1')), { kind: 'profile', code: 'A-1' });
  assert.deepEqual(parseDarklinkUrl(inviteLink('A-1')), { kind: 'invite', code: 'A-1' });
  assert.deepEqual(parseDarklinkUrl(inviteDeepLink('A-1')), { kind: 'invite', code: 'A-1' });
  assert.deepEqual(parseDarklinkUrl(storyLink('u1', 's1')), {
    kind: 'story',
    userId: 'u1',
    storyId: 's1',
  });
  assert.deepEqual(parseDarklinkUrl(storyDeepLink('u1')), { kind: 'story', userId: 'u1', storyId: undefined });
});

test('روابط غريبة أو بايظة ترجع null', () => {
  assert.equal(parseDarklinkUrl('https://example.com/post/abc'), null);
  assert.equal(parseDarklinkUrl('مش رابط'), null);
  assert.equal(parseDarklinkUrl('https://darklinkeg.vercel.app/'), null);
});

test('أدوات الفحص والنسخ موجودة', () => {
  const root = new URL('../', import.meta.url);
  for (const f of [
    'scripts/check-secrets.mjs',
    'scripts/check-vulns.mjs',
    'scripts/check-i18n.mjs',
    'scripts/check-a11y.mjs',
    'scripts/check-size.mjs',
    'scripts/check-updates.mjs',
    'scripts/health-check.mjs',
    'scripts/backup-project.mjs',
    'scripts/restore-test.mjs',
  ])
    assert.ok(existsSync(new URL(f, root)), f);
});
