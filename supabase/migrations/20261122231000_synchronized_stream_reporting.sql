-- One artist-scoped stream summary shared by the admin and artist dashboards.
create or replace view public.artist_stream_summary with (security_invoker=true) as
with internal as (
  select recording_id,
    count(*) filter (where verification_status<>'rejected')::bigint verified_odiin_plays,
    coalesce(sum(listened_seconds) filter (where verification_status<>'rejected'),0)::bigint listened_seconds
  from public.playback_sessions group by recording_id
), radio as (
  select recording_id,count(*)::bigint radio_spins
  from public.radio_airplay_events where recording_id is not null group by recording_id
), playlist as (
  select recording_id,coalesce(sum(play_count),0)::bigint playlist_clicks
  from public.global_playlist_tracks group by recording_id
)
select r.owner_artist_id artist_id,r.id recording_id,r.title,r.primary_artist,r.isrc,
  coalesce(i.verified_odiin_plays,0)::bigint verified_odiin_plays,
  coalesce(i.listened_seconds,0)::bigint listened_seconds,
  coalesce(a.radio_spins,0)::bigint radio_spins,
  coalesce(p.playlist_clicks,0)::bigint playlist_clicks,
  (coalesce(i.verified_odiin_plays,0)+coalesce(a.radio_spins,0)+coalesce(p.playlist_clicks,0))::bigint total_tracked_activity
from public.recordings r
left join internal i on i.recording_id=r.id
left join radio a on a.recording_id=r.id
left join playlist p on p.recording_id=r.id
where r.archived_at is null and (private.is_admin() or r.owner_artist_id=(select auth.uid()));

revoke all on public.artist_stream_summary from public,anon;
grant select on public.artist_stream_summary to authenticated;

do $$ declare t text; begin
  foreach t in array array['playback_sessions','radio_airplay_events','global_playlist_tracks'] loop
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I',t);
    end if;
  end loop;
end $$;
