import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const EXPECTED_KEY_HASH = "fe44de10e16e8bc48e0ba8621a33a23546fe7cabd6b85a6c5acc34a2f6d8267a";
const cors = { "Access-Control-Allow-Origin": "https://otsglobalradio.com", "Access-Control-Allow-Headers": "apikey, content-type, x-ots-radio-key" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))).map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const supplied = req.headers.get("x-ots-radio-key") || "";
  if (!supplied || await sha256(supplied) !== EXPECTED_KEY_HASH) return reply({ error: "Unauthorized" }, 401);
  const payload = await req.json().catch(() => ({}));
  const title = String(payload.title || "").trim();
  const artist = String(payload.artist || "").trim();
  const sourceEventId = String(payload.sourceEventId || "").trim();
  const startedAt = new Date(payload.startedAt || Date.now());
  if (!title || !artist || !sourceEventId || Number.isNaN(startedAt.valueOf())) return reply({ error: "Valid title, artist, sourceEventId, and startedAt are required" }, 400);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let query = db.from("recordings").select("id,owner_artist_id,title,primary_artist,isrc").is("archived_at", null).limit(50);
  query = payload.isrc ? query.eq("isrc", String(payload.isrc).replace(/[-\s]/g, "").toUpperCase()) : query.ilike("title", title);
  const found = await query;
  if (found.error) return reply({ error: found.error.message }, 500);
  const wantedTitle = normalize(title), wantedArtist = normalize(artist);
  const match = (found.data || []).find((row) => normalize(row.title) === wantedTitle && (normalize(row.primary_artist) === wantedArtist || normalize(row.primary_artist).includes(wantedArtist) || wantedArtist.includes(normalize(row.primary_artist)))) || null;
  const row = { station: "OTS Global Radio", source: "live365", source_event_id: sourceEventId, track_title: title, artist_text: artist, isrc: payload.isrc || null, recording_id: match?.id || null, artist_id: match?.owner_artist_id || null, started_at: startedAt.toISOString(), duration_seconds: Number.isFinite(Number(payload.durationSeconds)) ? Math.round(Number(payload.durationSeconds)) : null, match_status: match ? "matched" : "unmatched", raw_metadata: payload };
  const saved = await db.from("radio_airplay_events").upsert(row, { onConflict: "source_event_id", ignoreDuplicates: true }).select("id,match_status,recording_id,artist_id").maybeSingle();
  if (saved.error) return reply({ error: saved.error.message }, 500);
  return reply({ ok: true, duplicate: !saved.data, event: saved.data, matched: !!match });
});
