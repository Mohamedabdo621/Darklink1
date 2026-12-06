// DARKLINK — حذف الحساب نهائيًا (Edge Function)
// تتحقق من هوية الطالب من الـ JWT ثم تحذف مستخدم Auth بالخدمة،
// فيتسلسل الحذف إلى الملف والمحفظة والمحادثات (ON DELETE CASCADE).
// قبل حذف المستخدم: بتجمع كل مسارات ملفاته من قاعدة البيانات
// (الصور/الفيديو/الصوت/الستوري/إثباتات الدفع/الصورة الشخصية) وبتمسحها
// من الـ Storage — وإلا الملفات دي كانت بتفضل يتيمة بعد حذف الحساب.
// فشل مسح ملف مش بيوقف حذف الحساب (بيتسجّل في اللوج بس).
//
// وضع الشبح (20261206130000): مفيش صفوف ظل؛ الهوية الشبح هي
// profiles.ghost_id + صف في ghost_identities. محادثات الشبح طرفها
// الـ ghost_id مش الـ id الحقيقي، والـ FKs بتاعة user_a/user_b و
// sender_id و like/view/visit اتشالت — فالحذف الصريح هنا بيحذف
// المحادثات والرسايل وصفوف الـ actor يدويًا (بدل الـ CASCADE).
import { createClient } from "jsr:@supabase/supabase-js@2";

const BUCKETS = [
  "avatars",
  "chat-media",
  "payment-proofs",
  "post-media",
  "stories",
  "voice-notes",
] as const;

type AdminClient = ReturnType<typeof createClient>;

/** هويات المستخدم: الحقيقي + الشبح (ghost_id) — ملفاته ووسائط
 *  شاتاته ممكن تكون تحت أي واحد فيهم. */
async function myIdentityIds(
  admin: AdminClient,
  userId: string,
): Promise<string[]> {
  const { data } = await admin
    .from("profiles")
    .select("ghost_id")
    .eq("id", userId)
    .maybeSingle();
  const gid = (data as { ghost_id?: string } | null)?.ghost_id;
  return gid && gid !== userId ? [userId, gid] : [userId];
}

/** كل مسارات ملفات المستخدم، مجمّعة بالـ bucket — من صفوف قاعدة
 *  البيانات (المسارات مخزّنة فيها)، زائد قائمة مجلد المستخدم في
 *  avatars و stories (ملفاته هناك دايمًا تحت <user_id>/...). */
async function collectUserFilePaths(
  admin: AdminClient,
  userId: string,
  identities: string[],
): Promise<Record<string, string[]>> {
  const paths: Record<string, string[]> = {};
  for (const b of BUCKETS) paths[b] = [];
  const add = (bucket: string, p: string | null | undefined) => {
    if (p) paths[bucket].push(p);
  };

  // الصورة الشخصية: avatars/<user_id>/avatar.jpg (مسار مخزّن في profiles)
  const { data: profile } = await admin
    .from("profiles")
    .select("avatar_url")
    .eq("id", userId)
    .maybeSingle();
  add("avatars", (profile as { avatar_url?: string } | null)?.avatar_url);

  // رسايل الشات: media_path (صور/فيديو -> chat-media، صوت -> voice-notes)
  // + thumbnail_path (غلاف الفيديو -> chat-media).
  // بهويتيّ (الحقيقي + الشبح)، وزائد كل رسايل المحادثات اللي أنا طرف
  // فيها — الطرف التاني بعت وسائط فيها، والمحادثة نفسها هتتمسح
  // مع حذف الحساب فوسائطه كانت هتفضل يتيمة.
  const { data: myConvs } = await admin
    .from("conversations")
    .select("id")
    .or(`user_a.in.(${identities.join(",")}),user_b.in.(${identities.join(",")})`);
  const convIds = ((myConvs ?? []) as { id: string }[]).map((c) => c.id);
  const { data: msgs } = await admin
    .from("messages")
    .select("type, media_path, thumbnail_path")
    .or(
      `sender_id.in.(${identities.join(",")})` +
        (convIds.length
          ? `,conversation_id.in.(${convIds.join(",")})`
          : ""),
    );
  for (const m of (msgs ?? []) as {
    type: string;
    media_path: string | null;
    thumbnail_path: string | null;
  }[]) {
    if (m.type === "voice") add("voice-notes", m.media_path);
    else add("chat-media", m.media_path);
    add("chat-media", m.thumbnail_path);
  }

  // البوستات: post-media
  const { data: posts } = await admin
    .from("posts")
    .select("media_path")
    .eq("author_id", userId);
  for (const p of (posts ?? []) as { media_path: string | null }[]) {
    add("post-media", p.media_path);
  }

  // الستوري: stories
  const { data: stories } = await admin
    .from("stories")
    .select("media_path")
    .eq("user_id", userId);
  for (const s of (stories ?? []) as { media_path: string | null }[]) {
    add("stories", s.media_path);
  }

  // إثباتات الدفع اليدوي: payment-proofs
  const { data: orders } = await admin
    .from("payment_orders")
    .select("proof_path")
    .eq("user_id", userId);
  for (const o of (orders ?? []) as { proof_path: string | null }[]) {
    add("payment-proofs", o.proof_path);
  }

  // حزام أمان: أي ملف لسه في مجلد المستخدم في avatars / stories
  // (المسار هناك دايمًا <user_id>/...).
  for (const bucket of ["avatars", "stories"] as const) {
    const { data: listed } = await admin.storage
      .from(bucket)
      .list(userId, { limit: 1000 });
    for (const f of listed ?? []) {
      add(bucket, `${userId}/${f.name}`);
    }
  }

  // إزالة التكرار
  for (const b of BUCKETS) paths[b] = [...new Set(paths[b])];
  return paths;
}

