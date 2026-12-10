import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("Authorization") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const token = auth.replace(/^Bearer\s+/i, "");
  const { data: userResult, error: userError } = await admin.auth.getUser(token);
  if (userError || !userResult.user) return reply({ error: "Unauthorized" }, 401);
  const { messageId } = await req.json().catch(() => ({}));
  if (!messageId) return reply({ error: "messageId is required" }, 400);
  const { data: message, error: findError } = await admin.from("artist_chat_messages")
    .select("id,artist_id,attachment_bucket,attachment_path").eq("id", messageId).maybeSingle();
  if (findError) return reply({ error: findError.message }, 500);
  if (!message || message.artist_id !== userResult.user.id) return reply({ error: "Message not found" }, 404);
  if (message.attachment_bucket && message.attachment_path) {
    const removed = await admin.storage.from(message.attachment_bucket).remove([message.attachment_path]);
    if (removed.error) return reply({ error: "The attachment could not be removed; the message was kept." }, 500);
  }
  const deleted = await admin.from("artist_chat_messages").delete().eq("id", message.id).eq("artist_id", userResult.user.id);
  if (deleted.error) return reply({ error: deleted.error.message }, 500);
  return reply({ ok: true });
});
