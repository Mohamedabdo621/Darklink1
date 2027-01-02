// اختبارات تقوية النظام: منع تكرار، تدقيق، طابور، صحة، حدود، نسخ.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AuditBuffer, sanitizeAuditMeta } from '../src/lib/system/auditLog.ts';
import { buildManifest, verifyManifest } from '../src/lib/system/backupManifest.ts';
import { evaluateHealth } from '../src/lib/system/health.ts';
import { createIdempotencyKey, IdempotencyStore } from '../src/lib/system/idempotency.ts';
import { JobQueue, retryDelayMs } from '../src/lib/system/jobQueue.ts';
import { checkUsage } from '../src/lib/system/usageLimits.ts';

test('منع التكرار: نفس المفتاح ينفذ مرة واحدة', async () => {
  const store = new IdempotencyStore();
  let calls = 0;
  const fn = async () => { calls += 1; return calls; };
  assert.equal(await store.runOnce('k', fn), 1);
  assert.equal(await store.runOnce('k', fn), 1);
  assert.equal(calls, 1);
  assert.ok(createIdempotencyKey('like', 'x').startsWith('like:'));
});

test('منع التكرار: الفشل ما يتخزنش', async () => {
  const store = new IdempotencyStore();
  await assert.rejects(store.runOnce('k', async () => { throw new Error('x'); }));
  assert.equal(await store.runOnce('k', async () => 7), 7);
});

test('التدقيق: الأسرار والمحتوى يتحذفوا', () => {
  const meta = sanitizeAuditMeta({ password: 'p', body: 'hi', count: 3 });
  assert.deepEqual(meta, { count: 3 });
  const buf = new AuditBuffer(2);
  buf.record('a', 'u1'); buf.record('b', 'u1'); buf.record('c', 'u1');
  assert.equal(buf.size, 2);
  assert.equal(buf.drain().length, 2);
});

test('الطابور: ترتيب وأولوية ومنع تكرار وإعادة محاولة', async () => {
  const order = [];
  const q = new JobQueue(2);
  assert.equal(q.enqueue({ id: '1', kind: 'push', priority: 1, run: async () => order.push('low') }), true);
  assert.equal(q.enqueue({ id: '1', kind: 'push', priority: 9, run: async () => order.push('dup') }), false);
  q.enqueue({ id: '2', kind: 'push', priority: 5, run: async () => order.push('high') });
  let tries = 0;
  q.enqueue({ id: '3', kind: 'img', priority: 0, run: async () => { tries += 1; if (tries === 1) throw new Error('x'); } });
  const result = await q.processAll();
  assert.deepEqual(order, ['high', 'low']);
  assert.equal(result.done, 3);
  assert.equal(retryDelayMs(1), 1000);
  assert.equal(retryDelayMs(99), 30_000);
});

test('الصحة: تحذير بدري وخطر قبل السقف', () => {
  const ok = evaluateHealth({ dbUsedMb: 24, dbLimitMb: 500, connections: 22, connectionLimit: 60, realtimeConcurrent: 10 });
  assert.equal(ok.status, 'ok');
  const warn = evaluateHealth({ dbUsedMb: 400, dbLimitMb: 500, connections: 22, connectionLimit: 60, realtimeConcurrent: 160 });
  assert.equal(warn.status, 'warn');
  const crit = evaluateHealth({ dbUsedMb: 490, dbLimitMb: 500, connections: 59, connectionLimit: 60, realtimeConcurrent: 195 });
  assert.equal(crit.status, 'critical');
});

test('حدود الاستخدام: مراية حدود السيرفر', () => {
  assert.equal(checkUsage('storiesPerDay', 29).allowed, true);
  assert.equal(checkUsage('storiesPerDay', 30).allowed, false);
  assert.equal(checkUsage('novaPerDay', 0).remaining, 20);
});

test('النسخة الاحتياطية: أي تغيير يوقف الاسترجاع', () => {
  const files = { 'a.txt': 'hello', 'b.txt': 'world' };
  const manifest = buildManifest(files);
  assert.equal(verifyManifest(manifest, files).ok, true);
  assert.equal(verifyManifest(manifest, { 'a.txt': 'hello!' }).ok, false);
});

test('الإيقاف الطارئ: موصول بمفاتيح الميزات', () => {
  const src = readFileSync(new URL('../src/lib/system/killSwitch.ts', import.meta.url), 'utf8');
  assert.ok(src.includes('emergencyStop'));
  assert.ok(src.includes('isFeatureEnabled'));
});