/** مسح ملفات المستخدم من كل الـ buckets — فشل bucket مش بيوقف الباقي. */
async function deleteUserFiles(
  admin: AdminClient,
  userId: string,
  identities: string[],
): Promise<void> {
  const paths = await collectUserFilePaths(admin, userId, identities);
  await Promise.allSettled(
    (Object.keys(paths) as (typeof BUCKETS)[number][]).map(async (bucket) => {
      const list = paths[bucket];
      if (!list.length) return;
      // remove بيقبل مصفوفة — بنقسّم على دفعات 100.
      for (let i = 0; i < list.length; i += 100) {
        const { error } = await admin.storage
          .from(bucket)
          .remove(list.slice(i, i + 100));
        if (error) {
          console.error(
            `[delete-account] storage remove failed bucket=${bucket}: ${error.message}`,
          );
        }
      }
    }),
  );
}

// ---------------------------------------------------------------------------
// Backblaze B2 — مسح ملفات المستخدم من B2 عند حذف الحساب.
// المفاتيح في الـ Secrets فقط (Deno.env) — نفس مفاتيح media-sign —
// والقيم بتتقصّ (trim) عشان النسخ واللصق ممكن يضيف سطر/مسافة.
// التوقيع SigV4 بترويسة Authorization (مش رابط موقّع) — لأن
// ListObjectsV2 و DeleteObjects عمليات API مش روابط تنزيل.
// المفتاح في B2 شكله <bucket-المنطقي>/<المسار-الأصلي> (من غير بادئة
// b2/ — البادئة دي علامة في قاعدة البيانات بس)؛ فالليست بتتم بالبادئة
// لكل هوية (الحقيقي + الـ shadows) ولكل محادثة شارك فيها.
// المسح best-effort: أي فشل بيتسجّل في اللوج ومبيوقفش حذف الحساب.
// ---------------------------------------------------------------------------

const B2_USER_BUCKETS = [
  "avatars",
  "post-media",
  "stories",
  "payment-proofs",
] as const;
const B2_CHAT_BUCKETS = ["chat-media", "voice-notes"] as const;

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

/** مسح كل ملفات B2 بتاعة المستخدم — best-effort، مبيوقفش حذف الحساب. */
async function deleteUserB2Files(
  admin: AdminClient,
  userId: string,
  identities: string[],
): Promise<void> {
  const cfg = b2Config();
  if (!cfg) {
    console.error("[delete-account] B2 not configured, skipping B2 cleanup");
    return;
  }
  // هوياتي: أنا + هويتي الشبح (ghost_id) — ملفات B2 ممكن تكون تحت أي واحدة.
  const prefixes: string[] = [];
  for (const b of B2_USER_BUCKETS) {
    for (const id of identities) prefixes.push(`${b}/${id}/`);
  }
  // وسائط الشات: المسار <محادثة>/<مرسل>/... فالبادئة محتاجة id المحادثة.
  const { data: convA } = await admin
    .from("conversations")
    .select("id")
    .in("user_a", identities);
  const { data: convB } = await admin
    .from("conversations")
    .select("id")
    .in("user_b", identities);
  const convIds = [
    ...new Set([
      ...((convA ?? []) as { id: string }[]).map((c) => c.id),
      ...((convB ?? []) as { id: string }[]).map((c) => c.id),
    ]),
  ];
  for (const b of B2_CHAT_BUCKETS) {
    for (const conv of convIds) {
      for (const id of identities) prefixes.push(`${b}/${conv}/${id}/`);
    }
  }

  const listed = await Promise.all(
    prefixes.map(async (p) => {
      try {
        return await b2ListKeys(cfg, p);
      } catch (e) {
        console.error(
          `[delete-account] B2 list failed user=${userId} prefix=${p}: ${String(e)}`,
        );
        return [] as string[];
      }
    }),
  );
  const allKeys = [...new Set(listed.flat())];
  if (!allKeys.length) {
    console.log(`[delete-account] B2 cleanup: no keys for user ${userId}`);
    return;
  }
  const { deleted, errors } = await b2DeleteKeys(cfg, allKeys);
  console.log(
    `[delete-account] B2 cleanup user=${userId}: ${deleted}/${allKeys.length} deleted`,
  );
  for (const e of errors) {
    console.error(`[delete-account] B2 delete error user=${userId}: ${e}`);
  }
}

