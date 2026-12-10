import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const rows: Array<{ track_title: string; artist_text: string; started_at: string; duration_seconds: number | null; match_status: string }> = [];
  const pageSize = 1000;
  for (let from = 0; from < 100000; from += pageSize) {
    const page = await db.from("radio_airplay_events").select("track_title,artist_text,started_at,duration_seconds,match_status").order("started_at", { ascending: false }).range(from, from + pageSize - 1);
    if (page.error) return new Response(JSON.stringify({ error: page.error.message }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
    rows.push(...(page.data || []));
    if ((page.data || []).length < pageSize) break;
  }
  const groups = new Map<string, { title: string; artist: string; play_count: number; first_played_at: string; last_played_at: string; match_status: string }>();
  for (const event of rows) {
    const key = `${normalize(event.track_title)}|${normalize(event.artist_text)}`;
    const current = groups.get(key);
    if (current) { current.play_count += 1; current.first_played_at = event.started_at; if (event.match_status === "matched") current.match_status = "matched"; }
    else groups.set(key, { title: event.track_title, artist: event.artist_text, play_count: 1, first_played_at: event.started_at, last_played_at: event.started_at, match_status: event.match_status });
  }
  const tracks = [...groups.values()].sort((a, b) => b.play_count - a.play_count || new Date(b.last_played_at).valueOf() - new Date(a.last_played_at).valueOf());
  return new Response(JSON.stringify({ tracks, total_spins: rows.length, unique_titles: tracks.length, refreshed_at: new Date().toISOString() }), { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
