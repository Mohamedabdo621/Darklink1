// DARKLINK — إيميل تذاكر الدعم (Edge Function)
// التدفق: التطبيق يحفظ التذكرة أولاً (RLS + حد 5/يوم) ثم يستدعي
// الدالة بـ { ticket_id } مع JWT المستخدم. الدالة تقرأ التذكرة
// والإيميل (service role) وترسل عبر Brevo إلى Darklinksupport@gmail.com
// مع reply-to = إيميل المستخدم — فيرد أليكس من Gmail مباشرة.
// قاعدة صارمة: فشل الإيميل لا يفشل التذكرة — التذكرة محفوظة أصلاً،
// والدالة ترجع { emailed: false, email_error } فيشرح التطبيق للمستخدم
// إن التذكرة وصلت وهيردوا عليه. (المرسل Darklinksupport@gmail.com —
// لازم يتأكد كـ Sender في Brevo وإلا بيرفض الإرسال، وده بيتسجّل هنا.)
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPPORT_EMAIL = "Darklinksupport@gmail.com";

const CATEGORY_AR: Record<string, string> = {
  technical: "مشكلة تقنية",
  report: "بلاغ عن مستخدم",
  ban_appeal: "استئناف حظر",
  suggestion: "اقتراح",
  other: "أخرى",
};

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

interface TicketRow {
  id: string;
  user_id: string;
  category: string;
  body: string;
  status: string;
  created_at: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("DARKLINK_PUBLISHABLE_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const brevoKey = Deno.env.get("BREVO_API_KEY") ?? "";

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "unauthorized" }, 401);

    const { ticket_id } = (await req.json().catch(() => ({}))) as {
      ticket_id?: string;
    };
    if (!ticket_id) return json({ error: "ticket_id_required" }, 400);

    const admin = createClient(url, service);
    const { data: ticket, error: tErr } = await admin
      .from("support_tickets")
      .select("id, user_id, category, body, status, created_at")
      .eq("id", ticket_id)
      .maybeSingle();
    if (tErr || !ticket) return json({ error: "ticket_not_found" }, 404);
    const t = ticket as TicketRow;
    if (t.user_id !== user.id) return json({ error: "forbidden" }, 403);

    const { data: profile } = await admin
      .from("profiles")
      .select("display_name, anonymous_alias, identity_mode, share_info")
      .eq("id", user.id)
      .maybeSingle();
    const p = profile as {
      display_name?: string | null;
      anonymous_alias?: string | null;
      identity_mode?: string | null;
      share_info?: boolean | null;
    } | null;
    const shownName =
      p?.identity_mode === "public" && p?.share_info && p?.display_name
        ? p.display_name
        : (p?.anonymous_alias ?? "مستخدم");
    const { data: authUser } = await admin.auth.admin.getUserById(user.id);
    const userEmail = authUser?.user?.email ?? "";

    if (!brevoKey) {
      return json({
        emailed: false,
        email_error: "brevo_key_missing",
      });
    }

    const categoryAr = CATEGORY_AR[t.category] ?? t.category;
    const subject =
      `[DARKLINK دعم] ${categoryAr} — ${shownName} (${t.id.slice(0, 8)})`;
    const textBody =
      `تذكرة دعم جديدة من ${shownName}\n` +
      `الفئة: ${categoryAr}\n` +
      `إيميل المستخدم: ${userEmail || "غير معروف"}\n` +
      `معرّف المستخدم: ${user.id}\n` +
      `رقم التذكرة: ${t.id}\n` +
      `التاريخ: ${t.created_at}\n\n` +
      `${t.body}`;
    const htmlBody =
      `<p>تذكرة دعم جديدة من <b>${shownName}</b></p>` +
      `<p>الفئة: ${categoryAr}<br/>` +
      `إيميل المستخدم: ${userEmail || "غير معروف"}<br/>` +
      `معرّف المستخدم: ${user.id}<br/>` +
      `رقم التذكرة: ${t.id}<br/>` +
      `التاريخ: ${t.created_at}</p>` +
      `<p>${t.body.replace(/</g, "&lt;").replace(/\n/g, "<br/>")}</p>`;

    const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": brevoKey,
      },
      body: JSON.stringify({
        sender: { name: "DARKLINK Support", email: SUPPORT_EMAIL },
        to: [{ email: SUPPORT_EMAIL }],
        ...(userEmail ? { replyTo: { email: userEmail } } : {}),
        subject,
        textContent: textBody,
        htmlContent: htmlBody,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const brevoBody = await brevoRes.json().catch(() => ({})) as {
      messageId?: string;
      message?: string;
    };
    if (!brevoRes.ok) {
      return json({
        emailed: false,
        email_error: brevoBody.message ?? `brevo_http_${brevoRes.status}`,
      });
    }
    return json({ emailed: true, messageId: brevoBody.messageId ?? null });
  } catch (e) {
    return json({
      emailed: false,
      email_error: e instanceof Error ? e.message : "unknown_error",
    });
  }
});
