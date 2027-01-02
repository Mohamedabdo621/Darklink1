// DARKLINK — التحقق من النسخة الاحتياطية قبل الاسترجاع:
// بصمة بسيطة لكل ملف، وأي اختلاف يوقف الاسترجاع بدل ما
// يرجع بيانات بايظة.
export function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export type BackupManifest = Record<string, string>;

export function buildManifest(files: Record<string, string>): BackupManifest {
  const out: BackupManifest = {};
  for (const [name, content] of Object.entries(files)) {
    out[name] = checksum(content);
  }
  return out;
}

export function verifyManifest(
  manifest: BackupManifest,
  files: Record<string, string>,
): { ok: boolean; missing: string[]; changed: string[] } {
  const missing: string[] = [];
  const changed: string[] = [];
  for (const [name, expected] of Object.entries(manifest)) {
    if (!(name in files)) missing.push(name);
    else if (checksum(files[name]) !== expected) changed.push(name);
  }
  return { ok: missing.length === 0 && changed.length === 0, missing, changed };
}
