// اختبارات الخمسة المعتمدين + الأداء — بتكبر مع كل خطوة.
// تشغيل: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  coalesceAction,
  parseOfflineQueue,
} from '../src/lib/system/offlineQueueCore.ts';

const act = (over = {}) => ({
  kind: 'like', target: 'p1', desired: true, baseline: false,
  accountId: 'u1', at: 1, tries: 0, ...over,
});

test('طابور أوفلاين: لايك ثم إلغاء أوفلاين = صفر أفعال', () => {
  let q = coalesceAction([], act());
  assert.equal(q.length, 1);
  q = coalesceAction(q, act({ desired: false }));
  assert.equal(q.length, 0);
});

test('طابور أوفلاين: التصويت يحتفظ بآخر اختيار بس', () => {
  let q = coalesceAction([], act({ kind: 'vote', desired: 0, baseline: null }));
  q = coalesceAction(q, act({ kind: 'vote', desired: 2, baseline: 0 }));
  assert.equal(q.length, 1);
  assert.equal(q[0].desired, 2);
  assert.equal(q[0].baseline, null);
});

test('طابور أوفلاين: حسابات مختلفة ما بتندمجش، والفاسد بيترمي', () => {
  let q = coalesceAction([], act());
  q = coalesceAction(q, act({ accountId: 'u2' }));
  assert.equal(q.length, 2);
  assert.deepEqual(parseOfflineQueue('not json'), []);
  assert.deepEqual(parseOfflineQueue('[{"kind":"hack"}]'), []);
  assert.equal(parseOfflineQueue(JSON.stringify([act()])).length, 1);
});

import {
  parsePost,
  parsePosts,
  parseToggleResult,
} from '../src/lib/system/schemas.ts';

test('Zod: رد تبديل فاسد يرجع ok:false بدل ما يوقّع الواجهة', () => {
  assert.deepEqual(parseToggleResult(null), { ok: false });
  assert.deepEqual(parseToggleResult('nope'), { ok: false });
  const ok = parseToggleResult({ ok: true, liked: true, likes: '12', extra: 1 });
  assert.equal(ok.liked, true);
  assert.equal(ok.likes, 12);
  assert.equal(ok.extra, 1);
});

test('Zod: بوست فاسد يترمي والباقي يكمل بقيم آمنة', () => {
  const good = { id: 'p1', author_id: 'u1', likes_count: '5' };
  assert.equal(parsePost(good).likes_count, 5);
  assert.equal(parsePost(good).body, '');
  assert.equal(parsePost({ author_id: 'u1' }), null);
  assert.equal(parsePosts([good, null, 42, { id: 'p2', author_id: 'u2' }]).length, 2);
  assert.deepEqual(parsePosts('nope'), []);
});

import {
  consentAllows,
  isAllowedEvent,
  sanitizeProps,
} from '../src/lib/system/analyticsCore.ts';

test('PostHog خصوصية: موافقة صريحة وأحداث مسموحة بس', () => {
  assert.equal(consentAllows('yes'), true);
  assert.equal(consentAllows(null), false);
  assert.equal(consentAllows('no'), false);
  assert.equal(isAllowedEvent('app_open'), true);
  assert.equal(isAllowedEvent('message_sent'), false);
});

test('PostHog خصوصية: الخصائص الحساسة بتترمي', () => {
  const clean = sanitizeProps({
    tab: 'home', userId: 'u1', email: 'a@b.c', body: 'secret',
    count: 3, nested: { x: 1 },
  });
  assert.deepEqual(clean, { tab: 'home', count: 3 });
});

import { readFileSync } from 'node:fs';

test('OTA: إعدادات التحديث والقنوات موجودة ومتسقة', () => {
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  assert.match(app.expo.updates.url, /^https:\/\/u\.expo\.dev\//);
  assert.equal(app.expo.runtimeVersion.policy, 'fingerprint');
  const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
  assert.equal(eas.build.preview.channel, 'preview');
  assert.equal(eas.build.production.channel, 'production');
});

import { IMAGE_SIZES } from '../src/lib/media/imageSizes.ts';

test('مقاسات الصور: على قد العرض وبجودة WebP مدروسة', () => {
  for (const preset of Object.values(IMAGE_SIZES)) {
    assert.ok(preset.maxSide >= 512 && preset.maxSide <= 1920);
    assert.ok(preset.quality >= 0.8 && preset.quality <= 0.9);
  }
  assert.ok(IMAGE_SIZES.avatar.maxSide < IMAGE_SIZES.post.maxSide);
});
