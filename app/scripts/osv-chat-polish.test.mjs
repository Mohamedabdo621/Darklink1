// اختبارات فحص OSV ولمسات الشات (شاف/تفاعلات/بيكتب).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packagesFromLock, scanPackages, severityOf, summarizeVulns } from './osv-vulns.mjs';
import {
  messageStatus,
  reactionSummaryText,
  reactionTotal,
} from '../src/lib/chat/messageStatus.ts';

test('استخراج الحزم من package-lock من غير الجذر والتكرار', () => {
  const pkgs = packagesFromLock({
    packages: {
      '': { version: '1.2.0' },
      'node_modules/react': { version: '19.3.1' },
      'node_modules/@scope/pkg': { version: '1.0.0' },
      'node_modules/a/node_modules/react': { version: '19.3.1' },
      'node_modules/no-version': {},
    },
  });
  assert.deepEqual(pkgs, [
    { name: '@scope/pkg', version: '1.0.0' },
    { name: 'react', version: '19.3.1' },
  ]);
});

test('درجة خطورة OSV من التسمية أو CVSS', () => {
  assert.equal(severityOf({ database_specific: { severity: 'HIGH' } }), 'high');
  assert.equal(severityOf({ database_specific: { severity: 'medium' } }), 'moderate');
  assert.equal(severityOf({ severity: [{ score: '9.8' }] }), 'critical');
  assert.equal(severityOf({ severity: [{ score: 'CVSS:3.1/AV:N' }] }), 'moderate');
  assert.equal(severityOf({}), 'moderate');
});

test('تجميع الثغرات: الحرجة والعالية بس اللي توقف', () => {
  const { counts, bad } = summarizeVulns([
    { pkg: { name: 'a', version: '1' }, vuln: { id: 'GHSA-1', database_specific: { severity: 'critical' } } },
    { pkg: { name: 'a', version: '1' }, vuln: { id: 'GHSA-1', database_specific: { severity: 'critical' } } },
    { pkg: { name: 'b', version: '2' }, vuln: { id: 'GHSA-2', database_specific: { severity: 'low' } } },
  ]);
  assert.deepEqual(counts, { critical: 1, high: 0, moderate: 0, low: 1, total: 2 });
  assert.deepEqual(bad, ['a@1 (critical GHSA-1)']);
});

test('مسح OSV على دفعات بجلب تفاصيل الموجود بس', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push(url);
    if (url.endsWith('/querybatch')) {
      const body = JSON.parse(init.body);
      assert.equal(body.queries[0].package.ecosystem, 'npm');
      return {
        ok: true,
        json: async () => ({ results: [{ vulns: [{ id: 'GHSA-x' }] }, {}] }),
      };
    }
    return {
      ok: true,
      json: async () => ({ id: 'GHSA-x', database_specific: { severity: 'high' } }),
    };
  };
  const { counts, bad } = await scanPackages(
    [
      { name: 'a', version: '1' },
      { name: 'b', version: '2' },
    ],
    fakeFetch,
  );
  assert.equal(counts.high, 1);
  assert.deepEqual(bad, ['a@1 (high GHSA-x)']);
  assert.equal(calls.length, 2);
});

test('حالة الرسالة: اتبعتت/وصلت/اتشافت مع احترام إيصالات القراءة', () => {
  assert.equal(messageStatus({ delivered_at: null, read_at: null }, true), 'sent');
  assert.equal(messageStatus({ delivered_at: 't', read_at: null }, true), 'delivered');
  assert.equal(messageStatus({ delivered_at: 't', read_at: 't2' }, true), 'seen');
  // الإيصالات مقفولة: ما نكشفش القراءة حتى لو read_at موجود
  assert.equal(messageStatus({ delivered_at: 't', read_at: 't2' }, false), 'delivered');
});

test('ملخص التفاعلات: كل رمز بعدده والإجمالي', () => {
  const reactions = [
    { emoji: '❤️', count: 2, mine: true },
    { emoji: '😂', count: 1, mine: false },
  ];
  assert.equal(reactionTotal(reactions), 3);
  assert.equal(reactionSummaryText(reactions), '❤️ 2 · 😂 1');
  assert.equal(reactionSummaryText([{ emoji: '🔥', count: 1, mine: false }]), '🔥');
  assert.equal(reactionSummaryText([]), '');
});
