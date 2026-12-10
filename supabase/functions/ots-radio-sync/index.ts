import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const EXPECTED_KEY_HASH = "92dff7c16f052ec580f7501e99832b44edc83b8f2fd7ad5c5ce7aa3cde354331";
const stationPage = "https://live365.com/station/OTS-RADIO-a66914";
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))).map((b) => b.toString(16).padStart(2, "0")).join("");
const decode = (value: string) => value.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const plain = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "\n"));
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

type StationTrack = { title: string; artist: string; start: string | null; duration: number | null };

function serializedTracks(html: string): { current: StationTrack | null; tracks: StationTrack[] } {
  const payloads = [...html.matchAll(/streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/g)];
  for (const payload of payloads) {
    try {
      const decoded = JSON.parse(payload[1]);
      const flat = JSON.parse(decoded);
      if (!Array.isArray(flat)) continue;
      const decodeTrack = (value: unknown): StationTrack | null => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return null;
        const row: Record<string, unknown> = {};
        for (const [encodedKey, encodedValue] of Object.entries(value as Record<string, unknown>)) {
          if (!/^_\d+$/.test(encodedKey)) continue;
          const key = flat[Number(encodedKey.slice(1))];
          const resolved = typeof encodedValue === "number" ? flat[encodedValue] : encodedValue;
          if (typeof key === "string") row[key] = resolved;
        }
        const title = typeof row.title === "string" ? row.title.trim() : "";
        const artist = typeof row.artist === "string" ? row.artist.trim() : "";
        if (!title || !artist) return null;
        return { title, artist, start: typeof row.start === "string" ? row.start : null, duration: Number.isFinite(Number(row.duration)) ? Math.round(Number(row.duration)) : null };
      };
      const currentKey = flat.findIndex((value) => value === "currentTrack");
      const historyKey = flat.findIndex((value) => value === "lastPlayed");
      const current = currentKey >= 0 ? decodeTrack(flat[currentKey + 1]) : null;
      const historyRefs = historyKey >= 0 && Array.isArray(flat[historyKey + 1]) ? flat[historyKey + 1] : [];
      const history = historyRefs.map((ref: unknown) => decodeTrack(typeof ref === "number" ? flat[ref] : ref)).filter((track: StationTrack | null): track is StationTrack => !!track);
      if (current || history.length) {
        const unique = new Map<string, StationTrack>();
        for (const track of [...history, ...(current ? [current] : [])]) unique.set(`${track.start}|${normalize(track.title)}|${normalize(track.artist)}`, track);
        return { current, tracks: [...unique.values()] };
      }
    } catch {
      // Live365 streams unrelated React Router payloads too; keep looking.
    }
  }
  return { current: null, tracks: [] };
}

function semanticCurrent(html: string): StationTrack | null {
  const segment = html.match(/<h2[^>]*>\s*Now playing\s*<\/h2>([\s\S]*?)<h2[^>]*>\s*Last played\s*<\/h2>/i)?.[1] || "";
  const values = plain(segment).split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).filter((line) => !/^(now playing|listen live|share|play|pause)$/i.test(line));
  const title = values[0] || "", artist = values[1] || "";
  if (!title || !artist) return null;
  const pair = new RegExp(`\\\\"${escapeRegex(title)}\\\\",\\\\"${escapeRegex(artist)}\\\\",\\\\"([^"\\\\]+)\\\\",\\d+,(\\d+(?:\\.\\d+)?)`);
  const metadata = html.match(pair);
  return { title, artist, start: metadata?.[1] || null, duration: metadata?.[2] ? Math.round(Number(metadata[2])) : null };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const supplied = req.headers.get("x-ots-radio-sync-key") || "";
  if (!supplied || await sha256(supplied) !== EXPECTED_KEY_HASH) return reply({ error: "Unauthorized" }, 401);
  const live = await fetch(stationPage, { headers: { "user-agent": "ODIIN-Distro/1.0 radio catalog sync" } });
  if (!live.ok) return reply({ error: `Live365 returned ${live.status}` }, 502);
  const html = await live.text();
  const serialized = serializedTracks(html);
  const fallback = semanticCurrent(html);
  const tracks = serialized.tracks.length ? serialized.tracks : fallback ? [fallback] : [];
  const current = serialized.current || fallback || tracks.at(-1) || null;
  if (!current || !tracks.length) return reply({ error: "Live365 did not return a current title and artist" }, 502);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const recordings = await db.from("recordings").select("id,owner_artist_id,title,primary_artist").is("archived_at", null);
  if (recordings.error) return reply({ error: recordings.error.message }, 500);
  let inserted = 0;
  for (const track of tracks) {
    const parsedStart = track.start ? new Date(track.start) : null;
    if (!parsedStart || Number.isNaN(parsedStart.valueOf())) continue;
    const match = (recordings.data || []).find((row) => normalize(row.title) === normalize(track.title) && (normalize(row.primary_artist) === normalize(track.artist) || normalize(row.primary_artist).includes(normalize(track.artist)) || normalize(track.artist).includes(normalize(row.primary_artist)))) || null;
    const sourceEventId = await sha256(`live365:a66914:${parsedStart.toISOString()}:${track.title}:${track.artist}`);
    const saved = await db.from("radio_airplay_events").upsert({ station: "OTS Global Radio", source: "live365", source_event_id: sourceEventId, track_title: track.title, artist_text: track.artist, recording_id: match?.id || null, artist_id: match?.owner_artist_id || null, started_at: parsedStart.toISOString(), duration_seconds: track.duration, match_status: match ? "matched" : "unmatched", raw_metadata: { title: track.title, artist: track.artist, startedAt: parsedStart.toISOString(), durationSeconds: track.duration, stationPage } }, { onConflict: "source_event_id", ignoreDuplicates: true }).select("id").maybeSingle();
    if (saved.error) return reply({ error: saved.error.message }, 500);
    if (saved.data) inserted += 1;
  }
  return reply({ ok: true, inserted, inspected: tracks.length, title: current.title, artist: current.artist });
});
