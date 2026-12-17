// DARKLINK — إرسال إشعار Push (Edge Function)
// تُستدعى من زناد قاعدة البيانات (pg_net) عند كل إشعار جديد.
// المصادقة: ترويسة x-push-secret تُقارن بسرّ Edge Function
// (PUSH_SECRET في Supabase Secrets) — لا JWT، ولا قراءة من app_config.
// الخصوصية: نص الرسالة نفسها يظهر في إشعار رسالة نصية جديدة —
// قرار صريح من أليكس (2026-11-29): النص يظهر على شاشة القفل.
// الرسائل الصوتية تظل باسم العرض فقط دون محتوى.
// الرسايل المشفرة (E2EE — enc_version=1): نص عام بس
// من غير محتوى أبدًا — الـ body المشفر مبيتعرضش في الإشعار.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface ProfileRow {
  identity_mode: string;
  share_info: boolean;
  share_photo: boolean;
  display_name: string | null;
  anonymous_alias: string;
  language: string;
  avatar_url: string | null;
}

function shownName(p: ProfileRow): string {
  return p.identity_mode === "public" && p.share_info
    ? (p.display_name ?? p.anonymous_alias)
    : p.anonymous_alias;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);

  // التحقق من السر المشترك (سرّ Edge Function، لا يُقرأ من app_config)
  const secret = req.headers.get("x-push-secret") ?? "";
  const expected = Deno.env.get("PUSH_SECRET") ?? "";
  // مقارنة ثابتة الزمن — السر ده هو المصادقة الوحيدة للدالة.
  let diff = secret.length ^ expected.length;
  for (let i = 0; i < Math.max(secret.length, expected.length); i++) {
    diff |= (secret.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  if (!expected || diff !== 0) {
    return json({ error: "unauthorized" }, 401);
  }

  const { notification_id } = await req.json().catch(() => ({}));
  if (!notification_id) return json({ error: "missing id" }, 400);

  const { data: notif } = await admin
    .from("notifications")
    .select("id, user_id, type, payload")
    .eq("id", notification_id)
    .single();
  if (!notif) return json({ ok: true, skipped: "notif gone" });

  // لغة المستلم + توكنات أجهزته + صوت الإشعار المختار
  const { data: recipient } = await admin
    .from("profiles")
    .select("language, notif_disabled, notif_sound")
    .eq("id", notif.user_id)
    .single();
  const lang = recipient?.language === "en" ? "en" : "ar";

  // صوت الإشعار المختار — قايمة مسموحة (ملفات .wav المحزومة في
  // التطبيق، نفس NOTIFICATION_SOUNDS في src/services/push.ts)؛
  // الأصوات 4/5/6 اتشالت نهائيًا بقرار Alex (2026-12-12) فمش في
  // القايمة: أي اختيار محفوظ ليها أو قيمة برّه القايمة بيرجع
  // للافتراضي #7 «بلبل» sound_7_bird.wav.
  // القناة لازم تطابق قنوات التطبيق: darklink-notifications-<رقم
  // الصوت>. إنشاء القناة نفسه شغل التطبيق على الجهاز
  // (setupNotificationChannel في push.ts بينشئ القناة الأساسية +
  // قناة لكل صوت من السبعة عند بدء التطبيق) — الخادم مبيقدرش
  // ينشئ قناة أندرويد؛ لو القناة مش موجودة على جهاز قديم،
  // أندرويد بيحط الإشعار في القناة الافتراضية.
  const SOUND_FILES = [
    "sound_1_calm.wav",
    "sound_2_pop.wav",
    "sound_3_rising.wav",
    "sound_7_bird.wav",
    "sound_8_bell.wav",
    "sound_9_knock.wav",
    "sound_10_sparkle.wav",
  ];
  const soundFile = SOUND_FILES.includes(
    (recipient as { notif_sound?: string } | null)?.notif_sound ?? "",
  )
    ? ((recipient as { notif_sound?: string }).notif_sound as string)
    : "sound_7_bird.wav";
  const soundNum = soundFile.match(/^sound_(\d+)_/)?.[1] ?? "7";
  const channelId = `darklink-notifications-${soundNum}`;

  // تفضيلات الإشعارات: لو المستلم عطّل نوع الإشعار ده من الإعدادات،
  // منبعتش Push (صف الإشعار نفسه في notifications بيتسجّل عادي —
  // الإشعار داخل التطبيق يفضل يظهر).
  const disabled =
    (recipient as { notif_disabled?: string[] } | null)?.notif_disabled ?? [];
  if (disabled.includes(notif.type)) {
    return json({ ok: true, skipped: "type disabled by user" });
  }

  const { data: tokens } = await admin
    .from("push_tokens")
    .select("token")
    .eq("user_id", notif.user_id);
  if (!tokens?.length) return json({ ok: true, skipped: "no tokens" });

  // اسم عرض المرسل (إن وجد) — من ملفه العام.
  const payload = (notif.payload ?? {}) as Record<string, unknown>;
  let senderName = "";
  let avatarImage: string | undefined;
  const senderId = (payload.sender_id ?? payload.from_user_id) as
    | string
    | undefined;
  if (senderId) {
    const { data: sender } = await admin
      .from("profiles")
      .select("identity_mode, share_info, share_photo, display_name, anonymous_alias, language, avatar_url")
      .eq("id", senderId)
      .single();
    if (sender) {
      senderName = shownName(sender as ProfileRow);
      // صورة المرسل كأيقونة كبيرة في الإشعار: رابط موقّع 1 ساعة من
      // حاوية avatars الخاصة (service_role يتجاوز RLS). عند الفشل أو
      // غياب الصورة لا نرسل صورة فينطبق الأيقونة الاحتياطية.
      // لا تُرفق الصورة أبدًا لو المرسل مخفي صورته (share_photo=false)
      // — وإلا الإشعار نفسه يكشف هويته.
      const avatarPath =
        (sender as ProfileRow).share_photo === false
          ? null
          : (sender as ProfileRow).avatar_url;
      if (avatarPath) {
        if (avatarPath.startsWith("http")) {
          avatarImage = avatarPath;
        } else {
          const { data: signed } = await admin.storage
            .from("avatars")
            .createSignedUrl(avatarPath, 3600);
          if (signed?.signedUrl) avatarImage = signed.signedUrl;
        }
      }
    }
  }

  const L = {
    ar: {
      new_message: ["💬 رسالة جديدة", senderName ? `${senderName} أرسل لك رسالة` : "وصلتك رسالة جديدة"],
      voice_note: ["🎤 رسالة صوتية", senderName ? `${senderName} أرسل لك رسالة صوتية` : "وصلتك رسالة صوتية"],
      post_like: ["❤️ إعجاب جديد", senderName ? `${senderName} أعجب بمنشورك` : "أعجب أحدهم بمنشورك"],
      post_comment: ["💬 تعليق جديد", senderName ? `${senderName} علّق على منشورك` : "علّق أحدهم على منشورك"],
      fallback: ["DARKLINK", "عندك إشعار جديد"],
    },
    en: {
      new_message: ["💬 New message", senderName ? `${senderName} sent you a message` : "You have a new message"],
      voice_note: ["🎤 Voice note", senderName ? `${senderName} sent you a voice note` : "You have a new voice note"],
      post_like: ["❤️ New like", senderName ? `${senderName} liked your post` : "Someone liked your post"],
      post_comment: ["💬 New comment", senderName ? `${senderName} commented on your post` : "Someone commented on your post"],
      fallback: ["DARKLINK", "You have a new notification"],
    },
  }[lang];
  const [title0, body0] =
    (L as Record<string, string[]>)[notif.type] ?? L.fallback;
  const title = title0;
  let body = body0;

  // رسالة نصية جديدة: نعرض نص الرسالة نفسه في الإشعار
  // ("الاسم: نص الرسالة"، مقصوص ~110 حرف).
  // والرسايل المشفرة (E2EE — enc_version=1): النص العام بس برضه —
  // الـ body هنا ظرف مشفر، فعرضه كان هيسرّب نصًا مشفرًا بلا معنى
  // (ومعاه إشارة إن المحادثة مشفرة)، مش نص الرسالة.

  // رسالة نصية جديدة: نعرض نص الرسالة نفسه في الإشعار
  // ("الاسم: نص الرسالة"، مقصوص ~110 حرف).
  // الزناد (notify_on_message) لا يمرّر message_id — الـ payload فيه
  // conversation_id و sender_id فقط — فنجلب أحدث رسالة نصية من المرسل
  // في نفس المحادثة (وهي عمليًا الرسالة التي أشعلت الزناد).
  // لو الرسالة مش نصية (صورة/فيديو) أو مشفرة (enc_version=1) أو لم
  // تُجلب، نبقي النص العام.
  if (notif.type === "new_message") {
    const convId = payload.conversation_id as string | undefined;
    if (convId) {
      let q = admin
        .from("messages")
        .select("body, enc_version")
        .eq("conversation_id", convId)
        .eq("type", "text")
        .order("created_at", { ascending: false })
        .limit(1);
      if (senderId) q = q.eq("sender_id", senderId);
      const { data: msg } = await q.maybeSingle();
      const text =
        msg && (msg as { enc_version?: number }).enc_version === 1
          ? ""
          : ((msg?.body ?? "") as string).replace(/\s+/g, " ").trim();
      if (text) {
        const clipped =
          text.length > 110 ? text.slice(0, 110).trimEnd() + "…" : text;
        body = senderName ? `${senderName}: ${clipped}` : clipped;
      }
    }
  }

  const messages = tokens.map((t) => ({
    to: t.token,
    title,
    body,
    // الصوت المختار (ملف .wav — شغال على أندرويد وiOS؛ الـ mp3
    // مبيشتغلش كصوت إشعار على iOS). الصوت شغال دايمًا من غير مفتاح.
    sound: soundFile,
    // قناة أندرويد — لازم تطابق NOTIFICATION_CHANNEL_ID في
    // التطبيق (src/services/push.ts): اهتزاز خفيف + صوت الملف.
    // القناة بتتإنشى عند بدء التطبيق.
    channelId,
    // فئة الرد من الإشعار (زر "رد" مع حقل نص) — للرسائل النصية فقط
    // بدون شرطة في الاسم: Expo تحذر أن '-' في معرّف الفئة قد يمنع
    // ظهور الأزرار على أندرويد — والتطبيق يسجّل نفس الاسم.
    ...(notif.type === "new_message"
      ? { categoryId: "darklinkmessage" }
      : {}),
    // صورة المرسل في الإشعار (richContent) — لأنواع الإشعارات التي لها
    // مرسل فقط. أندرويد يعرضها
    // كأيقونة كبيرة بدل largeIcon الافتراضي.
    ...((notif.type === "new_message" ||
      notif.type === "voice_note") && avatarImage
      ? { richContent: { image: avatarImage } }
      : {}),
    data: {
      type: notif.type,
      conversation_id: payload.conversation_id ?? null,
    },
  }));

  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(messages),
  });
  const out = await res.text();
  return json({ ok: true, sent: messages.length, expo: out.slice(0, 300) });
});
