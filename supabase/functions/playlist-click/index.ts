import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const { entryId, shareToken } = await req.json().catch(() => ({}));
  if (!entryId || !shareToken) return reply({ error: "entryId and shareToken are required" }, 400);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const result = await db.rpc("increment_global_playlist_click", { target_entry: entryId, target_share: shareToken });
  if (result.error) return reply({ error: result.error.message }, /not found/i.test(result.error.message) ? 404 : 500);
  return reply({ ok: true, play_count: Number(result.data) });
});
