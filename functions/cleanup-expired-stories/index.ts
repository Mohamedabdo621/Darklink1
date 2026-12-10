// DARKLINK — cleanup-expired-stories (item 50, batch 2026-12-09)
// Deletes story rows with expires_at < now() AND their media files for good,
// so stories take zero space after 24h. Runs hourly (see scheduling note).
//
// Auth: header x-cleanup-secret compared to the CLEANUP_SECRET Supabase
// secret (same pattern as push-send's PUSH_SECRET). No JWT — deploy with
// verify_jwt = false. Fails closed (401) when the secret is unset.
//
// Media paths: new uploads carry the `b2/` prefix -> the B2 object key is
// `stories/<path without b2/>` (same layout as delete-account); legacy
// paths are plain `<uid>/<file>` in the Supabase `stories` bucket.
// Text stories (media_path null) just delete the row.
// Deleting a story row is safe for story replies: messages.story_id is
// ON DELETE SET NULL.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const BATCH = 1000;

// --- Backblaze B2 SigV4 (same pattern as delete-account / media-sign) ---
const b2enc = new TextEncoder();

function b2Hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function b2Hmac(
  key: Uint8Array | ArrayBuffer,
  msg: string,
): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return await crypto.subtle.sign("HMAC", k, b2enc.encode(msg));
}

async function b2Sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? b2enc.encode(data) : data;
  return b2Hex(await crypto.subtle.digest("SHA-256", bytes));
}

function b2AmzDate(d: Date): { date: string; datetime: string } {
  const p = (n: number) => String(n).padStart(2, "0");
  const date =
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const datetime =
    `${date}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return { date, datetime };
}

type B2Config = {
  endpoint: string;
  region: string;
  keyId: string;
  appKey: string;
  bucket: string;
};

function b2Config(): B2Config | null {
  const endpoint = (Deno.env.get("B2_ENDPOINT") ?? "")
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const keyId = (Deno.env.get("B2_KEY_ID") ?? "").trim();
  const appKey = (Deno.env.get("B2_APPLICATION_KEY") ?? "").trim();
  const bucket = (Deno.env.get("B2_BUCKET") ?? "").trim();
  if (!endpoint || !keyId || !appKey || !bucket) return null;
  const parts = endpoint.split(".");
  const region = parts[0] === "s3" && parts.length >= 3 ? parts[1] : null;
  if (!region) return null;
  return { endpoint, region, keyId, appKey, bucket };
}

async function b2SignedRequest(
  cfg: B2Config,
  method: "GET" | "POST",
  query: Record<string, string>,
  extraHeaders: Record<string, string>,
  body: string | null,
): Promise<Response> {
  const { date, datetime } = b2AmzDate(new Date());
  const canonicalUri = "/" + cfg.bucket;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
    .join("&");
  const payloadHash = await b2Sha256Hex(body ?? "");
  const headers: Record<string, string> = {
    host: cfg.endpoint,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": datetime,
    ...extraHeaders,
  };
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaders = Object.keys(headers)
    .sort()
    .map((k) => `${k}:${headers[k].trim()}\n`)
    .join("");
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    datetime,
    scope,
    await b2Sha256Hex(canonicalRequest),
  ].join("\n");
  const kDate = await b2Hmac(b2enc.encode("AWS4" + cfg.appKey), date);
  const kRegion = await b2Hmac(kDate, cfg.region);
  const kService = await b2Hmac(kRegion, "s3");
  const kSigning = await b2Hmac(kService, "aws4_request");
  const signature = b2Hex(await b2Hmac(kSigning, stringToSign));
  const auth =
    `AWS4-HMAC-SHA256 Credential=${cfg.keyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const url = `https://${cfg.endpoint}${canonicalUri}` +
    (canonicalQuery ? `?${canonicalQuery}` : "");
  return await fetch(url, {
    method,
    headers: { ...headers, Authorization: auth },
    body: body ?? undefined,
  });
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** MD5 (RFC 1321) — B2 requires Content-MD5 on DeleteObjects. */
function md5Bytes(input: string): Uint8Array {
  const msg = b2enc.encode(input);
  const bitLen = msg.length * 8;
  const paddedLen = (((msg.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);
  const K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a,
    0xa8304613, 0xfd469501, 0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
    0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
    0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8,
    0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
    0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa,
    0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
    0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
    0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ];
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const rl = (n: number, c: number) => (n << c) | (n >>> (32 - c));
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < paddedLen; off += 64) {
    const M = new Array<number>(16);
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; } else if (i < 32) {
        f = (d & b) | (~d & c); g = (5 * i + 1) % 16;
      } else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; } else {
        f = c ^ (b | ~d); g = (7 * i) % 16;
      }
      const tmp = d;
      d = c;
      c = b;
      b = (b + rl((a + f + K[i] + M[g]) | 0, S[i])) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true); ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true); ov.setUint32(12, d0, true);
  return out;
}

