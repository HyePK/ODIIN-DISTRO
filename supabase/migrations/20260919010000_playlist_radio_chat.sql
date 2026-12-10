alter table public.global_playlist_tracks
  add column if not exists play_count bigint not null default 0
  check (play_count >= 0);

create index if not exists global_playlist_tracks_rank_idx
  on public.global_playlist_tracks (playlist_id, play_count desc, position asc);

create or replace function private.increment_global_playlist_play_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.listened_seconds >= 60 and new.verification_status in ('raw', 'verified') then
    update public.global_playlist_tracks
      set play_count = play_count + 1
      where recording_id = new.recording_id;
  end if;
  return new;
end;
$$;

revoke all on function private.increment_global_playlist_play_count() from public;

drop trigger if exists playback_sessions_increment_global_playlist on public.playback_sessions;
create trigger playback_sessions_increment_global_playlist
after insert on public.playback_sessions
for each row execute function private.increment_global_playlist_play_count();

update public.global_playlist_tracks g
set play_count = counts.total
from (
  select recording_id, count(*)::bigint as total
  from public.playback_sessions
  where listened_seconds >= 60 and verification_status in ('raw', 'verified')
  group by recording_id
) counts
where counts.recording_id = g.recording_id;

create table if not exists public.radio_airplay_events (
  id uuid primary key default gen_random_uuid(),
  station text not null default 'OTS Global Radio',
  source text not null default 'live365',
  source_event_id text not null unique,
  track_title text not null,
  artist_text text not null,
  isrc text,
  recording_id uuid references public.recordings(id) on delete set null,
  artist_id uuid references public.artist_profiles(id) on delete set null,
  started_at timestamptz not null,
  duration_seconds integer,
  match_status text not null default 'unmatched' check (match_status in ('matched','unmatched')),
  raw_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists radio_airplay_events_artist_started_idx
  on public.radio_airplay_events (artist_id, started_at desc);
create index if not exists radio_airplay_events_recording_started_idx
  on public.radio_airplay_events (recording_id, started_at desc);

alter table public.radio_airplay_events enable row level security;
revoke all on public.radio_airplay_events from anon, authenticated;
grant select on public.radio_airplay_events to authenticated;

drop policy if exists radio_airplay_artist_or_admin_select on public.radio_airplay_events;
create policy radio_airplay_artist_or_admin_select
on public.radio_airplay_events for select to authenticated
using (artist_id = auth.uid() or private.is_admin());
