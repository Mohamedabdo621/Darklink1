// اختبار منطق تقدّم الـ pager الأصلي (2026-12-27)
// تشغيل: node --test scripts/tab-pager-direction.test.mjs
// بيختبر المنطق النقي في src/lib/tabPagerDirection.ts — الـ
// worklet في TabPager.native.tsx مرآة inline لنفس الحساب
// (ممنوع استدعاء دوال JS عادية من جوه worklet)، فالاختبار ده
// بيغطي قاعدة التحويل، مش تنفيذ الـ worklet نفسه على جهاز.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampPagerPage,
  nearestPagerPage,
  pagerProgressFromScroll,
  settledPagerPage,
} from '../src/lib/tabs/tabPagerDirection.ts';

test('أندرويد عربي/إنجليزي: position+offset منطقي زي ما هو', () => {
  assert.equal(pagerProgressFromScroll(0, 0, 4, false), 0);
  assert.equal(pagerProgressFromScroll(0, 0.5, 4, false), 0.5);
  assert.equal(pagerProgressFromScroll(1, 0.25, 4, false), 1.25);
  assert.equal(pagerProgressFromScroll(2, 0.75, 4, false), 2.75);
  assert.equal(pagerProgressFromScroll(3, 0, 4, false), 3);
});

test('iOS عربي: position من الشمال فيزيائيًا فيتعكس لترتيب القراءة', () => {
  // الرئيسية (0) على اليمين = آخر موضع من الشمال
  assert.equal(pagerProgressFromScroll(3, 0, 4, true), 0);
  // في النص بين الرئيسية والمحادثات
  assert.equal(pagerProgressFromScroll(2, 0.5, 4, true), 0.5);
  assert.equal(pagerProgressFromScroll(1, 0.25, 4, true), 1.75);
  // البروفايل (3) على الشمال = أول موضع من الشمال
  assert.equal(pagerProgressFromScroll(0, 0, 4, true), 3);
});

test('القصّ عند الطرفين: overscroll ما يهربش بالكبسولة', () => {
  assert.equal(pagerProgressFromScroll(0, -0.4, 4, false), 0);
  assert.equal(pagerProgressFromScroll(3, 0.4, 4, false), 3);
  assert.equal(pagerProgressFromScroll(3, 0.4, 4, true), 0);
  assert.equal(pagerProgressFromScroll(0, -0.4, 4, true), 3);
  assert.equal(pagerProgressFromScroll(0, 0, 0, false), 0);
});

test('أقرب صفحة أثناء السحب', () => {
  assert.equal(nearestPagerPage(0.4, 4), 0);
  assert.equal(nearestPagerPage(0.6, 4), 1);
  assert.equal(nearestPagerPage(2.5, 4), 3);
  assert.equal(nearestPagerPage(-1, 4), 0);
  assert.equal(nearestPagerPage(9, 4), 3);
});

test('الاستقرار بالظبط بس يفتح بوابة الفيديو', () => {
  assert.equal(settledPagerPage(0, 4), 0);
  assert.equal(settledPagerPage(2, 4), 2);
  assert.equal(settledPagerPage(2.0005, 4), 2);
  assert.equal(settledPagerPage(0.5, 4), null);
  assert.equal(settledPagerPage(1.02, 4), null);
  assert.equal(settledPagerPage(2.98, 4), null);
});

test('قصّ رقم الصفحة للتنقّل البرمجي', () => {
  assert.equal(clampPagerPage(-1, 4), 0);
  assert.equal(clampPagerPage(0, 4), 0);
  assert.equal(clampPagerPage(3, 4), 3);
  assert.equal(clampPagerPage(7, 4), 3);
  assert.equal(clampPagerPage(1.6, 4), 2);
});
