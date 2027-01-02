// فحص ثغرات المكتبات عبر OSV (قاعدة Google المفتوحة) بدل npm audit.
// تقرير بس — عمره ما يحدّث أو يعدّل حاجة لوحده.

/** استخراج حزم npm المثبتة فعليًا من package-lock (من غير الحزمة الجذر). */
export function packagesFromLock(lock) {
  const seen = new Map();
  for (const [path, info] of Object.entries(lock?.packages ?? {})) {
    if (!path || !info?.version) continue;
    const marker = 'node_modules/';
    const at = path.lastIndexOf(marker);
    if (at < 0) continue;
    const name = path.slice(at + marker.length);
    if (!name || name.includes('node_modules/')) continue;
    seen.set(`${name}@${info.version}`, { name, version: info.version });
  }
  return [...seen.values()].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name),
  );
}

/** درجة خطورة OSV: تسمية قاعدة البيانات أولًا، ثم درجة CVSS لو موجودة. */
export function severityOf(vuln) {
  const label = String(vuln?.database_specific?.severity ?? '').toLowerCase();
  if (['critical', 'high', 'moderate', 'medium', 'low'].includes(label)) {
    return label === 'medium' ? 'moderate' : label;
  }
  for (const s of vuln?.severity ?? []) {
    // درجة رقمية صريحة بس — متجه CVSS نفسه فيه أرقام إصدار (3.1)
    // ما ينفعش تتقرأ كدرجة خطورة.
    const raw = String(s?.score ?? '').trim();
    const score = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(score)) continue;
    if (score >= 9) return 'critical';
    if (score >= 7) return 'high';
    if (score >= 4) return 'moderate';
    if (score > 0) return 'low';
  }
  // ثغرة بلا درجة معلنة: تتحسب متوسطة عشان ما تختفيش من التقرير،
  // لكنها ما توقفش النشر لوحدها.
  return 'moderate';
}

/** تجميع النتائج: عدّاد لكل درجة + قائمة الحرجة/العالية بس. */
export function summarizeVulns(entries) {
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, total: 0 };
  const bad = [];
  const seen = new Set();
  for (const { pkg, vuln } of entries) {
    const key = `${pkg.name}@${pkg.version}:${vuln.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const severity = severityOf(vuln);
    counts[severity] += 1;
    counts.total += 1;
    if (severity === 'critical' || severity === 'high') {
      bad.push(`${pkg.name}@${pkg.version} (${severity} ${vuln.id})`);
    }
  }
  return { counts, bad: bad.sort() };
}

const OSV = 'https://api.osv.dev/v1';

async function postJson(fetchImpl, url, body) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`OSV ${res.status}`);
  return res.json();
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`OSV ${res.status}`);
  return res.json();
}

/**
 * استعلام OSV على دفعات (querybatch) ثم جلب تفاصيل الثغرات الموجودة بس
 * عشان الدرجة — أغلب الحزم نضيفة فمفيش جلب تفاصيل على الفاضي.
 */
export async function scanPackages(packages, fetchImpl = fetch) {
  const hits = [];
  const BATCH = 500;
  for (let i = 0; i < packages.length; i += BATCH) {
    const slice = packages.slice(i, i + BATCH);
    const data = await postJson(fetchImpl, `${OSV}/querybatch`, {
      queries: slice.map((p) => ({
        package: { name: p.name, ecosystem: 'npm' },
        version: p.version,
      })),
    });
    (data.results ?? []).forEach((result, idx) => {
      for (const v of result?.vulns ?? []) hits.push({ pkg: slice[idx], id: v.id });
    });
  }
  const detailCache = new Map();
  const entries = [];
  for (const hit of hits) {
    if (!detailCache.has(hit.id)) {
      detailCache.set(
        hit.id,
        await getJson(fetchImpl, `${OSV}/vulns/${encodeURIComponent(hit.id)}`),
      );
    }
    entries.push({ pkg: hit.pkg, vuln: detailCache.get(hit.id) });
  }
  return summarizeVulns(entries);
}
