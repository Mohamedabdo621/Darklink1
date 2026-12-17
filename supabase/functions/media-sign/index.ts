// DARKLINK — توقيع روابط Backblaze B2 (Edge Function)
// الغرض: ملفات الوسائط الجديدة (صور/فيديو/صوت) بتتخزن في B2
// بدل Supabase Storage (مساحته المجانية 1GB بس) — والملفات القديمة
// بتفضل في Supabase وبتشتغل زي ما هي.
// التدفق: JWT → تحقق الملكية → رابط موقّع SigV4 (PUT للرفع، GET
// للعرض بصلاحية ساعة). المفاتيح تُقرأ من Supabase Secrets فقط
// (Deno.env) — لا توجد في الكود أبدًا.
// الخصوصية: الرفع/المسح مقصور على مجلد المستخدم نفسه (أو طرفي
// رسالة «مرة واحدة» المسجلة للحذف)؛ عرض وسائط الشات مقصور على
// طرفي المحادثة.
//
// إصلاح إنتاجي 2026-12-17 (محلي — لم يُنشر بعد):
// 1) «مرة واحدة»: الحذف بقى خادميًا فعليًا — الدالة نفسها بتحذف من
//    B2/Supabase Storage وبتمسح سجل view_once_pending_deletions،
//    مش بترجع رابط حذف للعميل وخلاص (المستلم كان بيترفض أصلًا لأن
//    الحذف كان مقصورًا على مجلد المرسل، والملف كان بيفضل). وكل
//    طلب بيكنس في الخلفية السجلات المنتهية/المفتوحة من أكتر من
//    ساعتين. وGET لملف منتهٍ/مفتوح من زمان بيترفض 410.
// 2) سقف حجم + MIME لكل bucket/نوع، والحجم معلن من العميل
//    (sizeBytes) وموقّع في ترويسة content-length — B2 بيرفض أي
//    جسم مختلف عن الحجم الموقّع، فالسقف مش قابل للتجاوز بالكذب.
//    ⚠️ العميل لازم يبعت sizeBytes (bytes.length) — من غيره الرفع
//    بيترفض 400. النشر لازم ييجي بعد نسخة تطبيق بتبعته.
// 3) مسار الرفع عشوائي من الخادم (64 hex) بدل uid/Date.now()
//    القابل للتخمين/المسح، وبيترجع في الرد {url, path} — العميل
//    لازم يخزّن b2/<path المرجع> (ويعيد ربط pendingMediaKeys بيه).
//    القراءة/الحذف للمسارات القديمة شغالين زي ما هما.
// 4) حصة رفع يومية لكل مستخدم عبر جدول media_upload_ledger
//    (مسودة migration في supabase/drafts/) — لو الجدول لسه
//    متطبقش، الرفع بيعدّي مع تحذير في السجل (ترتيب النشر:
//    migration الأول، بعدين الدالة).
import { createClient } from "jsr:@supabase/supabase-js@2";

// deno-lint-ignore no-explicit-any
type Admin = any;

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
] as const;
type Bucket = (typeof BUCKETS)[number];

const MiB = 1024 * 1024;
// سقف الحجم لكل bucket ونوع MIME. الأرقام مبنية على حدود العميل
// الحالية: فيديو مضغوط ≤12MiB وبديل غير مضغوط ≤50MiB
// (videoProcess.ts)، صور مضغوطة 1080px. octet-stream = بايتات
// E2EE مشفرة (نفس سقف النوع الأصلي + هامش التشفير).
const LIMITS: Record<Bucket, Record<string, number>> = {
  "avatars": {
    "image/jpeg": 5 * MiB,
    "image/png": 5 * MiB,
    "image/webp": 5 * MiB,
  },
  "post-media": {
    "image/jpeg": 15 * MiB,
    "image/png": 15 * MiB,
    "image/webp": 15 * MiB,
    "video/mp4": 50 * MiB,
    "audio/mp4": 10 * MiB,
    "audio/mpeg": 10 * MiB,
    "image/heic": 15 * MiB,
    "image/heif": 15 * MiB,
  },
  "stories": {
    "image/heic": 10 * MiB,
    "image/heif": 10 * MiB,
    "image/jpeg": 10 * MiB,
    "image/png": 10 * MiB,
    "image/webp": 10 * MiB,
    "video/mp4": 50 * MiB,
  },
  "chat-media": {
    "image/heic": 15 * MiB,
    "image/heif": 15 * MiB,
    "image/jpeg": 15 * MiB,
    "image/png": 15 * MiB,
    "image/webp": 15 * MiB,
    "video/mp4": 50 * MiB,
    "application/octet-stream": 51 * MiB,
  },
  "voice-notes": {
    "audio/mp4": 10 * MiB,
    "audio/mpeg": 10 * MiB,
    "application/octet-stream": 11 * MiB,
  },
};