function md5Base64(input: string): string {
  const digest = md5Bytes(input);
  let bin = "";
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Delete B2 keys (max 1000 per request). Returns { deleted, errors }. */
async function b2DeleteKeys(
  cfg: B2Config,
  keys: string[],
): Promise<{ deleted: number; errors: string[] }> {
  let deleted = 0;
  const errors: string[] = [];
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    const body =
      `<?xml version="1.0" encoding="UTF-8"?><Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
      batch.map((k) => `<Object><Key>${xmlEscape(k)}</Key></Object>`).join("") +
      `</Delete>`;
    const res = await b2SignedRequest(cfg, "POST", { delete: "" }, {
      "content-type": "application/xml",
      "content-md5": md5Base64(body),
    }, body);
    if (!res.ok) {
      errors.push(`B2 delete HTTP ${res.status} (${batch.length} keys)`);
      continue;
    }
    const xml = await res.text();
    deleted += (xml.match(/<Deleted>/g) ?? []).length;
    for (
      const m of xml.matchAll(
        /<Error>[\s\S]*?<Key>([^<]*)<\/Key>[\s\S]*?<Message>([^<]*)<\/Message>/g,
      )
    ) {
      errors.push(`${m[1]}: ${m[2]}`);
    }
  }
  return { deleted, errors };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);

  // Shared-secret auth (same pattern as push-send). Fail closed.
  const secret = req.headers.get("x-cleanup-secret") ?? "";
  const expected = Deno.env.get("CLEANUP_SECRET") ?? "";
  if (!expected || secret !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);

  const { data: expired, error } = await admin
    .from("stories")
    .select("id, media_path")
    .lt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: true })
    .limit(BATCH);
  if (error) return json({ error: error.message }, 500);
  const rows = (expired ?? []) as { id: string; media_path: string | null }[];
  if (!rows.length) return json({ ok: true, stories_deleted: 0 });

  // Split media by backend. B2 keys are `stories/<path>` (no b2/ prefix);
  // legacy paths go to the Supabase `stories` bucket as stored.
  const b2Keys: string[] = [];
  const legacyPaths: string[] = [];
  let skipped = 0;
  for (const r of rows) {
    const p = r.media_path;
    if (!p) continue;
    if (p.startsWith("b2/")) b2Keys.push(`stories/${p.slice(3)}`);
    else if (p.startsWith("http")) skipped++; // external URL — row only
    else legacyPaths.push(p);
  }

  const errors: string[] = [];
  let b2Deleted = 0;
  const cfg = b2Config();
  if (b2Keys.length) {
    if (!cfg) {
      errors.push("B2 not configured, skipped B2 delete");
    } else {
      const r = await b2DeleteKeys(cfg, [...new Set(b2Keys)]);
      b2Deleted = r.deleted;
      errors.push(...r.errors);
    }
  }

  let storageDeleted = 0;
  if (legacyPaths.length) {
    for (let i = 0; i < legacyPaths.length; i += 100) {
      const { data, error: rmErr } = await admin.storage
        .from("stories")
        .remove([...new Set(legacyPaths)].slice(i, i + 100));
      if (rmErr) errors.push(`storage remove: ${rmErr.message}`);
      else storageDeleted += (data ?? []).length;
    }
  }

  // Delete the rows (files first, rows last — a failed file delete still
  // leaves the row for the next run only if the row delete itself fails;
  // file errors are logged in `errors` and do not block the row delete,
  // otherwise expired rows would pile up forever on a B2 outage).
  const { error: delErr } = await admin
    .from("stories")
    .delete()
    .in("id", rows.map((r) => r.id));
  if (delErr) return json({ error: delErr.message }, 500);

  return json({
    ok: true,
    stories_deleted: rows.length,
    b2_deleted: b2Deleted,
    storage_deleted: storageDeleted,
    skipped_external: skipped,
    errors,
  });
});
