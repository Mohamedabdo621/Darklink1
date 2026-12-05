// DARKLINK — رد تلقائي على رسائل الخاص الواصلة لحسابات الفريق
// تُستدعى من زناد قاعدة البيانات (pg_net) عند كل رسالة نصية جديدة.
// المصادقة: ترويسة x-push-secret تُقارن بسرّ Edge Function
// (PUSH_SECRET في Supabase Secrets — نفس سرّ push-send) — لا JWT.
// السلوك: تنام 15–20 ثانية عشوائيًا (عشان الرد يبان بشري مش فوري)،
// ثم تولّد ردًا بالعامية المصرية عبر Gemini (والبديل Groq)، وتدخله
// في messages باسم حساب الفريق. لا تذكر أسماء مزودي الذكاء الاصطناعي أبدًا.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// كلمات إساءة/سبام شائعة — لو الرسالة فيها أي منها، لا رد إطلاقًا.
const BLOCKED = [
  "كسمك", "كس امك", "يابن الكلب", "يابن الوسخة", "يا كلب", "يا حيوان",
  "fuck", "shit", "bitch", "whore", "slut", "dick", "pussy",
  "http://", "https://", "t.me/", "bit.ly", "اربح", "اكسب فلوس",
];

function isAbusive(body: string): boolean {
  const low = body.toLowerCase();
  return BLOCKED.some((w) => low.includes(w));
}

