import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return reply({ error: "Sign in required" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const auth = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });
  const userResult = await auth.auth.getUser();
  const user = userResult.data.user;
  if (userResult.error || !user) return reply({ error: "Invalid or expired session" }, 401);

  const isAdmin = user.app_metadata?.role === "admin";
  if (!isAdmin) {
    const profile = await admin.from("artist_profiles").select("tier,account_status").eq("id", user.id).maybeSingle();
    if (profile.error) return reply({ error: profile.error.message }, 500);
    if (profile.data?.account_status !== "active") return reply({ error: "An active artist account is required" }, 403);
  }

  const messages = await admin.from("artist_chat_messages").select("id,artist_id,body,attachment_bucket,attachment_path,attachment_name,attachment_mime,created_at").order("created_at", { ascending: true }).limit(200);
  if (messages.error) return reply({ error: messages.error.message }, 500);
  const artistIds = [...new Set((messages.data || []).map((message) => message.artist_id))];
  const profiles = artistIds.length ? await admin.from("artist_profiles").select("id,artist_name").in("id", artistIds) : { data: [], error: null };
  if (profiles.error) return reply({ error: profiles.error.message }, 500);
  const names = new Map((profiles.data || []).map((profile) => [profile.id, profile.artist_name]));

  const output = await Promise.all((messages.data || []).map(async (message) => {
    let attachment_url: string | null = null;
    if (message.attachment_bucket && message.attachment_path) {
      const signed = await admin.storage.from(message.attachment_bucket).createSignedUrl(message.attachment_path, 3600);
      attachment_url = signed.data?.signedUrl || null;
    }
    return { ...message, artist_name: names.get(message.artist_id) || "Artist", attachment_url };
  }));
  return reply({ messages: output });
});
