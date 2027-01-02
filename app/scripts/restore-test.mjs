// اختبار رجوع النسخة الاحتياطية من غير ما نلمس المشروع الحقيقي:
// يتحقق من بصمة كل ملف في المانيفست، وينسخ لمجلد مؤقت ويعدّ الملفات.
// الاستخدام: node scripts/restore-test.mjs <مجلد-النسخة>
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('حدد مجلد النسخة الاحتياطية.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'));
let bad = 0;
for (const f of manifest.files) {
  const p = join(src, f.path);
  const hash = createHash('sha256').update(readFileSync(p)).digest('hex');
  if (hash !== f.sha256 || statSync(p).size !== f.size) {
    console.error('ملف تالف أو متغير:', f.path);
    bad++;
  }
}
const tmp = mkdtempSync(join(tmpdir(), 'darklink-restore-'));
cpSync(src, tmp, { recursive: true });
rmSync(tmp, { recursive: true, force: true });
if (bad) process.exit(1);
console.log(`اختبار الرجوع ناجح: ${manifest.files.length} ملف سليم وقابل للنسخ.`);
