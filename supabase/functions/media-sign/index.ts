// DARKLINK — توقيع روابط Backblaze B2 (Edge Function)
// الغرض: ملفات الوسائط الجديدة (صور/فيديو/صوت/إثباتات) بتتخزن في B2
// بدل Supabase Storage (مساحته المجانية 1GB بس) — والملفات القديمة
// بتفضل في Supabase وبتشتغل زي ما هي.
// التدفق: JWT → تحقق الملكية → رابط موقّع SigV4 (PUT للرفع، GET
// للعرض بصلاحية ساعة، DELETE للمسح). المفاتيح تُقرأ من Supabase
// Secrets فقط (Deno.env) — لا توجد في الكود أبدًا.
// الخصوصية: الرفع/المسح مقصور على مجلد المستخدم نفسه (أو هويته
// المجهولة shadow)؛ عرض وسائط الشات مقصور على طرفي المحادثة،
// وعرض إثباتات الدفع مقصور على صاحبها أو الأدمن.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
    },
  });

const BUCKETS = [
  "avatars",
  "post-media",
  "stories",
  "chat-media",
  "voice-notes",
  "payment-proofs",
] as const;
type Bucket = (typeof BUCKETS)[number];

const CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "audio/mp4",
  "audio/mpeg",
];

const enc = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(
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
  return await crypto.subtle.sign("HMAC", k, enc.encode(msg));
}

async function sha256Hex(msg: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(msg)));
}

