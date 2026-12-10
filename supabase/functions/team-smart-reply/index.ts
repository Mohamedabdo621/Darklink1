// DARKLINK — ردود الفريق الذكية (Edge Function)
// تُستدعى فقط من سكربت نشاط الفريق (team_activity.py) على السيرفر.
// المصادقة: Authorization Bearer يجب أن يساوي SUPABASE_SERVICE_ROLE_KEY
// (سرّ السيرفر، يُقرأ من Deno.env) — لا JWT مستخدم، ولا صفوف في
// ai_conversations/ai_messages، ولا حدود يومية.
// الجسم: { persona, post_body, poll?: { question, options } }
// الرد: { reply, option? } أو { error }.
// المفاتيح تُقرأ من Supabase Secrets فقط (Deno.env) — لا توجد في الكود.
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  // Auth: shared secret stored in app_config (key team_reply_secret).
  // The cron script reads it via privileged SQL; app users cannot read
  // app_config (RLS). The Management API secrets endpoint only returns
  // digests and the env service key is a different format, so neither
  // can serve as the shared secret.
  const teamSecret = req.headers.get("x-team-secret") ?? "";
  if (!teamSecret) return json({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service);
  const { data: secRow } = await admin.from("app_config")
    .select("value").eq("key", "team_reply_secret").maybeSingle();
  const expected = secRow?.value as string | undefined;
  if (!expected || teamSecret !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  const body: Record<string, unknown> = await req.json().catch(() => ({}));
  const persona = typeof body.persona === "string" ? body.persona : "";
  const postBody = typeof body.post_body === "string"
    ? body.post_body.trim().slice(0, 1000)
    : "";
  const poll = body.poll && typeof body.poll === "object"
    ? body.poll as { question?: unknown; options?: unknown }
    : null;
  if (!persona || !postBody) return json({ error: "bad_request" }, 400);

  const system = (
    `أنت ${persona} اكتب ردًا واحدًا قصيرًا باللهجة المصرية على البوست التالي. ` +
    "القواعد: جملة أو جملتان فقط (أقل من 200 حرف)؛ الرد مرتبط بمحتوى البوست " +
    "تحديدًا وليس ردًا عامًا؛ طبيعي كأنك إنسان عادي في المجتمع؛ لا تذكر أنك " +
    "ذكاء اصطناعي أو بوت أو حساب رسمي أو عضو فريق؛ لا تبدأ بـ 'جميل أوي' أو " +
    "'حلو ده'؛ إيموجي واحد بحد أقصى."
  );

  let userText = `البوست: ${postBody}`;
  let wantJson = false;
  if (poll && Array.isArray(poll.options) && poll.options.length > 0) {
    wantJson = true;
    const opts = (poll.options as unknown[]).map(String);
    userText += `\nالاستطلاع: ${String(poll.question ?? "")}\nالخيارات:\n` +
      opts.map((o, i) => `${i}. ${o}`).join("\n") +
      "\nاختر الخيار الأنسب واذكره في ردك مع سبب قصير. " +
      "أجب بصيغة JSON فقط وبدون أي نص آخر: " +
      '{"option": رقم الخيار (يبدأ من 0), "reply": "ردك"}';
  }

  const endpoints: Record<string, { url: string; keyEnv: string; model: string }> = {
    gemini: {
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      keyEnv: "GEMINI_API_KEY",
      model: "gemini-3.5-flash-lite",
    },
    groq: {
      url: "https://api.groq.com/openai/v1/chat/completions",
      keyEnv: "GROQ_API_KEY",
      model: "openai/gpt-oss-20b",
    },
  };

  const failures: string[] = [];
  for (const provider of ["gemini", "groq"] as const) {
    const ep = endpoints[provider];
    const apiKey = Deno.env.get(ep.keyEnv) ?? "";
    if (!apiKey) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(ep.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: ep.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: userText },
          ],
          temperature: 0.8,
          max_completion_tokens: 200,
          ...(wantJson && provider === "gemini" ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: controller.signal,
      });
      const data: Record<string, unknown> = await res.json().catch(() => ({}));
      if (!res.ok) {
        failures.push(`${provider}: http ${res.status} ` +
          JSON.stringify(data).slice(0, 200));
        continue;
      }
      const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
      const content = choices?.[0]?.message?.content?.trim() ?? "";
      if (!content) { failures.push(`${provider}: empty reply`); continue; }
      if (wantJson) {
        try {
          const cleaned = content.trim()
            .replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
          const obj = JSON.parse(cleaned.slice(
            cleaned.indexOf("{"), cleaned.lastIndexOf("}") + 1));
          const opts = (poll!.options as unknown[]).map(String);
          let opt = Number(obj.option);
          if (!Number.isInteger(opt)) {
            const idx = opts.findIndex(
              (o) => o === String(obj.option ?? "").trim());
            if (idx >= 0) opt = idx;
          }
          const reply = String(obj.reply ?? "").replace(/\n/g, " ").trim();
          if (Number.isInteger(opt) && opt >= 0 && opt < opts.length && reply) {
            return json({ reply: reply.slice(0, 280), option: opt });
          }
        } catch (e) {
          failures.push(`${provider}: parse ${e instanceof Error ? e.message : "err"}` +
            ` raw=${content.slice(0, 120)}`);
        }
        continue;
      }
      return json({ reply: content.replace(/\n/g, " ").trim().slice(0, 280) });
    } catch (e) {
      failures.push(`${provider}: ${e instanceof Error ? e.name : "network"}`);
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return json({ error: "busy", failures }, 502);
});