const FACTS = `معلومات رسمية عن تطبيق DARKLINK (استخدمها فقط عند الحاجة، ولا تخترع غيرها):
- التطبيق مجاني تمامًا؛ التحميل من https://darklinkeg.vercel.app
- أكواد الهدايا الرسمية: DARKLINK100 يعطي 100 جوهرة لأول 100 شخص، وDARKLINKVIP يعطي VIP شهر كامل لأول 5 أشخاص. لا توجد أكواد أخرى ولا جواهر مجانية غيرها.
- نظام الإحالة: اللي يدعو صديق يسجل بكوده ياخد 50 جوهرة، والصديق ياخد 25 جوهرة ترحيب.
- باقات الجواهر: 100 جوهرة بـ 49 جنيه، 500 بـ 199، 1000 بـ 349، 5000 بـ 1499. الشراء يدوي عبر فودافون كاش أو اتصالات كاش من المتجر داخل التطبيق.
- VIP: فضي بـ 500 جوهرة وذهبي بـ 1000 جوهرة، لمدة 30 يومًا.
- التسجيل من سن 16 سنة فأكثر. الدعم: Darklinksupport@gmail.com أو قناة التليجرام https://t.me/darklink_app
- مميزات التطبيق: هويتان في حساب واحد (عامة باسمك وصورتك، ومجهولة باسم مستعار فقط)، شات، مجتمع وبوستات واستطلاعات، هدايا، مكافأة يومية ومهام.`;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);

  const secret = req.headers.get("x-push-secret") ?? "";
  const expected = Deno.env.get("PUSH_SECRET") ?? "";
  if (!expected || secret !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  const { message_id } = await req.json().catch(() => ({}));
  if (!message_id) return json({ error: "missing id" }, 400);

  // ---- قراءة الرسالة المشغّلة ----
  const { data: msg } = await admin
    .from("messages")
    .select("id, conversation_id, sender_id, type, body, created_at")
    .eq("id", message_id)
    .maybeSingle();
  if (!msg) return json({ ok: true, skipped: "message gone" });

  // ---- الفحص المبكر (طبقة حماية ثانية بعد التريجر) ----
  if (msg.type !== "text") return json({ ok: true, skipped: "not text" });
  const body = (msg.body ?? "").trim();
  if (!body || body.length > 2000) {
    return json({ ok: true, skipped: "bad body" });
  }
  if (isAbusive(body)) return json({ ok: true, skipped: "abusive" });

  const { data: sender } = await admin
    .from("profiles")
    .select("email")
    .eq("id", msg.sender_id)
    .maybeSingle();
  if (!sender) return json({ ok: true, skipped: "no sender" });
  if ((sender.email ?? "").includes("+team")) {
    return json({ ok: true, skipped: "sender is team" }); // لا حلقة
  }

  const { data: conv } = await admin
    .from("conversations")
    .select("user_a, user_b")
    .eq("id", msg.conversation_id)
    .maybeSingle();
  if (!conv) return json({ ok: true, skipped: "no conversation" });
  const teamId = conv.user_a === msg.sender_id ? conv.user_b : conv.user_a;
  const { data: team } = await admin
    .from("profiles")
    .select("id, email, display_name")
    .eq("id", teamId)
    .maybeSingle();
  if (!team || !(team.email ?? "").includes("+team")) {
    return json({ ok: true, skipped: "recipient not team" });
  }

  // ---- النوم 15–20 ثانية عشوائيًا (رد بشري، مش فوري) ----
  const delayMs = 15000 + Math.floor(Math.random() * 5000);
  await sleep(delayMs);

  // ---- تجميع الدفعة: لو وصلت رسالة أحدث من نفس المرسل بعد المشغّلة، تخطَّ ----
  const { data: newer } = await admin
    .from("messages")
    .select("id")
    .eq("conversation_id", msg.conversation_id)
    .eq("sender_id", msg.sender_id)
    .gt("created_at", msg.created_at)
    .eq("is_deleted", false)
    .limit(1);
  if (newer?.length) {
    return json({ ok: true, skipped: "superseded by newer message" });
  }
  // لو فيه رد فريق أصلًا بعد المشغّلة (استدعاء مكرر)، تخطَّ
  const { data: alreadyReplied } = await admin
    .from("messages")
    .select("id")
    .eq("conversation_id", msg.conversation_id)
    .eq("sender_id", teamId)
    .gt("created_at", msg.created_at)
    .eq("is_deleted", false)
    .limit(1);
  if (alreadyReplied?.length) {
    return json({ ok: true, skipped: "already replied" });
  }

  // ---- سياق المحادثة: آخر 6 رسائل ----
  const { data: history } = await admin
    .from("messages")
    .select("sender_id, body")
    .eq("conversation_id", msg.conversation_id)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(6);
  const historyAsc = (history ?? []).reverse().map((m) => ({
    role: (m.sender_id === teamId ? "assistant" : "user") as
      | "assistant"
      | "user",
    content: (m.body ?? "").slice(0, 500),
  }));

  // ---- موديل Gemini من app_config (والبديل Groq) ----
  const { data: cfgRows } = await admin
    .from("app_config")
    .select("key, value")
    .in("key", ["ai_model_gemini", "ai_model_groq"]);
  const cfg: Record<string, string> = {};
  for (const r of cfgRows ?? []) cfg[r.key] = r.value;

  const teamName = team.display_name ?? "فريق DARKLINK";
  const systemContent =
    `أنت «${teamName}»، عضو رسمي في فريق تطبيق DARKLINK بترد على رسائل المستخدمين في الخاص.\n` +
    `اتكلم بالعامية المصرية الطبيعية زي أي بني آدم بيكتب على الموبايل: جمل قصيرة، كلمات زي "أهلًا"، "تمام"، "أيوه"، "بص"، "يعني"، واستخدم إيموجي خفيف من حين لآخر (واحد أو اتنين بالكتير).\n` +
    `الرد قصير: جملة أو جملتين غالبًا، وتلاتة بالكتير لو السؤال محتاج شرح. نوّع صياغتك وماتكررش نفس الردود.\n` +
    `مهم جدًا: لا تذكر أبدًا أنك ذكاء اصطناعي ولا أي اسم مزود (Gemini أو Groq أو غيره)، ولا تدّعي أنك شخص حقيقي باسم حقيقي — أنت عضو من الفريق وخلاص.\n` +
    `لا تعد بأي جواهر أو VIP مجاني غير الأكواد الرسمية المذكورة. لو المستخدم طلب حاجة مش موجودة في التطبيق، قوله بصراحة إنها مش متاحة حاليًا.\n` +
    `لو المستخدم بيسأل عن مشكلة تقنية، اسأله يوضحها ووجّهه للدعم لو محتاجة متابعة.\n\n` +
    FACTS;

  const endpoints = [
    {
      name: "gemini",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      keyEnv: "GEMINI_API_KEY",
      model: cfg.ai_model_gemini ?? "gemini-3.5-flash-lite",
    },
    {
      name: "groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      keyEnv: "GROQ_API_KEY",
      model: cfg.ai_model_groq ?? "openai/gpt-oss-20b",
    },
  ];

  let replyText: string | null = null;
  const failures: string[] = [];
  for (const ep of endpoints) {
    const apiKey = Deno.env.get(ep.keyEnv) ?? "";
    if (!apiKey) {
      failures.push(`${ep.name}: missing key`);
      continue;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(ep.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: ep.model,
          messages: [
            { role: "system", content: systemContent },
            ...historyAsc,
          ],
          temperature: 0.9,
          max_completion_tokens: 200,
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const content =
          data.choices?.[0]?.message?.content?.trim() ?? "";
        if (content) {
          replyText = content.slice(0, 500);
          break;
        }
        failures.push(`${ep.name}: empty reply`);
      } else {
        failures.push(
          `${ep.name}: http ${res.status} ${JSON.stringify(data?.error ?? data).slice(0, 200)}`,
        );
      }
    } catch (e) {
      failures.push(`${ep.name}: ${e instanceof Error ? e.name : "network"}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // احتياطي أخير لو المزوّدان فشلا: رد ترحيبي قصير متنوع (مش صامت)
  if (!replyText) {
    const fallbacks = [
      "أهلًا بيك في DARKLINK! 👋 قولي محتاج إيه وأنا معاك.",
      "أهلًا! نورت التطبيق 😊 تحب أساعدك في إيه؟",
      "أهلًا بيك! 👋 قولي سؤالك وأنا أرد عليك على طول.",
    ];
    replyText = fallbacks[Math.floor(Math.random() * fallbacks.length)];
  }

  // ---- إدخال الرد باسم حساب الفريق ----
  const { data: inserted, error: insErr } = await admin
    .from("messages")
    .insert({
      conversation_id: msg.conversation_id,
      sender_id: teamId,
      type: "text",
      body: replyText,
    })
    .select("id")
    .single();
  if (insErr || !inserted) {
    return json({ ok: false, error: "insert failed", detail: insErr?.message ?? null }, 502);
  }

  return json({
    ok: true,
    replied: true,
    reply_id: inserted.id,
    delay_ms: delayMs,
    failures,
  });
});
