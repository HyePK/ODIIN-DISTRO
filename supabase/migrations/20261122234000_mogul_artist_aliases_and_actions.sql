-- Persist administrator-approved artist aliases and Mogul asset ownership links.
create table if not exists public.artist_identity_aliases (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  provider text not null default 'mogul',
  alias text not null,
  normalized_alias text not null,
  verification_source text not null default 'administrator_confirmed',
  created_at timestamptz not null default now(),
  unique(provider,normalized_alias)
);

create table if not exists public.mogul_asset_links (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  asset_type text not null check (asset_type in ('TRACK','COMPOSITION')),
  mogul_asset_id bigint not null,
  artist_id uuid not null references public.artist_profiles(id) on delete restrict,
  recording_id uuid references public.recordings(id) on delete restrict,
  composition_id uuid references public.rights_compositions(id) on delete restrict,
  title text not null,
  industry_id text,
  verification_source text not null default 'administrator_confirmed',
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(account_id,asset_type,mogul_asset_id)
);

alter table public.mogul_import_batches
  add column if not exists source_drive_file_id text,
  add column if not exists source_drive_checksum text,
  add column if not exists source_drive_url text;
create unique index if not exists mogul_batch_drive_file_checksum_idx
  on public.mogul_import_batches(source_drive_file_id,source_drive_checksum)
  where source_drive_file_id is not null and source_drive_checksum is not null;

alter table public.mogul_registration_records
  add column if not exists source_priority text,
  add column if not exists estimate_confidence text,
  add column if not exists estimate_low numeric(30,24),
  add column if not exists estimate_high numeric(30,24),
  add column if not exists source_status_reason text,
  add column if not exists recommended_action text,
  add column if not exists content_sources jsonb not null default '[]'::jsonb;

alter table public.artist_identity_aliases enable row level security;
alter table public.mogul_asset_links enable row level security;
create policy artist_aliases_read on public.artist_identity_aliases for select to authenticated
  using (artist_id=(select auth.uid()) or private.is_admin());
create policy artist_aliases_admin_write on public.artist_identity_aliases for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy mogul_asset_links_read on public.mogul_asset_links for select to authenticated
  using (artist_id=(select auth.uid()) or private.is_admin());
create policy mogul_asset_links_admin_write on public.mogul_asset_links for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
grant select on public.artist_identity_aliases,public.mogul_asset_links to authenticated;
grant select,insert,update,delete on public.artist_identity_aliases,public.mogul_asset_links to service_role;

insert into public.artist_identity_aliases(artist_id,provider,alias,normalized_alias)
select id,'mogul','OTS MULLAHZEE','OTSMULLAHZEE' from public.artist_profiles where artist_name='Ots_MullahZee'
on conflict(provider,normalized_alias) do update set artist_id=excluded.artist_id,alias=excluded.alias;
insert into public.artist_identity_aliases(artist_id,provider,alias,normalized_alias)
select id,'mogul','MULLAHZEE','MULLAHZEE' from public.artist_profiles where artist_name='Ots_MullahZee'
on conflict(provider,normalized_alias) do update set artist_id=excluded.artist_id,alias=excluded.alias;
insert into public.artist_identity_aliases(artist_id,provider,alias,normalized_alias)
select id,'mogul','Elevated Mental','ELEVATEDMENTAL' from public.artist_profiles where artist_name='E.Mental'
on conflict(provider,normalized_alias) do update set artist_id=excluded.artist_id,alias=excluded.alias;
insert into public.artist_identity_aliases(artist_id,provider,alias,normalized_alias)
select id,'mogul','E. Mental','EMENTAL' from public.artist_profiles where artist_name='E.Mental'
on conflict(provider,normalized_alias) do update set artist_id=excluded.artist_id,alias=excluded.alias;

insert into public.rights_compositions(artist_id,title,mogul_composition_id,ownership_verified,raw_metadata)
select p.id,v.title,v.mogul_id,true,jsonb_build_object('verification_source','administrator_confirmed_alias')
from public.artist_profiles p cross join (values
  ('FLAWDA',3392002::bigint),
  ('Bet the House',4271973::bigint),
  ('Kings Table',4271992::bigint),
  ('Beats to the Drum',4271985::bigint),
  ('Power up',4271974::bigint),
  ('Gudda 4 Life (feat. Elevated Mental & E45 Tha Great)',4271994::bigint)
) v(title,mogul_id)
where (v.title='FLAWDA' and p.artist_name='Ots_MullahZee')
   or (v.title<>'FLAWDA' and p.artist_name='E.Mental')
on conflict(mogul_composition_id) do update set artist_id=excluded.artist_id,title=excluded.title,ownership_verified=true,raw_metadata=excluded.raw_metadata;

insert into public.mogul_asset_links(account_id,asset_type,mogul_asset_id,artist_id,recording_id,composition_id,title,industry_id)
select '6ac6fd44-8b9e-4d5c-90f2-a59f110e633e','TRACK',3392000,p.id,r.id,null,'FLAWDA','QT3NM2400202'
from public.artist_profiles p join public.recordings r on r.owner_artist_id=p.id and r.isrc='QT3NM2400202'
where p.artist_name='Ots_MullahZee'
on conflict(account_id,asset_type,mogul_asset_id) do update set artist_id=excluded.artist_id,recording_id=excluded.recording_id,title=excluded.title,industry_id=excluded.industry_id;

insert into public.mogul_asset_links(account_id,asset_type,mogul_asset_id,artist_id,recording_id,composition_id,title,industry_id)
select '6ac6fd44-8b9e-4d5c-90f2-a59f110e633e','COMPOSITION',c.mogul_composition_id,c.artist_id,null,c.id,c.title,c.iswc
from public.rights_compositions c where c.mogul_composition_id in (3392002,4271973,4271992,4271985,4271974,4271994)
on conflict(account_id,asset_type,mogul_asset_id) do update set artist_id=excluded.artist_id,composition_id=excluded.composition_id,title=excluded.title,industry_id=excluded.industry_id;

insert into public.mogul_asset_links(account_id,asset_type,mogul_asset_id,artist_id,recording_id,composition_id,title,industry_id)
select '6ac6fd44-8b9e-4d5c-90f2-a59f110e633e','TRACK',v.mogul_id,p.id,null,null,v.title,v.isrc
from public.artist_profiles p cross join (values
  (3579342::bigint,'Bet the House','QZYHJ2302102'),
  (3579343::bigint,'Kings Table','QZYHJ2302170'),
  (3579344::bigint,'Beats to the Drum','QZYHJ2301194'),
  (3579345::bigint,'Power up','QZYHJ2302103'),
  (3579360::bigint,'Gudda 4 Life (feat. Elevated Mental & E45 Tha Great)','USHM82382102')
) v(mogul_id,title,isrc) where p.artist_name='E.Mental'
on conflict(account_id,asset_type,mogul_asset_id) do update set artist_id=excluded.artist_id,title=excluded.title,industry_id=excluded.industry_id;

do $$ declare t text; begin
  foreach t in array array['artist_identity_aliases','mogul_asset_links'] loop
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I',t);
    end if;
  end loop;
end $$;
