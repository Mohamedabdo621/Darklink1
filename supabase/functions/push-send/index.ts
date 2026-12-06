// DARKLINK — إرسال إشعار Push (Edge Function)
// تُستدعى من زناد قاعدة البيانات (pg_net) عند كل إشعار جديد.
// المصادقة: ترويسة x-push-secret تُقارن بسرّ Edge Function
// (PUSH_SECRET في Supabase Secrets) — لا JWT، ولا قراءة من app_config.
// الخصوصية: نص الرسالة نفسها يظهر في إشعار رسالة نصية جديدة —
// قرار صريح من أليكس (2026-11-29): النص يظهر على شاشة القفل.
// الرسائل الصوتية تظل باسم العرض فقط دون محتوى.
// الرسايل المشفرة (E2EE — enc_version=1) والشات الشبح: نص عام بس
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
  if (!expected || secret !== expected) {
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

  // لغة المستلم + توكنات أجهزته
  const { data: recipient } = await admin
    .from("profiles")
    .select("language, notif_disabled")
    .eq("id", notif.user_id)
    .single();
  const lang = recipient?.language === "en" ? "en" : "ar";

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

  // اسم عرض المرسل (إن وجد) — يتبع نطاق المحادثة لا هوية المرسل الحالية:
  // في محادثة شبح يظهر الاسم الشبحي فقط، ونص عام من غير محتوى الرسالة.
  const payload = (notif.payload ?? {}) as Record<string, unknown>;
  let senderName = "";
  let avatarImage: string | undefined;
  // نطاق المحادثة (عام/شبح) — يحدد الاسم المعروض وعلامة 🕶 في العنوان
  // وما إذا كانت صورة المرسل تُرفق أصلًا.
  let convScope = "public";
  const senderId = (payload.sender_id ?? payload.from_user_id) as
    | string
    | undefined;
  if (senderId) {
    // المرسل الشبح: sender_id هو الـ ghost_id — الاسم من
    // ghost_identities (service_role)، ومن غير صورة أبدًا.
    const { data: ghost } = await admin
      .from("ghost_identities")
      .select("ghost_alias")
      .eq("ghost_id", senderId)
      .maybeSingle();
    if (ghost) {
      senderName = (ghost as { ghost_alias?: string }).ghost_alias ?? "";
      convScope = "ghost";
    } else {
      const { data: sender } = await admin
        .from("profiles")
        .select("identity_mode, share_info, share_photo, display_name, anonymous_alias, language, avatar_url")
        .eq("id", senderId)
        .single();
      if (sender) {
        const convId0 = payload.conversation_id as string | undefined;
        if (convId0) {
          const { data: conv } = await admin
            .from("conversations")
            .select("scope, is_ghost")
            .eq("id", convId0)
            .single();
          convScope =
            conv?.is_ghost || conv?.scope === "ghost" ? "ghost" : "public";
          senderName =
            convScope === "ghost"
              ? sender.anonymous_alias
              : shownName(sender as ProfileRow);
        } else {
          senderName = shownName(sender as ProfileRow);
        }
        // صورة المرسل كأيقونة كبيرة في الإشعار: رابط موقّع 1 ساعة من
        // حاوية avatars الخاصة (service_role يتجاوز RLS). عند الفشل أو
        // غياب الصورة لا نرسل صورة فينطبق الأيقونة الاحتياطية.
        // لا تُرفق الصورة أبدًا في الشات الشبح، ولا لو المرسل مخفي
        // صورته (share_photo=false) — وإلا الإشعار نفسه يكشف هويته.
        const avatarPath =
          convScope === "ghost" ||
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
  // علامة الهوية في العنوان (اختيار أليكس 2026-12-01): الشات الشبح
  // عنوانه 🕶، والعام يفضل زي ما هو.
  let title = title0;
  if (convScope === "ghost" && title0.includes(" ")) {
    title = "🕶 " + title0.slice(title0.indexOf(" ") + 1);
  }
  let body = body0;

  // رسالة نصية جديدة: نعرض نص الرسالة نفسه في الإشعار
  // ("الاسم: نص الرسالة"، مقصوص ~110 حرف) — إلا في الشات الشبح:
  // هناك النص العام فقط (الاسم الشبحي + "أرسل لك رسالة") من غير أي
  // محتوى، عشان الإشعار نفسه ميسرّبش حاجة عن الشبح.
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
  if (notif.type === "new_message" && convScope !== "ghost") {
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
    sound: "default",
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
