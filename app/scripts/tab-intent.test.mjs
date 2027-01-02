// محاكاة إصلاح التقليب التلقائي (2026-12-27)
// تشغيل: node --test scripts/tab-intent.test.mjs
// بيختبر المنسّق النقي في src/lib/tabIntent.ts — نفس المنطق
// اللي الـ layout بينفّذ أفعـاله على الـ pager والمسار.
// السيناريو الأساسي: 3 دوسات سريعة على 3 تبويبات، ومسارات
// الدوسات القديمة واستقراراتها الوسيطة بتوصل متأخرة بعد
// الدوسة الأخيرة — المطلوب آخر هدف فقط يتحقق، والمسار
// يتزامن مرة واحدة عند استقراره، ومفيش إعادة تقليب.
// وبيغطي كمان watchdog النية المعلّقة (حدث استقرار ضايع)،
// ودوسة إعادة تأكيد نفس الهدف، وتصنيف/تنفيذ مهلة شبكة
// Supabase العامة في src/lib/withTimeout.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TabIntentCoordinator,
  TAB_INTENT_WATCHDOG_MS,
} from '../src/lib/tabs/tabIntent.ts';
import {
  fetchWithTimeout,
  supabaseFetchTimeoutMs,
  SUPABASE_FETCH_TIMEOUT_MS,
  SUPABASE_FUNCTION_TIMEOUT_MS,
  SUPABASE_UPLOAD_TIMEOUT_MS,
} from '../src/lib/withTimeout.ts';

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

  // استقرارات وسيطة متأخرة على 1 و2: بتترمي بس، لا مسار
  // بيتحرك لها وبلا إعادة setPage للهدف (الأمر اتبعت أصلًا،
  // وإعادته بتعيد تشغيل الانزلاق من النص)
  for (const intermediate of [1, 2]) {
    const actions = run(c.settle(intermediate, intermediate));
    assert.deepEqual(navigates(actions), []);
    assert.deepEqual(setPages(actions), []);
    assert.equal(actions[0].type, 'dropSettle');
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
  // استقرار الرجوع والمسار أصلًا على 0: صفر مزامنة مسار،
  // والـ watchdog بيتلغي مع تصفية النية
  assert.deepEqual(c.settle(0, 0), [{ type: 'cancelWatchdog' }]);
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
  // الاستقرار والمسار أصلًا على الهدف: صفر مزامنة إضافية،
  // والـ watchdog بيتلغي مع تصفية النية
  assert.deepEqual(c.settle(2, 2), [{ type: 'cancelWatchdog' }]);
  assert.equal(c.hasPending, false);
});

test('استقرار تحت شاشة فوق التبويبات: المزامنة بتتأجل للرجوع', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(2);
  c.pressComplete(2);
  // الاستقرار والمسار على شاشة فوق التبويبات (‎-1): لا تنقّل
  // يسحب المستخدم من الشاشة اللي فوق، والـ watchdog بيتلغي
  assert.deepEqual(c.settle(2, -1), [{ type: 'cancelWatchdog' }]);
  // الرجوع لمسار التبويب القديم: المسار يتلحق بالمستقرة
  assert.deepEqual(navigates(c.routeChanged(0)), [2]);
  assert.deepEqual(c.routeChanged(2), []);
});

test('watchdog: حدث استقرار ضايع بيصفّي النية ويزامن المرئية مرة', () => {
  const c = new TabIntentCoordinator(0);
  const press = c.pressIn(2);
  c.pressComplete(2);
  // النية بهدف مسلّحة بـ watchdog مربوط برقم تسلسلها
  const watchdog = press.find((a) => a.type === 'scheduleWatchdog');
  assert.equal(watchdog.delayMs, TAB_INTENT_WATCHDOG_MS);
  assert.ok(watchdog.delayMs >= 700 && watchdog.delayMs <= 1000);
  // watchdog نية قديمة بيترمي والنية لسه معلّقة
  assert.deepEqual(c.watchdogFired(watchdog.seq + 99, 2, 0), []);
  assert.equal(c.hasPending, true);
  // المهلة خلصت والـ pager واقف على الهدف والمسار لسه على 0:
  // النية بتتصفّى والمسار بيتزامن للمرئية مرة واحدة
  const fired = c.watchdogFired(watchdog.seq, 2, 0);
  assert.deepEqual(navigates(fired), [2]);
  assert.deepEqual(setPages(fired), []);
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 2);
  assert.equal(c.snapshot().visualPage, 2);
  // تكرار الـ watchdog ووصول المسار النهائي: لا شيء تاني
  assert.deepEqual(c.watchdogFired(watchdog.seq, 2, 0), []);
  assert.deepEqual(c.routeChanged(2), []);
  // والتنقّل الخارجي رجع يشتغل عادي بعد التصفية
  assert.deepEqual(setPages(c.routeChanged(1)), [1]);
});

