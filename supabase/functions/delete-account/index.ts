// DARKLINK — حذف الحساب نهائيًا (Edge Function)
// تتحقق من هوية الطالب من الـ JWT ثم تحذف مستخدم Auth بالخدمة،
// فيتسلسل الحذف إلى الملف والمحفظة والمحادثات (ON DELETE CASCADE).
// قبل حذف المستخدم: بتجمع كل مسارات ملفاته من قاعدة البيانات
// (الصور/الفيديو/الصوت/الستوري/إثباتات الدفع/الصورة الشخصية) وبتمسحها
// من الـ Storage — وإلا الملفات دي كانت بتفضل يتيمة بعد حذف الحساب.
// فشل مسح ملف مش بيوقف حذف الحساب (بيتسجّل في اللوج بس).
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

/** كل مسارات ملفات المستخدم، مجمّعة بالـ bucket — من صفوف قاعدة
 *  البيانات (المسارات مخزّنة فيها)، زائد قائمة مجلد المستخدم في
 *  avatars و stories (ملفاته هناك دايمًا تحت <user_id>/...). */
async function collectUserFilePaths(
  admin: AdminClient,
  userId: string,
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
  // + thumbnail_path (غلاف الفيديو -> chat-media)
  const { data: msgs } = await admin
    .from("messages")
    .select("type, media_path, thumbnail_path")
    .eq("sender_id", userId);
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
): Promise<void> {
  const paths = await collectUserFilePaths(admin, userId);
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

  // 1) مسح ملفات التخزين الأول — المسارات بتتجمع من صفوف قاعدة
  // البيانات، ولو حذفنا المستخدم الأول الـ CASCADE كان هيمسح الصفوف
  // دي قبل ما نعرف المسارات. أي فشل هنا مش بيوقف حذف الحساب.
  try {
    await deleteUserFiles(admin, user.id);
  } catch (e) {
    console.error(`[delete-account] storage cleanup failed: ${String(e)}`);
  }

  // 2) حذف صف الملف الشخصي صراحة — من بعد هجرة الهوية المجهولة
  // (20261205130000) مفيش CASCADE من auth.users لـ profiles (الـ FK
  // اتشال عشان صفوف الهوية المجهولة id بتاعها مش مستخدم Auth)، فحذف
  // مستخدم Auth لوحده كان هيسيب الصف والهوية المجهولة والمحفظة وكل
  // حاجة مربوطة بيهم. حذف الصف هنا بيعمل CASCADE لكل ده (منهم صف
  // الهوية المجهولة عن طريق owner_id). أي فشل هنا بيوقف الحذف قبل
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
