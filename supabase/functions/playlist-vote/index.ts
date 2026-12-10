import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))).map((byte) => byte.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const { entryId, vote, deviceId } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/i.test(String(entryId || ""))) return reply({ error: "Choose a valid playlist track" }, 400);
  if (!["fye", "aiight", "aint_it"].includes(vote)) return reply({ error: "Choose a valid vote" }, 400);
  if (typeof deviceId !== "string" || deviceId.length < 16 || deviceId.length > 128) return reply({ error: "A valid listener device is required" }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const entry = await db.from("global_playlist_tracks").select("id,playlist_id,global_playlists!inner(is_public)").eq("id", entryId).eq("global_playlists.is_public", true).maybeSingle();
  if (entry.error) return reply({ error: entry.error.message }, 500);
  if (!entry.data) return reply({ error: "Playlist track not found" }, 404);

  const voterHash = await sha256(`odiin-playlist-v1:${deviceId}`);
  const saved = await db.from("global_playlist_votes").upsert({ entry_id: entryId, voter_hash: voterHash, vote, updated_at: new Date().toISOString() }, { onConflict: "entry_id,voter_hash" });
  if (saved.error) return reply({ error: saved.error.message }, 500);

  const countVote = async (choice: string) => {
    const result = await db.from("global_playlist_votes").select("id", { count: "exact", head: true }).eq("entry_id", entryId).eq("vote", choice);
    if (result.error) throw result.error;
    return Number(result.count || 0);
  };
  try {
    const [fye, aiight, aintIt] = await Promise.all([countVote("fye"), countVote("aiight"), countVote("aint_it")]);
    const score = fye * 2 + aiight - aintIt;
    const updated = await db.from("global_playlist_tracks").update({ vote_fye_count: fye, vote_aiight_count: aiight, vote_aint_it_count: aintIt, vote_score: score }).eq("id", entryId);
    if (updated.error) return reply({ error: updated.error.message }, 500);
    return reply({ ok: true, vote, counts: { fye, aiight, aint_it: aintIt }, score, ranking_refresh: "every 3 hours" });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "The vote could not be counted" }, 500);
  }
});
