create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

drop trigger if exists playback_sessions_increment_global_playlist on public.playback_sessions;

with ranked as (
  select id, row_number() over (partition by playlist_id order by position, created_at, id) - 1 as new_position
  from public.global_playlist_tracks
)
update public.global_playlist_tracks track
set position = ranked.new_position
from ranked where ranked.id = track.id;

create or replace function public.increment_global_playlist_click(target_entry uuid, target_share text)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare updated_count bigint;
begin
  update public.global_playlist_tracks track
  set play_count = track.play_count + 1
  from public.global_playlists playlist
  where track.id = target_entry
    and playlist.id = track.playlist_id
    and playlist.share_token = target_share
    and playlist.is_public = true
  returning track.play_count into updated_count;
  if updated_count is null then raise exception 'Playlist track not found'; end if;
  return updated_count;
end;
$$;
revoke all on function public.increment_global_playlist_click(uuid,text) from public, anon, authenticated;
grant execute on function public.increment_global_playlist_click(uuid,text) to service_role;

create or replace function public.admin_reorder_global_playlist(target_entry uuid, move_direction integer)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare current_row public.global_playlist_tracks%rowtype;
declare neighbor_row public.global_playlist_tracks%rowtype;
begin
  if (select auth.uid()) is null or not private.is_admin() then raise exception 'Administrator access required'; end if;
  if move_direction not in (-1,1) then raise exception 'Direction must be -1 or 1'; end if;
  select * into current_row from public.global_playlist_tracks where id = target_entry;
  if current_row.id is null then raise exception 'Playlist track not found'; end if;
  if move_direction = -1 then
    select * into neighbor_row from public.global_playlist_tracks
    where playlist_id=current_row.playlist_id and position < current_row.position
    order by position desc, id desc limit 1;
  else
    select * into neighbor_row from public.global_playlist_tracks
    where playlist_id=current_row.playlist_id and position > current_row.position
    order by position asc, id asc limit 1;
  end if;
  if neighbor_row.id is null then return; end if;
  update public.global_playlist_tracks set position = neighbor_row.position where id = current_row.id;
  update public.global_playlist_tracks set position = current_row.position where id = neighbor_row.id;
end;
$$;
revoke all on function public.admin_reorder_global_playlist(uuid,integer) from public, anon;
grant execute on function public.admin_reorder_global_playlist(uuid,integer) to authenticated;
