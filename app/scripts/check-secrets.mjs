// فحص تسرب الأسرار: يبلّغ عن المكان والنوع فقط، عمره ما يطبع القيمة.
// المفاتيح العامة المعلنة (EXPO_PUBLIC / publishable / anon) مش أسرار.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const siteRoot = join(root, '..', 'site');
const skipDirs = new Set(['node_modules', '.git', '.expo', 'dist', 'assets']);
const exts = /\.(ts|tsx|js|jsx|mjs|json|html|md|sql|ya?ml|toml)$/;

const patterns = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['service-role', /service[_-]?role[^\n]{0,40}[:=]\s*['"][^'"]{20,}['"]/i],
  ['aws-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{30,}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['jwt-secret-ish', /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/],
  ['password-assignment', /(?:password|passwd|secret)\s*[:=]\s*['"][^'"]{8,}['"]/i],
];
const allowLine = /EXPO_PUBLIC|publishable|anon[_-]?key|placeholder|example|process\.env|your[-_ ]/i;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name) || name.startsWith('.env')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (exts.test(name) && name !== 'package-lock.json') out.push(p);
  }
  return out;
}

const findings = [];
for (const base of [root, siteRoot]) {
  for (const file of walk(base)) {
    if (file.endsWith('check-secrets.mjs') || file.includes('/i18n/')) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (allowLine.test(line)) return;
      for (const [kind, re] of patterns) {
        if (re.test(line)) findings.push(`${relative(join(root, '..'), file)}:${i + 1} ${kind}`);
      }
    });
  }
}

if (findings.length) {
  console.error(`أسرار محتملة (${findings.length}) — راجع الأماكن دي من غير ما تنسخ القيم:`);
  findings.forEach((f) => console.error(' -', f));
  process.exit(1);
}
console.log('فحص الأسرار: نضيف، مفيش أسرار مكشوفة في الكود.');
