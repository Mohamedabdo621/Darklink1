// اختبار منطق اتجاه سحبة تبويبات الـ pager (بند 2026-12-20/1)
// تشغيل: node --test scripts/tab-pager-direction.test.mjs
// بيختبر المنطق النقي في src/lib/tabPagerDirection.ts — الـ
// worklets في TabPager.native.tsx مرآة inline لنفس الحساب
// (ممنوع استدعاء دوال JS عادية من جوه worklet)، فالاختبار ده
// بيغطي القاعدة والثوابت، مش تنفيذ الـ worklet نفسه على جهاز.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decidePagerDirection,
  dragPagerProgress,
  settlePagerTarget,
} from '../src/lib/tabPagerDirection.ts';

test('ضغطة عادية وحركة صغيرة: pending، ما يتلمسش حاجة', () => {
  assert.equal(decidePagerDirection(0, 0), 'pending');
  assert.equal(decidePagerDirection(3, -2), 'pending');
  assert.equal(decidePagerDirection(23, 0), 'pending');
  assert.equal(decidePagerDirection(0, 23), 'pending');
});

test('سحبة أفقية مقصودة: |dx|≥24 و|dx|>1.73×|dy|', () => {
  assert.equal(decidePagerDirection(24, 0), 'horizontal');
  assert.equal(decidePagerDirection(-24, 0), 'horizontal');
  assert.equal(decidePagerDirection(24, 13), 'horizontal'); // 24 > 22.49
  assert.equal(decidePagerDirection(-40, -20), 'horizontal'); // 40 > 34.6
  assert.equal(decidePagerDirection(100, 57), 'horizontal'); // 100 > 98.61
});

test('تمرير عمودي بميلة جانبية: vertical، التبويب ما يتبدّلش', () => {
  assert.equal(decidePagerDirection(0, 24), 'vertical');
  assert.equal(decidePagerDirection(10, 40), 'vertical');
  assert.equal(decidePagerDirection(-12, -60), 'vertical');
  // وصل |dx| لـ24 بس النسبة ما اتحققتش: قفل عمودي مبكر
  assert.equal(decidePagerDirection(24, 14), 'vertical'); // 24 < 24.22
  assert.equal(decidePagerDirection(24, 24), 'vertical');
  assert.equal(decidePagerDirection(30, 30), 'vertical');
  assert.equal(decidePagerDirection(100, 58), 'vertical'); // 100 < 100.34
});

test('حد النسبة بالظبط مش أفقي (لازم أكبر قطعًا)', () => {
  // 34.6 = 1.73 × 20 — المساواة ما تعدّيش
  assert.equal(decidePagerDirection(34.6, 20), 'vertical');
  assert.equal(decidePagerDirection(34.61, 20), 'horizontal');
});

test('تقدّم السحب: عربي يمين يقدّم، إنجليزي شمال يقدّم', () => {
  // عرض 360، قفل عند 24: سحب كلي 204 = 180 فعّالة = نص صفحة
  assert.equal(dragPagerProgress(0, 204, 24, 360, true, 4), 0.5);
  assert.equal(dragPagerProgress(1, -204, -24, 360, false, 4), 1.5);
  // لحظة القفل نفسها التقدّم ما ينطّش
  assert.equal(dragPagerProgress(2, 24, 24, 360, true, 4), 2);
  assert.equal(dragPagerProgress(2, -24, -24, 360, false, 4), 2);
});

test('تقدّم السحب: مقاومة بعد الطرفين بدل قطع فجائي', () => {
  // من أول صفحة سحب عكسي 100 فعّالة: -100/360 × 0.35
  const beforeFirst = dragPagerProgress(0, -124, -24, 360, true, 4);
  assert.ok(Math.abs(beforeFirst - (-100 / 360) * 0.35) < 1e-9);
  const afterLast = dragPagerProgress(3, 124, 24, 360, true, 4);
  assert.ok(Math.abs(afterLast - (3 + (100 / 360) * 0.35)) < 1e-9);
  // عرض صفر (قبل أول layout) ما يحرّكش حاجة
  assert.equal(dragPagerProgress(1, 200, 24, 0, true, 4), 1);
});

test('الاستقرار: أقرب صفحة من غير فلينج', () => {
  assert.equal(settlePagerTarget(0.4, 0, 360, true, 4, 0), 0);
  assert.equal(settlePagerTarget(0.6, 0, 360, true, 4, 0), 1);
  assert.equal(settlePagerTarget(1.4, 100, 360, true, 4, 1), 1);
  assert.equal(settlePagerTarget(1.6, -100, 360, true, 4, 2), 2);
});

test('الاستقرار: فلينج سريع = صفحة في اتجاهه، نقلة واحدة بس', () => {
  // عربي: فلينج يمين من 0.1 يروح 1 رغم إنه أقرب لصفر
  assert.equal(settlePagerTarget(0.1, 800, 360, true, 4, 0), 1);
  // عربي: فلينج شمال من 0.9 يرجع صفر
  assert.equal(settlePagerTarget(0.9, -800, 360, true, 4, 1), 0);
  // إنجليزي معكوس
  assert.equal(settlePagerTarget(0.1, -800, 360, false, 4, 0), 1);
  assert.equal(settlePagerTarget(0.9, 800, 360, false, 4, 1), 0);
  // فلينج عند الطرف ما يطلعش بره
  assert.equal(settlePagerTarget(0, -800, 360, true, 4, 0), 0);
  assert.equal(settlePagerTarget(3, 800, 360, true, 4, 3), 3);
  // سرعة تحت العتبة مش فلينج
  assert.equal(settlePagerTarget(0.1, 499, 360, true, 4, 0), 0);
});
