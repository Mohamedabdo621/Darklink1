// نسخة احتياطية للمشروع (كود + موقع) بمانيفست بصمات — من غير
// node_modules ولا ملفات .env. الاستخدام: node scripts/backup-project.mjs [مجلد]
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const appRoot = new URL('..', import.meta.url).pathname;
const projectRoot = join(appRoot, '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = process.argv[2] ?? join(projectRoot, '..', 'darklink-backups', stamp);

const skip = new Set(['node_modules', '.git', '.expo', 'dist']);
const filter = (src) => {
  const name = src.split('/').pop();
  return !skip.has(name) && !name.startsWith('.env');
};

mkdirSync(dest, { recursive: true });
for (const part of ['app', 'site', 'supabase']) {
  try {
    cpSync(join(projectRoot, part), join(dest, part), { recursive: true, filter });
  } catch {
    /* جزء مش موجود — نتخطاه */
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const files = walk(dest).map((p) => ({
  path: relative(dest, p),
  sha256: createHash('sha256').update(readFileSync(p)).digest('hex'),
  size: statSync(p).size,
}));
writeFileSync(join(dest, 'manifest.json'), JSON.stringify({ createdAt: stamp, files }, null, 2));
console.log(`نسخة احتياطية جاهزة: ${dest} (${files.length} ملف)`);
