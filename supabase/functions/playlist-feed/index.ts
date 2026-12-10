import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const { shareToken } = await req.json().catch(() => ({}));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const playlistListResult = await db.from("global_playlists").select("id,name,share_token,created_at").eq("is_public", true).order("created_at", { ascending: true });
  if (playlistListResult.error) return reply({ error: playlistListResult.error.message }, 500);
  const playlists = playlistListResult.data || [];
  const selectedPlaylist = shareToken ? playlists.find((playlist) => playlist.share_token === shareToken) : playlists[0];
  if (!selectedPlaylist) return reply({ error: "Playlist not found" }, 404);
  const tracksResult = await db.from("global_playlist_tracks").select("id,recording_id,artist_id,position,play_count,artwork_bucket,artwork_path,is_recommended,vote_fye_count,vote_aiight_count,vote_aint_it_count,vote_score,ranked_position,ranked_at")
    .eq("playlist_id", selectedPlaylist.id).order("ranked_position", { ascending: true, nullsFirst: false }).order("position", { ascending: true });
  if (tracksResult.error) return reply({ error: tracksResult.error.message }, 500);
  const rows = tracksResult.data || [];
  const recordingIds = [...new Set(rows.map((row) => row.recording_id))];
  const artistIds = [...new Set(rows.map((row) => row.artist_id))];
  const [recordings, profiles, epks, releaseTracks] = await Promise.all([
    recordingIds.length ? db.from("recordings").select("id,title,primary_artist,master_path").in("id", recordingIds) : Promise.resolve({ data: [], error: null }),
    artistIds.length ? db.from("artist_profiles").select("id,artist_name,avatar_path").in("id", artistIds) : Promise.resolve({ data: [], error: null }),
    artistIds.length ? db.from("epks").select("id,artist_id,bucket_id,object_path,created_at").in("artist_id", artistIds).eq("status", "ready").not("object_path", "is", null).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
    recordingIds.length ? db.from("release_tracks").select("recording_id,release_id,track_number").in("recording_id", recordingIds).order("track_number", { ascending: true }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (recordings.error || profiles.error || epks.error || releaseTracks.error) return reply({ error: recordings.error?.message || profiles.error?.message || epks.error?.message || releaseTracks.error?.message }, 500);
  const releaseIds = [...new Set((releaseTracks.data || []).map((item) => item.release_id))];
  const releases = releaseIds.length ? await db.from("releases").select("id,artwork_path").in("id", releaseIds) : { data: [], error: null };
  if (releases.error) return reply({ error: releases.error.message }, 500);
  const recordingMap = new Map((recordings.data || []).map((item) => [item.id, item]));
  const profileMap = new Map((profiles.data || []).map((item) => [item.id, item]));
  const epkMap = new Map<string, typeof epks.data[number]>();
  for (const epk of epks.data || []) if (!epkMap.has(epk.artist_id)) epkMap.set(epk.artist_id, epk);
  const releaseMap = new Map((releases.data || []).map((item) => [item.id, item]));
  const releaseArtworkMap = new Map<string, string>();
  for (const link of releaseTracks.data || []) {
    const artwork = releaseMap.get(link.release_id)?.artwork_path;
    if (artwork && !releaseArtworkMap.has(link.recording_id)) releaseArtworkMap.set(link.recording_id, artwork);
  }
  const output = await Promise.all(rows.map(async (row, index) => {
    const recording = recordingMap.get(row.recording_id);
    const profile = profileMap.get(row.artist_id);
    const epk = epkMap.get(row.artist_id);
    const releaseArtwork = releaseArtworkMap.get(row.recording_id);
    const artworkBucket = row.artwork_path ? (row.artwork_bucket || "playlist-artwork") : releaseArtwork ? "release-artwork" : null;
    const artworkPath = row.artwork_path || releaseArtwork || null;
    const [audio, avatar, artwork, epkFile] = await Promise.all([
      recording?.master_path ? db.storage.from("release-audio").createSignedUrl(recording.master_path, 3600) : Promise.resolve({ data: null }),
      profile?.avatar_path ? db.storage.from("artist-media").createSignedUrl(profile.avatar_path, 3600) : Promise.resolve({ data: null }),
      artworkBucket && artworkPath ? db.storage.from(artworkBucket).createSignedUrl(artworkPath, 3600) : Promise.resolve({ data: null }),
      epk?.object_path ? db.storage.from(epk.bucket_id || "epk-files").createSignedUrl(epk.object_path, 3600, { download: `${(profile?.artist_name || "Artist").replace(/[^a-z0-9]+/gi, "-")}-EPK.html` }) : Promise.resolve({ data: null }),
    ]);
    return { entry_id: row.id, recording_id: row.recording_id, artist_id: row.artist_id, title: recording?.title || "Untitled", primary_artist: recording?.primary_artist || "Artist", artist_name: profile?.artist_name || recording?.primary_artist || "Artist", stream_url: audio.data?.signedUrl || null, artwork_url: artwork.data?.signedUrl || avatar.data?.signedUrl || null, epk_url: epkFile.data?.signedUrl || null, play_count: Number(row.play_count || 0), vote_fye_count: Number(row.vote_fye_count || 0), vote_aiight_count: Number(row.vote_aiight_count || 0), vote_aint_it_count: Number(row.vote_aint_it_count || 0), vote_score: Number(row.vote_score || 0), is_recommended: row.is_recommended !== false, rank: Number(row.ranked_position || index + 1), position: row.position, ranked_at: row.ranked_at };
  }));
  return reply({ playlist: selectedPlaylist, playlists, tracks: output, ranking_refresh: "every 3 hours", ranking_refreshed_at: output.find((track) => track.ranked_at)?.ranked_at || null });
});