function amzDate(d: Date): { date: string; datetime: string } {
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const datetime = `${date}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return { date, datetime };
}

/** ترميز مفتاح الكائن مقطعًا بمقطع (الشرطة المائلة فاصل، مش محتوى). */
function encodeKey(key: string): string {
  return key
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

/**
 * رابط موقّع SigV4 لمخزن S3 متوافق (Backblaze B2).
 * - GET/DELETE: توقيع host بس — لازم يشتغل كـ GET عادي من غير
 *   ترويسات إضافية (expo-image والفيديو بيطلبوا الرابط مباشرة).
 * - PUT: توقيع content-type + x-amz-content-sha256 (UNSIGNED-PAYLOAD)
 *   — والعميل لازم يبعت نفس الترويستين بالظبط.
 */
async function presign(
  method: "PUT" | "GET" | "DELETE",
  bucket: Bucket,
  path: string,
  contentType: string | null,
): Promise<string> {
  // القيم ممكن توصل بمسافة/سطر زائد من النسخ واللصق — القصّ إلزامي
  // (قيمة B2_BUCKET وصلت أول مرة بسطر جديد في الأول فـ B2 ردّ
  // NoSuchBucket على اسم فيه %0A).
  const endpoint = (Deno.env.get("B2_ENDPOINT") ?? "")
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const keyId = (Deno.env.get("B2_KEY_ID") ?? "").trim();
  const appKey = (Deno.env.get("B2_APPLICATION_KEY") ?? "").trim();
  const b2Bucket = (Deno.env.get("B2_BUCKET") ?? "").trim();
  if (!endpoint || !keyId || !appKey || !b2Bucket) {
    throw new Error("misconfigured");
  }
  const hostParts = endpoint.split(".");
  const region =
    hostParts[0] === "s3" && hostParts.length >= 3 ? hostParts[1] : null;
  if (!region) throw new Error("bad endpoint");
  const { date, datetime } = amzDate(new Date());
  const objectKey = `${bucket}/${path}`;
  const canonicalUri = "/" + encodeKey(`${b2Bucket}/${objectKey}`);
  const scope = `${date}/${region}/s3/aws4_request`;
  const isPut = method === "PUT";
  const signedHeaders = isPut
    ? "content-type;host;x-amz-content-sha256"
    : "host";
  const canonicalHeaders = isPut
    ? `content-type:${contentType}\nhost:${endpoint}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\n`
    : `host:${endpoint}\n`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${keyId}/${scope}`,
    "X-Amz-Date": datetime,
    "X-Amz-Expires": "3600",
    "X-Amz-SignedHeaders": signedHeaders,
  };
  if (isPut) query["X-Amz-Content-Sha256"] = "UNSIGNED-PAYLOAD";
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
    .join("&");
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    datetime,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");
  const kDate = await hmac(enc.encode("AWS4" + appKey), date);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, "s3");
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));
  return `https://${endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** تحقق المسار: نسبي، بلا .. أو فراغات أو محارف تحكم، وبحد أدنى للمقاطع. */
function validPath(bucket: Bucket, path: string): boolean {
  if (!path || path.length > 512) return false;
  if (
    path.startsWith("/") ||
    path.endsWith("/") ||
    path.includes("\\") ||
    path.includes("..")
  ) {
    return false;
  }
  const segs = path.split("/");
  if (segs.some((s) => s.length === 0 || /[\u0000-\u001f\u007f]/.test(s))) {
    return false;
  }
  const minSegs = bucket === "chat-media" || bucket === "voice-notes" ? 3 : 2;
  return segs.length >= minSegs;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: userErr } = await userClient.auth.getUser();
  if (userErr || !user) return json({ error: "unauthorized" }, 401);
  const uid = user.id;
  const admin = createClient(url, service);

  const body = await req.json().catch(() => ({}));
  const op = body?.op as string | undefined;
  const bucket = body?.bucket as string | undefined;
  const path = body?.path as string | undefined;
  const contentType = (body?.contentType as string | undefined) ?? null;
  if (
    (op !== "put" && op !== "get" && op !== "delete") ||
    !bucket ||
    !(BUCKETS as readonly string[]).includes(bucket) ||
    typeof path !== "string" ||
    !validPath(bucket as Bucket, path)
  ) {
    return json({ error: "bad request" }, 400);
  }
  if (op === "put" && (!contentType || !CONTENT_TYPES.includes(contentType))) {
    return json({ error: "bad request" }, 400);
  }

  const segs = path.split("/");
  const isChatBucket = bucket === "chat-media" || bucket === "voice-notes";

  // هل المرسل ده أنا أو هويتي الشبح (ghost_id)؟ — الشات الشبح
  // بيبعت بالـ ghost_id مش بالـ uid الحقيقي.
  async function isOwnSender(senderId: string): Promise<boolean> {
    if (senderId === uid) return true;
    const { data } = await admin
      .from("ghost_identities")
      .select("owner_id")
      .eq("ghost_id", senderId)
      .maybeSingle();
    return (data as { owner_id?: string } | null)?.owner_id === uid;
  }

  // كل هوياتي (أنا + الشبح بتاعي) — لفحص عضوية المحادثات.
  async function myIdentityIds(): Promise<string[]> {
    const { data } = await admin
      .from("ghost_identities")
      .select("ghost_id")
      .eq("owner_id", uid);
    const ids = [uid, ...((data ?? []) as { ghost_id: string }[]).map((r) => r.ghost_id)];
    return ids.length ? ids : [uid];
  }

  if (op === "put" || op === "delete") {
    // الرفع/المسح مقصور على مجلدي أنا.
    const ownerSeg = isChatBucket ? segs[1] : segs[0];
    if (!(await isOwnSender(ownerSeg))) {
      return json({ error: "forbidden" }, 403);
    }
  } else {
    // GET: حسب نوع المحتوى.
    if (isChatBucket) {
      // وسائط الشات: لازم أكون طرف في المحادثة (بالهوية الحقيقية أو المجهولة).
      const ids = await myIdentityIds();
      const { data: conv } = await admin
        .from("conversations")
        .select("user_a, user_b")
        .eq("id", segs[0])
        .maybeSingle();
      if (!conv || (!ids.includes(conv.user_a) && !ids.includes(conv.user_b))) {
        return json({ error: "forbidden" }, 403);
      }
    } else if (bucket === "payment-proofs") {
      // إثبات الدفع: صاحبه أو الأدمن بس.
      if (segs[0] !== uid) {
        const { data: prof } = await admin
          .from("profiles")
          .select("is_admin")
          .eq("id", uid)
          .maybeSingle();
        if (!prof?.is_admin) return json({ error: "forbidden" }, 403);
      }
    }
    // avatars / post-media / stories: أي مستخدم مسجّل (نفس مستوى
    // الوصول الحالي لروابط Supabase الموقّعة).
  }

  try {
    const signed = await presign(
      op === "put" ? "PUT" : op === "get" ? "GET" : "DELETE",
      bucket as Bucket,
      path,
      op === "put" ? contentType : null,
    );
    return json({ url: signed });
  } catch {
    return json({ error: "misconfigured" }, 500);
  }
});
