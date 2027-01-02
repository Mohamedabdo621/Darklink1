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
    .select("id, user_id, type, payload, push_sent_at")
    .eq("id", notification_id)
    .single();
  if (!notif) return json({ ok: true, skipped: "notif gone" });

  // Idempotency: claim this notification exactly once. A duplicate trigger
  // delivery / retry sees push_sent_at set and skips instead of double-push.
  // The claim is released below if Expo delivery itself fails, so a later
  // retry can still send.
  const { data: claimed } = await admin
    .from("notifications")
    .update({ push_sent_at: new Date().toISOString() })
    .eq("id", notification_id)
    .is("push_sent_at", null)
    .select("id");
  if (!claimed?.length) return json({ ok: true, skipped: "already sent" });
  const releaseClaim = async () => {
    await admin
      .from("notifications")
      .update({ push_sent_at: null })
      .eq("id", notification_id);
  };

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
  const senderId = (payload.sender_id ?? payload.from_user_id) as
    | string
    | undefined;
  if (senderId) {
    const { data: sender } = await admin
      .from("profiles")
      .select("identity_mode, share_info, share_photo, display_name, anonymous_alias, language")
      .eq("id", senderId)
      .single();
    if (sender) {
      senderName = shownName(sender as ProfileRow);
    }
  }

  const L = {
    ar: {
      new_message: [senderName || "DARKLINK", "وصلتك رسالة"],
      voice_note: [senderName || "DARKLINK", "رسالة صوتية"],
      post_like: [senderName || "DARKLINK", "أعجب بمنشورك"],
      post_comment: [senderName || "DARKLINK", "علّق على منشورك"],
      fallback: ["DARKLINK", "عندك إشعار جديد"],
    },
    en: {
      new_message: [senderName || "DARKLINK", "Sent you a message"],
      voice_note: [senderName || "DARKLINK", "Voice note"],
      post_like: [senderName || "DARKLINK", "Liked your post"],
      post_comment: [senderName || "DARKLINK", "Commented on your post"],
      fallback: ["DARKLINK", "You have a new notification"],
    },
  }[lang];
  const kind = typeof payload.kind === "string" ? payload.kind : "";
  const kindLabel: Record<string, string[]> = {
    new_story: [
      senderName || "DARKLINK",
      lang === "en" ? "Posted a new story" : "نزّل قصة جديدة",
    ],
    post_new: [
      senderName || "DARKLINK",
      lang === "en" ? "Posted something new" : "نشر منشوراً جديداً",
    ],
  };
  const [title0, body0] =
    kindLabel[kind] ??
    (L as Record<string, string[]>)[notif.type] ??
    L.fallback;
  const title = title0;
  let body = body0;

  // رسالة نصية جديدة: نعرض نص الرسالة نفسه في الإشعار
  // ("الاسم: نص الرسالة"، مقصوص ~110 حرف).
  // والرسايل المشفرة (E2EE — enc_version=1): النص العام بس برضه —
  // الـ body هنا ظرف مشفر، فعرضه كان هيسرّب نصًا مشفرًا بلا معنى
  // (ومعاه إشارة إن المحادثة مشفرة)، مش نص الرسالة.

  // رسالة نصية جديدة: نعرض نص الرسالة نفسه في الإشعار (مقصوص ~110 حرف).
  // الزناد يمرّر message_id الدقيق (من 2027-01-02) فنجلب نفس الرسالة،
  // لا أحدث رسالة — الرسايل السريعة/الصور كانت ممكن تعرض نص غلط.
  // إشعارات قديمة بلا message_id ترجع لأحدث رسالة نصية من المرسل.
  // أي رسالة مشفرة (enc_version غير فارغ) لا يُعرض منها أي محتوى أبدًا.
  if (notif.type === "new_message") {
    const convId = payload.conversation_id as string | undefined;
    const messageId = payload.message_id as string | undefined;
    let msg: { body?: string | null; enc_version?: number | null } | null =
      null;
    if (messageId) {
      const { data } = await admin
        .from("messages")
        .select("body, enc_version, conversation_id, sender_id, type")
        .eq("id", messageId)
        .maybeSingle();
      // لازم تطابق المحادثة والمرسل في الـ payload وإلا نتجاهلها.
      if (
        data &&
        data.type === "text" &&
        (!convId || data.conversation_id === convId) &&
        (!senderId || data.sender_id === senderId)
      ) {
        msg = data;
      }
    } else if (convId) {
      let q = admin
        .from("messages")
        .select("body, enc_version")
        .eq("conversation_id", convId)
        .eq("type", "text")
        .order("created_at", { ascending: false })
        .limit(1);
      if (senderId) q = q.eq("sender_id", senderId);
      const { data } = await q.maybeSingle();
      msg = data;
    }
    const text =
      msg && msg.enc_version != null
        ? ""
        : ((msg?.body ?? "") as string).replace(/\s+/g, " ").trim();
    if (text) {
      body = text.length > 110 ? text.slice(0, 110).trimEnd() + "…" : text;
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
    ...(notif.type === "new_message" || notif.type === "voice_note"
      ? {
          categoryId: "darklinkmessage",
          // إشعار واحد لكل محادثة: الرسالة الجديدة تحل محل القديمة
          // في الستارة (tag أندرويد + collapseId آيفون/الترانزيت)
          // بدل ما يظهر القديم والجديد مع بعض. كل محادثة ليها
          // إشعارها المستقل بزر الرد، فالرد على كذا شخص شغال.
          ...(payload.conversation_id
            ? {
                threadId: String(payload.conversation_id),
                tag: `conv-${String(payload.conversation_id)}`,
                collapseId: `conv-${String(payload.conversation_id)}`,
              }
            : {}),
        }
      : {
          // باقي الأنواع: إعادة إرسال نفس الإشعار تحل محل نفسها
          // بدل التكرار في الستارة.
          tag: `notif-${notif.id}`,
          collapseId: `notif-${notif.id}`,
        }),
    // أولوية عالية: إشعارات الرسائل لازم توصل وتتعرض فورًا
    // حتى والتطبيق مقفول، مش تتأجل في وضع توفير الطاقة.
    priority: "high",
    data: {
      type: notif.type,
      conversation_id: payload.conversation_id ?? null,
      sender_id: senderId ?? null,
      message_id: payload.message_id ?? null,
      notification_id: notif.id,
    },
  }));

  // Expo accepts at most 100 messages per request: chunk, collect tickets,
  // and prune tokens Expo reports as DeviceNotRegistered so dead devices
  // stop costing sends forever.
  const deadTokens: string[] = [];
  let sent = 0;
  let lastOut = "";
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    let res: Response;
    try {
      res = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chunk),
      });
    } catch {
      await releaseClaim();
      return json({ ok: false, error: "expo unreachable", sent }, 502);
    }
    lastOut = await res.text();
    if (!res.ok) {
      await releaseClaim();
      return json(
        { ok: false, error: "expo rejected", status: res.status, sent },
        502,
      );
    }
    sent += chunk.length;
    try {
      const parsed = JSON.parse(lastOut) as {
        data?: { status?: string; details?: { error?: string } }[];
      };
      (parsed.data ?? []).forEach((ticket, idx) => {
        if (
          ticket.status === "error" &&
          ticket.details?.error === "DeviceNotRegistered" &&
          chunk[idx]
        ) {
          deadTokens.push(chunk[idx].to);
        }
      });
    } catch {
      // Ticket parsing is best-effort; delivery already succeeded.
    }
  }
  if (deadTokens.length) {
    await admin
      .from("push_tokens")
      .delete()
      .eq("user_id", notif.user_id)
      .in("token", deadTokens);
  }
  return json({
    ok: true,
    sent,
    pruned_tokens: deadTokens.length,
    expo: lastOut.slice(0, 300),
  });
});
