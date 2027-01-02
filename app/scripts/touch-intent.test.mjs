// اختبارات فهم نية اللمسة — src/lib/guards/touchIntent.ts
// تشغيل: node --test scripts/touch-intent.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyTouch } from '../src/lib/guards/touchIntent.ts';

test('لمس خاطف أقصر من 40ms = بالغلط، ما يفتحش', () => {
  assert.equal(classifyTouch({ durationMs: 10, dx: 0, dy: 0 }), 'accidental');
  assert.equal(classifyTouch({ durationMs: 39, dx: 2, dy: 1 }), 'accidental');
});

test('دوسة طبيعية سريعة = مقصودة من أول مرة', () => {
  assert.equal(classifyTouch({ durationMs: 40, dx: 0, dy: 0 }), 'intentional');
  assert.equal(classifyTouch({ durationMs: 120, dx: 3, dy: -4 }), 'intentional');
  assert.equal(classifyTouch({ durationMs: 499, dx: 12, dy: 12 }), 'intentional');
});

test('حركة أكتر من 12dp = تمرير يكسب ويلغي الفتح', () => {
  assert.equal(classifyTouch({ durationMs: 120, dx: 0, dy: 13 }), 'scroll');
  assert.equal(classifyTouch({ durationMs: 120, dx: -20, dy: 0 }), 'scroll');
  // حتى لو سريعة: سحبة خاطفة أثناء التمرير مش دوسة
  assert.equal(classifyTouch({ durationMs: 30, dx: 0, dy: 40 }), 'scroll');
});

test('500ms أو أكتر = ضغطة مطولة مش فتح', () => {
  assert.equal(classifyTouch({ durationMs: 500, dx: 0, dy: 0 }), 'long');
  assert.equal(classifyTouch({ durationMs: 900, dx: 1, dy: 1 }), 'long');
});
