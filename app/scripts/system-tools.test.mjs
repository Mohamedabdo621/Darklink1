import test from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';

test('أدوات النظام مضبوطة', () => {
  for (const f of ['knip.json', '.dependency-cruiser.cjs', '.jscpd.json', 'docs/SYSTEM-MAP.md', 'scripts/validate.mjs', 'scripts/check-system-tools.mjs'])
    assert.ok(existsSync(f), f);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const d of ['knip', 'dependency-cruiser', 'jscpd']) assert.ok(pkg.devDependencies[d], d);
  assert.equal(pkg.scripts.validate, 'node scripts/validate.mjs');
  const sql = readFileSync('../supabase/tests/database/0001_rls_and_grants.test.sql', 'utf8');
  assert.ok(sql.includes('plan(3)') && sql.includes('ROLLBACK'));
});