test('watchdog: مرئية غير الهدف بتتزامن، والوصول المتأخر بيتقبل مرة', () => {
  const c = new TabIntentCoordinator(0);
  const press = c.pressIn(3);
  c.pressComplete(3);
  const seq = press.find((a) => a.type === 'scheduleWatchdog').seq;
  // استقرار وسيط في النص: بيترمي بلا إعادة setPage
  const intermediate = c.settle(1, 0);
  assert.deepEqual(setPages(intermediate), []);
  assert.equal(intermediate[0].type, 'dropSettle');
  // الـ pager وقف على 1 والمهلة خلصت: 1 هي الحقيقة ومسارها
  // بيتزامن مرة واحدة بدل نية معلّقة على 3 للأبد
  const fired = c.watchdogFired(seq, 1, 0);
  assert.deepEqual(navigates(fired), [1]);
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 1);
  // الـ pager كمّل ووصل 3 متأخرًا: بيتقبل مرة وبيتزامن،
  // من غير setPage يرجّعه لـ 1
  const late = c.settle(3, 1);
  assert.deepEqual(navigates(late), [3]);
  assert.deepEqual(setPages(late), []);
  assert.equal(c.currentPage, 3);
  assert.deepEqual(c.settle(3, 3), []);
});

test('watchdog فوق التبويبات: التصفية بلا سحب من الشاشة اللي فوق', () => {
  const c = new TabIntentCoordinator(0);
  const press = c.pressIn(2);
  c.pressComplete(2);
  const seq = press.find((a) => a.type === 'scheduleWatchdog').seq;
  // شاشة فوق التبويبات مفتوحة (‎-1): النية بتتصفّى بس
  // المزامنة بتتأجل، زي الاستقرار العادي تحتها
  assert.deepEqual(navigates(c.watchdogFired(seq, 2, -1)), []);
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 2);
  // الرجوع لمسار تبويب قديم: المسار يتلحق بالمرئية مرة
  assert.deepEqual(navigates(c.routeChanged(0)), [2]);
  assert.deepEqual(c.routeChanged(2), []);
});

test('دوسة نفس الهدف المعلّق بتعيد تأكيد setPage والـ watchdog', () => {
  const c = new TabIntentCoordinator(0);
  const first = c.pressIn(2);
  c.pressComplete(2);
  const seq = first.find((a) => a.type === 'setPage').seq;
  // الـ pager لسه ما وصلش (مرئية 0): الدوسة التانية على نفس
  // الهدف مش «لا شيء» — setPage بيتعاد والـ watchdog بيتجدّد
  // بنفس رقم النية
  const reaffirm = c.pressIn(2, { visiblePage: 0, pathnameIndex: 0 });
  assert.deepEqual(setPages(reaffirm), [2]);
  const watchdog = reaffirm.find((a) => a.type === 'scheduleWatchdog');
  assert.equal(watchdog.seq, seq);
  assert.equal(watchdog.delayMs, TAB_INTENT_WATCHDOG_MS);
  assert.equal(c.pendingTarget, 2);
  // الدوسة التانية دوسة جديدة: انزلاقها بره الزر بيجدول
  // تراجع (اكتمال الدوسة الأولى ما بيقفلهوش)
  const scheduled = c.pressOut(2);
  assert.equal(scheduled[0].type, 'scheduleFallback');
  assert.equal(scheduled[0].seq, seq);
  c.pressComplete(2);
  // الـ pager وصل الهدف وحدث الاستقرار ضاع: دوسة تالتة على
  // نفس الهدف بتصفّي النية وتزامن المسار فورًا مرة واحدة
  const sync = c.pressIn(2, { visiblePage: 2, pathnameIndex: 0 });
  assert.deepEqual(navigates(sync), [2]);
  assert.deepEqual(setPages(sync), []);
  assert.ok(sync.some((a) => a.type === 'cancelWatchdog'));
  assert.equal(c.hasPending, false);
  assert.equal(c.currentPage, 2);
  assert.deepEqual(c.routeChanged(2), []);
});

test('دوسة الصفحة الحالية بتصلّح مسار مش متزامن مرة واحدة', () => {
  const c = new TabIntentCoordinator(2);
  // مسار متزامن أصلًا: لا شيء (طلوع الرئيسية/تحديثها عند
  // الـ layout على الدوسة المكتملة، مش هنا)
  assert.deepEqual(c.pressIn(2, { visiblePage: 2, pathnameIndex: 2 }), []);
  // مسار على تبويب تاني: الدوسة بتصلّحه من غير حركة pager
  const heal = c.pressIn(2, { visiblePage: 2, pathnameIndex: 0 });
  assert.deepEqual(navigates(heal), [2]);
  assert.deepEqual(setPages(heal), []);
  // فوق التبويبات: لا سحب منها، المزامنة بتتأجل للرجوع
  const c2 = new TabIntentCoordinator(2);
  assert.deepEqual(c2.pressIn(2, { visiblePage: 2, pathnameIndex: -1 }), []);
  assert.deepEqual(navigates(c2.routeChanged(0)), [2]);
});