// امتدادات مقبولة لكل MIME — الامتداد بيتحفظ في المسار العشوائي،
// ولازم يطابق النوع المعلن (ملف .mp4 بمحتوى صورة = رفض).
const EXTENSIONS: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/heic": ["heic"],
  "image/heif": ["heif"],
  "video/mp4": ["mp4"],
  "audio/mp4": ["m4a", "mp4"],
  "audio/mpeg": ["mp3"],
  // بايتات مشفرة: الامتداد الأصلي بيتحفظ زي ما العميل بيبعته.
  "application/octet-stream": ["jpg", "jpeg", "png", "webp", "mp4", "m4a", "mp3", "heic", "heif", "bin"],
};

// حصة الرفع اليومية لكل مستخدم (ضد إغراق حصة B2 المجانية 10GB).
const DAILY_UPLOAD_COUNT_CAP = 300;
const DAILY_UPLOAD_BYTES_CAP = 500 * MiB;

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
 * - PUT: توقيع content-length + content-type + x-amz-content-sha256
 *   (UNSIGNED-PAYLOAD) — والعميل لازم يبعت نفس الترويسات بالظبط؛
 *   content-length بيتحط تلقائيًا من جسم Uint8Array في fetch/XHR،
 *   فأي اختلاف عن الحجم المعلن والموقّع = رفض من B2 نفسه.
 */
async function presign(
  method: "PUT" | "GET" | "DELETE",
  bucket: Bucket,
  path: string,
  contentType: string | null,
  contentLength: number | null = null,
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
    ? "content-length;content-type;host;x-amz-content-sha256"
    : "host";
  const canonicalHeaders = isPut
    ? `content-length:${contentLength}\ncontent-type:${contentType}\nhost:${endpoint}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\n`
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

/** اسم ملف عشوائي غير قابل للتخمين (256-bit) بنفس الامتداد. */
function randomFilename(ext: string): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `${hex(bytes.buffer)}.${ext}`;
}

/**
 * حذف فعلي من B2 من الخادم نفسه — مش رابط للعميل.
 * S3 DELETE idempotent: غياب الكائن (404) = نجاح.
 */
