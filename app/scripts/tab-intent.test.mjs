// محاكاة إصلاح التقليب التلقائي (2026-12-27)
// تشغيل: node --test scripts/tab-intent.test.mjs
// بيختبر المنسّق النقي في src/lib/tabIntent.ts — نفس المنطق
// اللي الـ layout بينفّذ أفعـاله على الـ pager والمسار.
// السيناريو الأساسي: 3 دوسات سريعة على 3 تبويبات، ومسارات
// الدوسات القديمة واستقراراتها الوسيطة بتوصل متأخرة بعد
// الدوسة الأخيرة — المطلوب آخر هدف فقط يتحقق، والمسار
// يتزامن مرة واحدة عند استقراره، ومفيش إعادة تقليب.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TabIntentCoordinator } from '../src/lib/tabIntent.ts';

const setPages = (actions) =>
  actions.filter((a) => a.type === 'setPage').map((a) => a.target);
const navigates = (actions) =>
  actions.filter((a) => a.type === 'navigate').map((a) => a.target);

test('3 دوسات سريعة ومسارات متأخرة: آخر هدف فقط، بلا إعادة تقليب', () => {
  const c = new TabIntentCoordinator(0);
  const all = [];
  const run = (actions) => {
    all.push(...actions);
    return actions;
  };

  // 3 دوسات سريعة ورا بعض، من غير ما أي استقرار أو مسار
  // يلحق يوصل بينهم (المسار لسه على الرئيسية طول الوقت)
  run(c.pressIn(1));
  run(c.pressOut(1));
  run(c.pressComplete(1));
  run(c.pressIn(2));
  run(c.pressOut(2));
  run(c.pressComplete(2));
  const lastPress = run(c.pressIn(3));
  run(c.pressOut(3));
  run(c.pressComplete(3));

  // كل دوسة حرّكت الـ pager لهدفها لحظة اللمس، وآخر نية هي 3
  assert.deepEqual(setPages(all), [1, 2, 3]);
  assert.equal(c.pendingTarget, 3);
  assert.equal(c.currentPage, 3);
  const lastSeq = lastPress.find((a) => a.type === 'setPage').seq;

  // مسارات الدوسات القديمة بتوصل متأخرة بالترتيب أثناء
  // النية الأخيرة المعلّقة: كلها بتترمي، صفر setPage لها
  for (const staleRoute of [1, 2]) {
    const actions = run(c.routeChanged(staleRoute));
    assert.deepEqual(setPages(actions), []);
    assert.deepEqual(navigates(actions), []);
    assert.equal(actions[0].type, 'dropRoute');
    assert.equal(actions[0].seq, lastSeq);
    assert.equal(c.snapshot().visualPage, 3);
  }

  // استقرارات وسيطة متأخرة على 1 و2: بتترمي، لا مسار
  // بيتحرك لها، والتأكيد الوحيد على الهدف الأخير 3 نفسه
  for (const intermediate of [1, 2]) {
    const actions = run(c.settle(intermediate, intermediate));
    assert.deepEqual(navigates(actions), []);
    assert.deepEqual(setPages(actions), [3]);
    assert.equal(c.pendingTarget, 3);
    assert.equal(c.currentPage, 3);
  }

  // الاستقرار النهائي على 3 والمسار لسه على الرئيسية:
  // مزامنة مسار واحدة بس، للهدف الأخير
  const finalSettle = run(c.settle(3, 0));
  assert.deepEqual(navigates(finalSettle), [3]);
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 3);

  // تقرير استقرار مكرر ووصول المسار النهائي: لا شيء تاني
  assert.deepEqual(run(c.settle(3, 0)), []);
  assert.deepEqual(run(c.routeChanged(3)), []);

  // حدث استقرار قديم متأخر على 2 بعد كل ده: بيترمي وبيتأكد
  // على 3، ومفيش تنقّل مسار بيرجع لـ 2
  const lateSettle = run(c.settle(2, 3));
  assert.deepEqual(navigates(lateSettle), []);
  assert.deepEqual(setPages(lateSettle), [3]);

  // الحصيلة: المسار اتزامن مرة واحدة في المحاكاة كلها، لـ 3
  assert.deepEqual(navigates(all), [3]);
});

