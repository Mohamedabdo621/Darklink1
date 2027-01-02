// محاكاة دوسة أيقونة الرئيسية (2026-12-27)
// تشغيل: node --test scripts/home-tab-press.test.mjs
// بيختبر قرار «اطلع فوق وحدّث» النقي في src/lib/homeTabPress.ts:
// دوسة وانت مستقر في الرئيسية بس هي اللي تطلب، وجاي من تبويب
// تاني أو أثناء انزلاق/سحبة أو تحت شاشة فوق التبويبات لا.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  requestHomeTabScrollRefresh,
  shouldScrollRefreshHome,
  subscribeHomeTabScrollRefresh,
} from '../src/lib/tabs/homeTabPress.ts';

const settledHome = {
  pressedIndex: 0,
  pathnameIndex: 0,
  currentPage: 0,
  hasPending: false,
  usePager: true,
};

test('دوسة وانت مستقر في الرئيسية: اطلع فوق وحدّث', () => {
  assert.equal(shouldScrollRefreshHome(settledHome), true);
});

test('جاي من المحادثات للرئيسية: تنقّل عادي بلا تحديث ولا طلوع', () => {
  assert.equal(
    shouldScrollRefreshHome({
      ...settledHome,
      pathnameIndex: 1,
      currentPage: 1,
    }),
    false,
  );
});

test('دوسة رجوع أثناء انزلاق لتبويب تاني: لا تحديث', () => {
  // المسار لسه على الرئيسية لكن نية الانزلاق للمحادثات معلّقة
  assert.equal(
    shouldScrollRefreshHome({
      ...settledHome,
      currentPage: 1,
      hasPending: true,
    }),
    false,
  );
  // سحبة يدوية معلّقة والصفحة المأمور بيها لسه الرئيسية
  assert.equal(
    shouldScrollRefreshHome({ ...settledHome, hasPending: true }),
    false,
  );
});

test('تحت شاشة فوق التبويبات أو دوسة تبويب تاني: لا تحديث', () => {
  assert.equal(
    shouldScrollRefreshHome({ ...settledHome, pathnameIndex: -1 }),
    false,
  );
  assert.equal(
    shouldScrollRefreshHome({ ...settledHome, pressedIndex: 1 }),
    false,
  );
});

test('الويب بلا pager: المسار على الرئيسية يكفي، وغيره لا', () => {
  assert.equal(
    shouldScrollRefreshHome({
      pressedIndex: 0,
      pathnameIndex: 0,
      currentPage: 3,
      hasPending: true,
      usePager: false,
    }),
    true,
  );
  assert.equal(
    shouldScrollRefreshHome({
      pressedIndex: 0,
      pathnameIndex: 2,
      currentPage: 0,
      hasPending: false,
      usePager: false,
    }),
    false,
  );
});

test('الطلب بيوصل للمشترك برقم تسلسل، وإلغاء الاشتراك بيوقفه', () => {
  const received = [];
  const unsubscribe = subscribeHomeTabScrollRefresh((seq) =>
    received.push(seq),
  );
  const first = requestHomeTabScrollRefresh();
  const second = requestHomeTabScrollRefresh();
  assert.deepEqual(received, [first, second]);
  assert.equal(second, first + 1);
  unsubscribe();
  requestHomeTabScrollRefresh();
  assert.deepEqual(received, [first, second]);
});