test('سحبة يدوية بلا watchdog وبتلغي watchdog النية اللي لغتها', () => {
  const c = new TabIntentCoordinator(0);
  c.pressIn(3);
  c.pressComplete(3);
  // الإصبع مسك الصفحة: السحبة بتلغي watchdog الدوسة،
  // ومفيش watchdog لها (ممكن يمسكها أطول من المهلة)
  const drag = c.dragStart();
  assert.ok(drag.some((a) => a.type === 'cancelWatchdog'));
  assert.ok(!drag.some((a) => a.type === 'scheduleWatchdog'));
  // أي watchdog قديم بيترمي والسحبة لسه معلّقة لاستقرارها
  assert.deepEqual(c.watchdogFired(1, 1, 0), []);
  assert.equal(c.hasPending, true);
  assert.deepEqual(navigates(c.settle(1, 0)), [1]);
});

test('مهلة شبكة Supabase: تصنيف عادي/دوال/رفع ملف', () => {
  const base = 'https://example.supabase.co';
  // طلبات عادية: REST/Auth وبيانات Storage الوصفية
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/rest/v1/posts?select=*`),
    SUPABASE_FETCH_TIMEOUT_MS,
  );
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      body: '{}',
    }),
    SUPABASE_FETCH_TIMEOUT_MS,
  );
  // إنشاء signed URL / signed upload URL: بيانات وصفية بلا ملف
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/storage/v1/object/sign/avatars/a.jpg`, {
      method: 'POST',
      body: '{}',
    }),
    SUPABASE_FETCH_TIMEOUT_MS,
  );
  assert.equal(
    supabaseFetchTimeoutMs(
      `${base}/storage/v1/object/upload/sign/avatars/a.jpg`,
      { method: 'POST', body: '{}' },
    ),
    SUPABASE_FETCH_TIMEOUT_MS,
  );
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/storage/v1/object/avatars`, {
      method: 'DELETE',
      body: '{}',
    }),
    SUPABASE_FETCH_TIMEOUT_MS,
  );
  // Edge Functions: مهلة أطول (توليد رد AI)
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/functions/v1/darklink-ai-chat`, {
      method: 'POST',
      body: '{}',
    }),
    SUPABASE_FUNCTION_TIMEOUT_MS,
  );
  // رفع ملف فعلي: مهلة الرفع الطويلة ما تقطعش رفع كبير/بطيء
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/storage/v1/object/avatars/a.jpg`, {
      method: 'POST',
      body: new Uint8Array([1, 2, 3]),
    }),
    SUPABASE_UPLOAD_TIMEOUT_MS,
  );
  assert.equal(
    supabaseFetchTimeoutMs(
      `${base}/storage/v1/object/upload/sign/avatars/a.jpg?token=x`,
      { method: 'PUT', body: new Uint8Array([1]) },
    ),
    SUPABASE_UPLOAD_TIMEOUT_MS,
  );
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/storage/v1/upload/resumable`, {
      method: 'POST',
      body: '{}',
    }),
    SUPABASE_UPLOAD_TIMEOUT_MS,
  );
  // جسم ثنائي على أي مسار كتابة = رفع، حتى لو المسار جديد
  assert.equal(
    supabaseFetchTimeoutMs(`${base}/rest/v1/rpc/upload_blob`, {
      method: 'POST',
      body: new ArrayBuffer(8),
    }),
    SUPABASE_UPLOAD_TIMEOUT_MS,
  );
  assert.ok(SUPABASE_UPLOAD_TIMEOUT_MS > SUPABASE_FUNCTION_TIMEOUT_MS);
  assert.ok(SUPABASE_FUNCTION_TIMEOUT_MS > SUPABASE_FETCH_TIMEOUT_MS);
});

test('مهلة شبكة Supabase: إلغاء فعلي وإشارة المستدعي بتفضل شغالة', async () => {
  const hangingFetch = (input, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  // طلب واقف: بيتلغي بعد المهلة وبيرفض AbortError
  // (مش TimeoutError — عشان postgrest ما يعيدش المحاولة)
  const timed = fetchWithTimeout(hangingFetch, () => 10);
  await assert.rejects(timed('https://example.supabase.co/rest/v1/posts'), {
    name: 'AbortError',
  });
  // إلغاء المستدعي قبل المهلة بيلغي الطلب فورًا
  const caller = new AbortController();
  const pending = fetchWithTimeout(hangingFetch, () => 60_000)(
    'https://example.supabase.co/rest/v1/posts',
    { signal: caller.signal },
  );
  caller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  // إشارة ملغية أصلًا: الطلب بيعدّي زي ما هو للـ fetch الأصلي
  let seenInit;
  const passthrough = fetchWithTimeout(
    (input, init) => {
      seenInit = init;
      return Promise.reject(
        Object.assign(new Error('aborted'), { name: 'AbortError' }),
      );
    },
    () => 10,
  );
  await assert.rejects(
    passthrough('https://example.supabase.co/rest/v1/posts', {
      signal: caller.signal,
    }),
    { name: 'AbortError' },
  );
  assert.equal(seenInit.signal, caller.signal);
  // رد سريع بيعدّي عادي قبل المهلة
  const fast = fetchWithTimeout(
    () => Promise.resolve({ ok: true }),
    () => 60_000,
  );
  assert.deepEqual(await fast('https://example.supabase.co/rest/v1/posts'), {
    ok: true,
  });
});
