// فحص إمكانية الوصول: أزرار من غير accessibilityLabel.
// تقرير بحد أساسي معروف — يفشل بس لو العدد زاد عن الأساس (ما نرجعش لورا).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const BASELINE = Number(process.env.A11Y_BASELINE ?? 18);
const root = new URL('../src', import.meta.url).pathname;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

// يلتقط وسم فتح Pressable/TouchableOpacity لحد إغلاقه بـ > مع احترام الأقواس
function openingTags(src) {
  const tags = [];
  const re = /<(Pressable|TouchableOpacity)\b/g;
  let m;
  while ((m = re.exec(src))) {
    let i = re.lastIndex;
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
      i++;
    }
    tags.push({ tag: src.slice(m.index, i + 1), index: m.index });
  }
  return tags;
}

let total = 0;
let labelled = 0;
const perFile = new Map();
for (const file of walk(root)) {
  const src = readFileSync(file, 'utf8');
  for (const { tag, index } of openingTags(src)) {
    total++;
    // الزر اللي جواه نص مرئي بيقراه قارئ الشاشة؛ الخطر الحقيقي زر أيقونة بس.
    const inner = src.slice(index + tag.length, index + tag.length + 500);
    if (/accessibilityLabel|accessibilityRole/.test(tag) || /<Text[\s>]/.test(inner)) labelled++;
    else perFile.set(file, (perFile.get(file) ?? 0) + 1);
  }
}
const missing = total - labelled;
console.log(`إمكانية الوصول: ${labelled}/${total} زر له وصف لقارئ الشاشة، ناقص ${missing}.`);
[...perFile.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 8)
  .forEach(([f, n]) => console.log(` - ${relative(root, f)}: ${n}`));
if (missing > BASELINE) {
  console.error(`زاد عن الأساس (${BASELINE}) — ضيف accessibilityLabel للأزرار الجديدة.`);
  process.exit(1);
}