async function deleteFromB2(bucket: Bucket, path: string): Promise<boolean> {
  try {
    const url = await presign("DELETE", bucket, path, null);
    const res = await fetch(url, { method: "DELETE" });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/**
 * حذف ملف مسجل في view_once_pending_deletions من مكانه الفعلي:
 * بادئة b2/ = Backblaze، ومن غيرها = Supabase Storage القديم.
 * بيرجع true بس لو الملف اتحذف فعلًا (أو مش موجود أصلًا).
 */
async function deleteTombstonedFile(
  admin: Admin,
  bucket: string,
  storedPath: string,
): Promise<boolean> {
  if (storedPath.startsWith("b2/")) {
    return await deleteFromB2(bucket as Bucket, storedPath.slice(3));
  }
  const { error } = await admin.storage.from(bucket).remove([storedPath]);
  return !error;
}

/**
 * كنس سجلات «مرة واحدة» المستحقة للحذف: المنتهية/المكررة فورًا،
 * والمفتوحة بعد ساعتين من الفتح (رابط العرض صلاحيته ساعة،
 * والعميل بيحمّل الملف محليًا قبل العرض — ساعتين هامش آمن).
 * بيشتغل في الخلفية مع كل طلب؛ الفشل بيخلي السجل للمحاولة الجاية.
 */
async function sweepPendingDeletions(admin: Admin): Promise<void> {
  try {
    const openedCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000)
      .toISOString();
    const { data: rows } = await admin
      .from("view_once_pending_deletions")
      .select("id, bucket, path, reason, created_at")
      .or(
        `reason.in.(expired,cleanup,already_viewed),and(reason.eq.opened,created_at.lt.${openedCutoff})`,
      )
      .order("created_at", { ascending: true })
      .limit(20);
    for (const row of rows ?? []) {
      const gone = await deleteTombstonedFile(admin, row.bucket, row.path);
      if (gone) {
        await admin
          .from("view_once_pending_deletions")
          .delete()
          .eq("id", row.id);
      }
    }
  } catch {
    // الكنس best-effort — الطلب الأساسي مبيتأثرش
  }
}

function scheduleSweep(admin: Admin): void {
  const task = sweepPendingDeletions(admin);
  // EdgeRuntime.waitUntil بيخلي الكنس يكمل بعد الرد من غير ما
  // يعطّل العميل؛ لو مش متاح، بيشتغل كوعد خلفي عادي.
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(task);
  else void task;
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
  const sizeBytes = body?.sizeBytes as number | undefined;
  if (
    (op !== "put" && op !== "get" && op !== "delete") ||
    !bucket ||
    !(BUCKETS as readonly string[]).includes(bucket) ||
    typeof path !== "string" ||
    !validPath(bucket as Bucket, path)
  ) {
    return json({ error: "bad request" }, 400);
  }

  const b = bucket as Bucket;
  const segs = path.split("/");
  const isChatBucket = b === "chat-media" || b === "voice-notes";
  const ownerSeg = isChatBucket ? segs[1] : segs[0];
  const isOwner = ownerSeg === uid;

  // كنس «مرة واحدة» المستحق مع كل طلب مصادق عليه (خلفية).
  scheduleSweep(admin);

  if (op === "put") {
    // الرفع مقصور على مجلدي أنا.
    if (!isOwner) return json({ error: "forbidden" }, 403);
    // MIME مسموح للـ bucket ده + حجم معلن داخل السقف.
    const cap = contentType ? LIMITS[b][contentType] : undefined;
    if (!contentType || cap === undefined) {
      return json({ error: "bad request" }, 400);
    }
    if (
      typeof sizeBytes !== "number" ||
      !Number.isInteger(sizeBytes) ||
      sizeBytes <= 0
    ) {
      return json({ error: "size required" }, 400);
    }
    if (sizeBytes > cap) return json({ error: "too large" }, 413);
    const ext = (segs[segs.length - 1].split(".").pop() ?? "").toLowerCase();
    if (!EXTENSIONS[contentType].includes(ext)) {
      return json({ error: "bad request" }, 400);
    }

    // حصة يومية: عدد وبايتات آخر 24 ساعة من سجل الرفع.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recent, error: ledgerErr } = await admin
      .from("media_upload_ledger")
      .select("size_bytes")
      .eq("user_id", uid)
      .gte("created_at", since)
      .limit(DAILY_UPLOAD_COUNT_CAP + 1);
    if (ledgerErr) {
      const msg = `${ledgerErr.code ?? ""} ${ledgerErr.message ?? ""}`;
      const tableMissing = /42P01|PGRST205|does not exist|schema cache|Could not find/i
        .test(msg);
      if (!tableMissing) return json({ error: "ledger" }, 500);
      console.warn(
        "media_upload_ledger missing — upload quota not enforced; apply the draft migration first",
      );
    } else {
      const rows = recent ?? [];
      const usedBytes = rows.reduce(
        (sum: number, r: { size_bytes: number }) => sum + (r.size_bytes ?? 0),
        0,
      );
      if (
        rows.length >= DAILY_UPLOAD_COUNT_CAP ||
        usedBytes + sizeBytes > DAILY_UPLOAD_BYTES_CAP
      ) {
        return json({ error: "quota" }, 429);
      }
      const { error: insertErr } = await admin
        .from("media_upload_ledger")
        .insert({ user_id: uid, bucket: b, size_bytes: sizeBytes });
      if (insertErr) return json({ error: "ledger" }, 500);
    }

    // المسار الفعلي عشوائي من الخادم — العميل بيخزّن اللي يرجع له.
    // البادئة (المحادثة/المرسل أو المالك) بتتحفظ عشان فحوص الملكية
    // وطرفي المحادثة تفضل شغالة على القراءة/الحذف.
    const prefix = isChatBucket ? `${segs[0]}/${segs[1]}` : segs[0];
    const actualPath = `${prefix}/${randomFilename(ext)}`;
    try {
      const signed = await presign("PUT", b, actualPath, contentType, sizeBytes);
      return json({ url: signed, path: actualPath });
    } catch {
      return json({ error: "misconfigured" }, 500);
    }
  }

  if (op === "delete") {
    // الحذف: المالك، أو طرف رسالة «مرة واحدة» المسجلة للحذف
    // (المستلم مش المالك — ده كان سبب بقاء الملف أصلًا).
    let tombstones: { id: string }[] = [];
    if (!isOwner) {
      const { data } = await admin
        .from("view_once_pending_deletions")
        .select("id")
        .eq("bucket", b)
        .in("path", [path, `b2/${path}`])
        .or(`sender_id.eq.${uid},recipient_id.eq.${uid}`);
      tombstones = data ?? [];
      if (tombstones.length === 0) {
        return json({ error: "forbidden" }, 403);
      }
    }
    // الحذف الفعلي من الخادم دلوقتي — مش وعد من العميل.
    const gone = await deleteFromB2(b, path);
    if (!gone) return json({ error: "delete failed" }, 502);
    // شيل سجلات الحذف المعلقة للمسار ده (بأي صيغة تخزين).
    await admin
      .from("view_once_pending_deletions")
      .delete()
      .eq("bucket", b)
      .in("path", [path, `b2/${path}`]);
    // رابط حذف موقّع كمان لتوافق العميل الحالي (بينده DELETE عليه؛
    // الكائن اتحذف خلاص فالنداء التاني no-op آمن).
    try {
      const signed = await presign("DELETE", b, path, null);
      return json({ ok: true, deleted: true, url: signed });
    } catch {
      return json({ ok: true, deleted: true, url: null });
    }
  }

  // op === "get"
  if (isChatBucket) {
    // وسائط الشات: لازم أكون طرف في المحادثة.
    const { data: conv } = await admin
      .from("conversations")
      .select("user_a, user_b")
      .eq("id", segs[0])
      .maybeSingle();
    if (!conv || (conv.user_a !== uid && conv.user_b !== uid)) {
      return json({ error: "forbidden" }, 403);
    }
    // «مرة واحدة» منتهية/مفتوحة من زمان: مفيش رابط عرض تاني،
    // والملف بيتحذف فعليًا. (الفتح الشرعي بيعدّي على
    // mark_view_once_viewed الأول، وجلسة العرض ساعتين بالكتير.)
    const { data: tombRows } = await admin
      .from("view_once_pending_deletions")
      .select("id, reason, created_at")
      .eq("bucket", b)
      .in("path", [path, `b2/${path}`])
      .limit(1);
    const tomb = tombRows?.[0] ?? null;
    if (tomb) {
      const openedLongAgo = tomb.reason === "opened" &&
        Date.now() - new Date(tomb.created_at).getTime() > 2 * 60 * 60 * 1000;
      if (tomb.reason !== "opened" || openedLongAgo) {
        await deleteTombstonedFile(admin, b, `b2/${path}`);
        await admin
          .from("view_once_pending_deletions")
          .delete()
          .eq("id", tomb.id);
        return json({ error: "gone" }, 410);
      }
    } else {
      // لسه مفيش سجل حذف (التنظيف الدوري ماوصلش) بس الرسالة نفسها
      // منتهية أو اتفتحت من زمان — نفس الرفض، من غير حذف هنا
      // (السجل لسه هيتكون من mark_view_once_viewed/التنظيف).
      const { data: msgRows } = await admin
        .from("messages")
        .select("view_once, viewed_at, view_once_expires_at")
        .in("media_path", [path, `b2/${path}`])
        .eq("view_once", true)
        .limit(1);
      const msg = msgRows?.[0] ?? null;
      if (msg) {
        const expired = !msg.viewed_at && msg.view_once_expires_at &&
          new Date(msg.view_once_expires_at).getTime() < Date.now();
        const openedLongAgo = msg.viewed_at &&
          Date.now() - new Date(msg.viewed_at).getTime() > 2 * 60 * 60 * 1000;
        if (expired || openedLongAgo) {
          return json({ error: "gone" }, 410);
        }
      }
    }
  }
  // avatars / post-media / stories: أي مستخدم مسجّل (نفس مستوى
  // الوصول الحالي لروابط Supabase الموقّعة) — والمسارات الجديدة
  // عشوائية فمفيش مسح بالتخمين.

  try {
    const signed = await presign("GET", b, path, null);
    return json({ url: signed });
  } catch {
    return json({ error: "misconfigured" }, 500);
  }
});
