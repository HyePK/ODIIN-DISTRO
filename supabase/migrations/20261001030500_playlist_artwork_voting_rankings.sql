-- Durable artwork, listener voting, and three-hour playlist ranking snapshots.
alter table public.global_playlist_tracks
  add column if not exists artwork_bucket text,
  add column if not exists artwork_path text,
  add column if not exists is_recommended boolean not null default true,
  add column if not exists vote_fye_count bigint not null default 0 check (vote_fye_count >= 0),
  add column if not exists vote_aiight_count bigint not null default 0 check (vote_aiight_count >= 0),
  add column if not exists vote_aint_it_count bigint not null default 0 check (vote_aint_it_count >= 0),
  add column if not exists vote_score bigint not null default 0,
  add column if not exists ranked_position integer,
  add column if not exists ranked_at timestamptz;

create table if not exists public.global_playlist_votes (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.global_playlist_tracks(id) on delete cascade,
  voter_hash text not null,
  vote text not null check (vote in ('fye','aiight','aint_it')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, voter_hash)
);

create index if not exists global_playlist_votes_entry_vote_idx
  on public.global_playlist_votes(entry_id, vote);
create index if not exists global_playlist_tracks_vote_rank_idx
  on public.global_playlist_tracks(playlist_id, ranked_position, vote_score desc);

alter table public.global_playlist_votes enable row level security;
revoke all on public.global_playlist_votes from anon, authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('playlist-artwork','playlist-artwork',false,20971520,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public=excluded.public,
  file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists playlist_artwork_admin_read on storage.objects;
create policy playlist_artwork_admin_read on storage.objects
for select to authenticated
using (bucket_id='playlist-artwork' and (select private.is_admin()));

drop policy if exists playlist_artwork_admin_insert on storage.objects;
create policy playlist_artwork_admin_insert on storage.objects
for insert to authenticated
with check (bucket_id='playlist-artwork' and (select private.is_admin()));

drop policy if exists playlist_artwork_admin_update on storage.objects;
create policy playlist_artwork_admin_update on storage.objects
for update to authenticated
using (bucket_id='playlist-artwork' and (select private.is_admin()))
with check (bucket_id='playlist-artwork' and (select private.is_admin()));

drop policy if exists playlist_artwork_admin_delete on storage.objects;
create policy playlist_artwork_admin_delete on storage.objects
for delete to authenticated
using (bucket_id='playlist-artwork' and (select private.is_admin()));

create or replace function private.refresh_global_playlist_rankings()
returns void
language plpgsql
security definer
set search_path=''
as $$
begin
  update public.global_playlist_tracks track
  set vote_fye_count=coalesce(v.fye_count,0),
      vote_aiight_count=coalesce(v.aiight_count,0),
      vote_aint_it_count=coalesce(v.aint_count,0),
      vote_score=coalesce(v.fye_count,0)*2 + coalesce(v.aiight_count,0) - coalesce(v.aint_count,0)
  from (
    select entry_id,
      count(*) filter (where vote='fye')::bigint as fye_count,
      count(*) filter (where vote='aiight')::bigint as aiight_count,
      count(*) filter (where vote='aint_it')::bigint as aint_count
    from public.global_playlist_votes
    group by entry_id
  ) v
  where track.id=v.entry_id;

  update public.global_playlist_tracks track
  set vote_fye_count=0,vote_aiight_count=0,vote_aint_it_count=0,vote_score=0
  where not exists (select 1 from public.global_playlist_votes vote where vote.entry_id=track.id);

  with ordered as (
    select id,row_number() over (
      partition by playlist_id
      order by vote_score desc,vote_fye_count desc,play_count desc,position asc,created_at asc,id asc
    )::integer as new_rank
    from public.global_playlist_tracks
  )
  update public.global_playlist_tracks track
  set ranked_position=ordered.new_rank,ranked_at=now()
  from ordered where ordered.id=track.id;
end;
$$;

revoke all on function private.refresh_global_playlist_rankings() from public,anon,authenticated;

select private.refresh_global_playlist_rankings();

do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='global-playlist-rank-every-3-hours' limit 1;
  if existing_job is not null then perform cron.unschedule(existing_job); end if;
  perform cron.schedule(
    'global-playlist-rank-every-3-hours',
    '0 */3 * * *',
    'select private.refresh_global_playlist_rankings();'
  );
end $$;