test('صدى مسار قديم بعد الاستقرار وقبل وصول المسار النهائي بيترمي', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(1);
  c.pressComplete(1);
  c.pressIn(3);
  c.pressComplete(3);
  // استقرار نهائي والمسار لسه على 0: مزامنة واحدة لـ 3
  assert.deepEqual(navigates(c.settle(3, 0)), [3]);
  // صدى مسار الدوسة الملغية 1 بيوصل بعد الاستقرار: بيترمي
  // من غير setPage، والمسار بيتصلّح لـ 3 مرة
  const echo = c.routeChanged(1);
  assert.deepEqual(setPages(echo), []);
  assert.deepEqual(navigates(echo), [3]);
  assert.equal(c.currentPage, 3);
  // وصول المسار النهائي بيقفل باب الأهداف القديمة: تنقّل
  // خارجي حقيقي لـ 1 بعد كده بيتنفّذ عادي
  assert.deepEqual(c.routeChanged(3), []);
  assert.deepEqual(setPages(c.routeChanged(1)), [1]);
});

test('تراجع 50ms مربوط برقم النية: نية أحدث بتلغيه', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(1);
  const scheduled = c.pressOut(1);
  assert.equal(scheduled[0].type, 'scheduleFallback');
  assert.equal(scheduled[0].delayMs, 50);
  const staleSeq = scheduled[0].seq;
  // دوسة أحدث قبل ما الـ 50ms يعدّوا
  c.pressIn(2);
  c.pressComplete(2);
  // التراجع القديم بيتنفّذ متأخرًا: بيترمي، مفيش رجوع لـ 0
  assert.deepEqual(c.fallbackFired(staleSeq), []);
  assert.equal(c.pendingTarget, 2);
  assert.deepEqual(navigates(c.settle(2, 0)), [2]);
});

test('انزلاق الإصبع بره الزر: التراجع بيرجع لصفحة الانطلاق بلا مسار', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(2);
  const scheduled = c.pressOut(2);
  // صدى مسار الهدف أثناء نية التراجع المعلّقة بيترمي
  const revert = c.fallbackFired(scheduled[0].seq);
  assert.deepEqual(setPages(revert), [0]);
  assert.deepEqual(setPages(c.routeChanged(2)), []);
  // استقرار الرجوع والمسار أصلًا على 0: صفر مزامنة مسار
  assert.deepEqual(c.settle(0, 0), []);
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 0);
});

test('دوسة مكتملة ما بتتراجعش، واكتمال دوسة قديمة بيترمي', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(1);
  const scheduled = c.pressOut(1);
  c.pressComplete(1);
  assert.deepEqual(c.fallbackFired(scheduled[0].seq), []);
  assert.equal(c.pendingTarget, 1);
  c.pressIn(2);
  // اكتمال متأخر للدوسة الملغية 1 ما بيقفلش تراجع ولا
  // بيغيّر النية الأخيرة
  assert.deepEqual(c.pressComplete(1), []);
  assert.equal(c.pendingTarget, 2);
});

test('سحبة يدوية بتلغي دوسة معلّقة ومسارها بيتزامن عند استقرارها', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(3);
  c.pressComplete(3);
  c.dragStart();
  assert.equal(c.pendingTarget, null);
  assert.equal(c.visualLockedTarget, null);
  // صدى مسار الدوسة الملغية أثناء السحبة بيترمي
  assert.deepEqual(setPages(c.routeChanged(3)), []);
  // الاستقرار على صفحة السحبة: مزامنة مسار واحدة لها
  assert.deepEqual(navigates(c.settle(1, 0)), [1]);
  assert.deepEqual(c.routeChanged(1), []);
  assert.equal(c.currentPage, 1);
});

test('تنقّل خارجي بلا نية معلّقة بيحرّك الـ pager مرة واحدة', () => {
  const c = new TabIntentCoordinator(0);
  assert.deepEqual(setPages(c.routeChanged(2)), [2]);
  assert.equal(c.pendingTarget, 2);
  // صدى مسار قديم أثناء انزلاق الخارجي بيترمي
  assert.deepEqual(setPages(c.routeChanged(1)), []);
  // الاستقرار والمسار أصلًا على الهدف: صفر مزامنة إضافية
  assert.deepEqual(c.settle(2, 2), []);
  assert.equal(c.hasPending, false);
});

test('استقرار تحت شاشة فوق التبويبات: المزامنة بتتأجل للرجوع', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(2);
  c.pressComplete(2);
  // الاستقرار والمسار على شاشة فوق التبويبات (‎-1): لا تنقّل
  // يسحب المستخدم من الشاشة اللي فوق
  assert.deepEqual(c.settle(2, -1), []);
  // الرجوع لمسار التبويب القديم: المسار يتلحق بالمستقرة
  assert.deepEqual(navigates(c.routeChanged(0)), [2]);
  assert.deepEqual(c.routeChanged(2), []);
});