/** حذف صريح للصفوف اللي الـ FKs بتاعتها اتشالت في هجرة الشبح
 *  (محادثات/رسايل الشبح + صفوف الـ actor بالـ ghost_id) — من غيره
 *  حذف صف الملف كان هيسيبها يتيمة. بيتنده بعد مسح الملفات وقبل
 *  حذف صف الملف (الـ profile) عشان المسارات لسه متاحة للتجميع. */
async function deleteUserRowsExplicitly(
  admin: AdminClient,
  userId: string,
  identities: string[],
): Promise<void> {
  // محادثاتي (عام + شبح): رسايلها بتتمسح بالـ CASCADE من
  // messages_conversation_id_fkey؛ وسائط الطرف التاني فيها اتجمعت
  // واتمسحت في خطوة الملفات قبل كده.
  const { data: convs } = await admin
    .from("conversations")
    .select("id")
    .or(`user_a.in.(${identities.join(",")}),user_b.in.(${identities.join(",")})`);
  const convIds = ((convs ?? []) as { id: string }[]).map((c) => c.id);
  if (convIds.length) {
    await admin.from("ghost_chat_audit").delete().in("conversation_id", convIds);
    await admin.from("conversations").delete().in("id", convIds);
  }
  // صفوف الـ actor اللي ممكن تكون بالـ ghost_id (FKs اتشالت):
  // لايكات/مشاهدات/زيارات/تفاعلات/قلوب ستوري/أصوات استطلاع.
  for (const [table, col] of [
    ["post_likes", "user_id"],
    ["story_views", "viewer_id"],
    ["profile_visits", "visitor_id"],
    ["message_reactions", "user_id"],
    ["story_likes", "user_id"],
    ["poll_votes", "user_id"],
  ] as const) {
    const { error } = await admin.from(table).delete().in(col, identities);
    if (error) console.error(`[delete-account] explicit delete ${table} failed: ${error.message}`);
  }
  // أي رسايل لسه باقية مني (برّه محادثاتي — مينفعش تحصل، بس أمان).
  await admin.from("messages").delete().in("sender_id", identities);
  // سجل تدقيق شاتات الشبح بتاعي (لو فيه صف لمحادثة اتمسحت قبل كده).
  await admin.from("ghost_chat_audit").delete().in("ghost_id", identities);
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

  const identities = await myIdentityIds(admin, user.id);

  // 1) مسح ملفات التخزين الأول — المسارات بتتجمع من صفوف قاعدة
  // البيانات، ولو حذفنا المستخدم الأول الـ CASCADE كان هيمسح الصفوف
  // دي قبل ما نعرف المسارات. أي فشل هنا مش بيوقف حذف الحساب.
  try {
    await deleteUserFiles(admin, user.id, identities);
  } catch (e) {
    console.error(`[delete-account] storage cleanup failed: ${String(e)}`);
  }

  // 1ب) مسح ملفات B2 (الجديدة) — best-effort زي Supabase؛ فشلها
  // مبيوقفش حذف الحساب. لازم قبل حذف صف الملف الشخصي عشان الـ
  // ghost_id والمحادثات لسه موجودين في قاعدة البيانات.
  try {
    await deleteUserB2Files(admin, user.id, identities);
  } catch (e) {
    console.error(`[delete-account] B2 cleanup failed: ${String(e)}`);
  }

  // 1ج) حذف صريح لصفوف الـ FKs المشالة (محادثات/رسايل الشبح + actor
  // بالـ ghost_id) — قبل حذف صف الملف.
  try {
    await deleteUserRowsExplicitly(admin, user.id, identities);
  } catch (e) {
    console.error(`[delete-account] explicit row cleanup failed: ${String(e)}`);
  }

  // 2) حذف صف الملف الشخصي صراحة — من بعد هجرة الهوية المجهولة
  // (20261205130000) مفيش CASCADE من auth.users لـ profiles (الـ FK
  // اتشال عشان صفوف الهوية المجهولة id بتاعها مش مستخدم Auth)، فحذف
  // مستخدم Auth لوحده كان هيسيب الصف والهوية المجهولة والمحفظة وكل
  // حاجة مربوطة بيهم. حذف الصف هنا بيعمل CASCADE لكل ده (منهم صف
  // ghost_identities عن طريق owner_id). أي فشل هنا بيوقف الحذف قبل
  // ما نمسح مستخدم Auth عشان ميحصلش يتيم.
  const { error: profileError } = await admin
    .from("profiles")
    .delete()
    .eq("id", user.id);
  if (profileError) {
    return new Response(JSON.stringify({ error: profileError.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 3) حذف مستخدم Auth.
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json" },
  });
});
