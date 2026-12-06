// DARKLINK — التبديل من وضع الشبح للعام (Edge Function)
// بيستدعي الـ RPC switch_to_public (حذف ذري لمحادثات الشبح على
// الخادم) وبعدين بيمسح وسائطها من Supabase Storage و B2.
// أي مسار يفشل مسحه بيتسجّل في ghost_storage_cleanup عشان الـ
// sweeper الأسبوعي (weekly-backup.py) يعيد المحاولة. فشل مسح
// التخزين مش بيرجّع المحادثات (هي اتمسحت خلاص على الخادم) —
// الـ queue هي شبكة الأمان. حذف المحادثات نفسه بيتبث عبر
// Realtime (conversations في الـ publication) فالطرف التاني
// بيشوف حدث DELETE فورًا؛ والتطبيق بيعيد المزامنة عند الفتح.
// مفاتيح B2 في الـ Secrets فقط (Deno.env) — نفس مفاتيح media-sign.
import { createClient } from "jsr:@supabase/supabase-js@2";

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
  const date = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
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

/** طلب S3 موقّع بترويسة Authorization — URI بنمط المسار /<bucket>. */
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

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** MD5 نقي (RFC 1321) — Deno ما فيهوش MD5 في crypto.subtle، وB2 بيطلب
 *  ترويسة Content-MD5 في DeleteObjects (من غيرها بيرجع 400). */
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
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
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
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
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

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** كل المفاتيح تحت بادئة معينة — مع ترقيم الصفحات (1000 في الصفحة). */
async function b2ListKeys(
  cfg: B2Config,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  for (let page = 0; page < 100; page++) {
    const query: Record<string, string> = {
      "list-type": "2",
      prefix,
      "max-keys": "1000",
    };
    if (token) query["continuation-token"] = token;
    const res = await b2SignedRequest(cfg, "GET", query, {}, null);
    if (!res.ok) {
      throw new Error(`B2 list failed prefix=${prefix}: HTTP ${res.status}`);
    }
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
      keys.push(xmlUnescape(m[1]));
    }
    const truncated =
      /<IsTruncated>(true|false)<\/IsTruncated>/.exec(xml)?.[1] === "true";
    if (!truncated) break;
    token = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/
      .exec(xml)?.[1];
    if (!token) break;
  }
  return keys;
}

/** مسح دفعة مفاتيح (1000 كحد أقصى في الطلب) — بيرجع اللي اتمسح والأخطاء. */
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
      batch
        .map((k) => `<Object><Key>${xmlEscape(k)}</Key></Object>`)
        .join("") +
      `</Delete>`;
    const res = await b2SignedRequest(cfg, "POST", { delete: "" }, {
      "content-type": "application/xml",
      "content-md5": md5Base64(body),
    }, body);
    if (!res.ok) {
      errors.push(`HTTP ${res.status} (${batch.length} keys)`);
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

/** مسح مسارات التخزين اللي رجّعها الـ RPC: اللي ببادئة b2/ من B2،
 *  والباقي من Supabase Storage. بيرجع المسارات اللي فشل مسحها. */
async function deleteStoragePaths(
  admin: ReturnType<typeof createClient>,
  paths: { bucket: string; path: string }[],
): Promise<{ bucket: string; path: string }[]> {
  const failed: { bucket: string; path: string }[] = [];
  const b2Paths = paths.filter((p) => p.path.startsWith("b2/"));
  const sbPaths = paths.filter((p) => !p.path.startsWith("b2/"));
  // Supabase Storage (دفعات 100 لكل bucket).
  const byBucket = new Map<string, string[]>();
  for (const p of sbPaths) {
    const arr = byBucket.get(p.bucket) ?? [];
    arr.push(p.path);
    byBucket.set(p.bucket, arr);
  }
  for (const [bucket, list] of byBucket) {
    for (let i = 0; i < list.length; i += 100) {
      const { error } = await admin.storage
        .from(bucket)
        .remove(list.slice(i, i + 100));
      if (error) {
        console.error(`[switch-to-public] storage remove failed bucket=${bucket}: ${error.message}`);
        for (const p of list.slice(i, i + 100)) failed.push({ bucket, path: p });
      }
    }
  }
  // B2: المفتاح = <bucket>/<المسار من غير بادئة b2/>.
  if (b2Paths.length) {
    const cfg = b2Config();
    if (!cfg) {
      console.error("[switch-to-public] B2 not configured, queueing B2 paths");
      failed.push(...b2Paths);
    } else {
      const keys = b2Paths.map((p) => `${p.bucket}/${p.path.slice(3)}`);
      const { deleted, errors } = await b2DeleteKeys(cfg, keys);
      console.log(`[switch-to-public] B2 cleanup: ${deleted}/${keys.length} deleted`);
      if (errors.length) {
        for (const e of errors) console.error(`[switch-to-public] B2 delete error: ${e}`);
        // مش قادرين نعرف بالظبط أنهي مفاتيح فشلت من الـ XML جزئيًا —
        // الأسلم: نعيد إدخال الكل في الـ queue؛ الـ sweeper بيمسح
        // الصفوف الناجحة بس (الحذف من B2 idempotent).
        if (deleted < keys.length) failed.push(...b2Paths);
      }
    }
  }
  return failed;
}

Deno.serve(async (req) => {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return new Response(JSON.stringify({ error: "missing auth" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("DARKLINK_PUBLISHABLE_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: userErr } = await userClient.auth.getUser();
  if (userErr || !user) {
    return new Response(JSON.stringify({ error: "invalid user" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const admin = createClient(url, service);

  // 1) الحذف الذري على الخادم — لو فشل، مفيش حاجة اتمسحت (rollback).
  const { data, error } = await userClient.rpc("switch_to_public");
  if (error || !(data as { ok?: boolean } | null)?.ok) {
    return new Response(
      JSON.stringify({ error: error?.message ?? "switch failed" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  const res = data as {
    ok: boolean;
    deleted_conversations: number;
    ghost_conversations_remaining: number;
    storage_paths: { bucket: string; path: string }[];
  };

  // 2) مسح الوسائط — الفشل هنا بيتسجّل في الـ queue، مش بيرجّع الحذف.
  const failed = await deleteStoragePaths(admin, res.storage_paths ?? []);
  if (failed.length) {
    const { error: qErr } = await admin
      .from("ghost_storage_cleanup")
      .insert(failed.map((p) => ({ bucket: p.bucket, path: p.path })));
    if (qErr) console.error(`[switch-to-public] queue insert failed: ${qErr.message}`);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      deleted_conversations: res.deleted_conversations,
      ghost_conversations_remaining: res.ghost_conversations_remaining,
      storage_failed: failed.length,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
});
