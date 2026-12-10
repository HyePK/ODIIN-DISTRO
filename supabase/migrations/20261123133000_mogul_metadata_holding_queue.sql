-- Private metadata completion queue for Mogul registration corrections.
create table if not exists public.metadata_holding_queue (
  id uuid primary key default gen_random_uuid(),
  account_id text not null default '6ac6fd44-8b9e-4d5c-90f2-a59f110e633e',
  queue_key text not null unique,
  artist_id uuid references public.artist_profiles(id) on delete set null,
  source_registration_ids uuid[] not null default '{}',
  source_track_ids bigint[] not null default '{}',
  source_composition_ids bigint[] not null default '{}',
  title text not null,
  recording_artist text,
  release_title text,
  release_label text,
  release_date date,
  country_of_recording text default 'US',
  isrc text,
  iswc text,
  upc text,
  pro_name text,
  master_rights_owner text,
  featured_artist_name text,
  featured_artist_share numeric(7,4),
  rightsholder_share numeric(7,4),
  rights_types text[] not null default '{}',
  provider_statuses text[] not null default '{}',
  provider_reasons text[] not null default '{}',
  status text not null default 'needs_metadata' check (status in ('needs_metadata','ready_for_mogul','processing','submitted','completed','blocked')),
  processor text not null default 'agent' check (processor in ('agent','admin')),
  missing_fields text[] not null default '{}',
  validation_errors text[] not null default '{}',
  mogul_reference text,
  processing_error text,
  raw_sources jsonb not null default '[]'::jsonb,
  ready_at timestamptz,
  processing_started_at timestamptz,
  submitted_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  processing_requested_by uuid references auth.users(id) on delete set null
);

create table if not exists public.metadata_holding_queue_splits (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid not null references public.metadata_holding_queue(id) on delete cascade,
  sort_order integer not null default 0,
  writer_name text,
  writer_ipi text,
  writer_pro text,
  writer_share numeric(7,4) not null default 0 check (writer_share between 0 and 100),
  publisher_name text,
  publisher_ipi text,
  publisher_pro text,
  publisher_share numeric(7,4) not null default 0 check (publisher_share between 0 and 100),
  split_approved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists metadata_queue_artist_status_idx on public.metadata_holding_queue(artist_id,status,updated_at desc);
create index if not exists metadata_queue_source_track_idx on public.metadata_holding_queue using gin(source_track_ids);
create index if not exists metadata_queue_source_composition_idx on public.metadata_holding_queue using gin(source_composition_ids);
create index if not exists metadata_queue_splits_queue_idx on public.metadata_holding_queue_splits(queue_id,sort_order);

alter table public.metadata_holding_queue enable row level security;
alter table public.metadata_holding_queue_splits enable row level security;

drop policy if exists metadata_queue_read on public.metadata_holding_queue;
create policy metadata_queue_read on public.metadata_holding_queue for select to authenticated
  using (private.is_admin() or artist_id=(select auth.uid()));

drop policy if exists metadata_queue_splits_read on public.metadata_holding_queue_splits;
create policy metadata_queue_splits_read on public.metadata_holding_queue_splits for select to authenticated
  using (exists(select 1 from public.metadata_holding_queue q where q.id=queue_id and (private.is_admin() or q.artist_id=(select auth.uid()))));

revoke all on public.metadata_holding_queue,public.metadata_holding_queue_splits from public,anon,authenticated;
grant select on public.metadata_holding_queue,public.metadata_holding_queue_splits to authenticated;
grant select,insert,update,delete on public.metadata_holding_queue,public.metadata_holding_queue_splits to service_role;

create or replace function private.sync_mogul_metadata_queue()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  owner_id uuid;
  existing_id uuid;
  normalized_title text;
  next_key text;
  source_track bigint[] := '{}';
  source_composition bigint[] := '{}';
begin
  if not new.requires_artist_action then
    update public.metadata_holding_queue
      set status='completed',completed_at=coalesce(completed_at,now()),updated_at=now()
      where source_registration_ids @> array[new.id];
    return new;
  end if;

  owner_id := new.artist_id;
  if owner_id is null and new.source_track_id is not null then
    select artist_id into owner_id from public.mogul_asset_links
      where account_id=new.account_id and asset_type='TRACK' and mogul_asset_id=new.source_track_id limit 1;
  end if;
  if owner_id is null and new.source_composition_id is not null then
    select artist_id into owner_id from public.mogul_asset_links
      where account_id=new.account_id and asset_type='COMPOSITION' and mogul_asset_id=new.source_composition_id limit 1;
  end if;
  if owner_id is null and coalesce(new.raw_payload->>'artist_names','')<>'' then
    select artist_id into owner_id from public.artist_identity_aliases
      where provider='mogul'
        and regexp_replace(upper(new.raw_payload->>'artist_names'),'[^A-Z0-9]','','g') like '%'||normalized_alias||'%'
      order by length(normalized_alias) desc limit 1;
  end if;

  select id into existing_id from public.metadata_holding_queue
    where source_registration_ids @> array[new.id] limit 1;
  normalized_title := regexp_replace(upper(coalesce(new.title,'UNTITLED')),'[^A-Z0-9]','','g');
  next_key := new.account_id||':'||coalesce(owner_id::text,'unassigned')||':'||normalized_title;
  if new.source_track_id is not null then source_track:=array[new.source_track_id]; end if;
  if new.source_composition_id is not null then source_composition:=array[new.source_composition_id]; end if;

  if existing_id is not null then
    update public.metadata_holding_queue set
      artist_id=coalesce(owner_id,artist_id),title=coalesce(nullif(new.title,''),title),
      recording_artist=coalesce(nullif(new.raw_payload->>'artist_names',''),recording_artist),
      release_title=coalesce(nullif(new.raw_payload->>'release_title',''),release_title),
      release_label=coalesce(nullif(new.raw_payload->>'release_label',''),release_label),
      release_date=coalesce(nullif(new.raw_payload->>'release_date','')::date,release_date),
      isrc=coalesce(nullif(new.isrc,''),nullif(new.raw_payload->>'asset_industry_id',''),isrc),
      iswc=coalesce(nullif(new.iswc,''),iswc),upc=coalesce(nullif(new.raw_payload->>'upc',''),upc),
      featured_artist_name=coalesce(nullif(new.raw_payload->>'neighboring_rights_featured_artist_name',''),featured_artist_name),
      featured_artist_share=coalesce(nullif(new.raw_payload->>'neighboring_rights_featured_artist_share','')::numeric,featured_artist_share),
      rightsholder_share=coalesce(nullif(new.raw_payload->>'neighboring_rights_rightsholder_share','')::numeric,rightsholder_share),
      rights_types=array(select distinct x from unnest(rights_types||coalesce(new.rights_types,'{}')) x),
      provider_statuses=array(select distinct x from unnest(provider_statuses||array[new.registration_status]) x where x is not null and x<>''),
      provider_reasons=array(select distinct x from unnest(provider_reasons||array[coalesce(new.source_status_reason,'')]) x where x<>''),
      raw_sources=raw_sources||jsonb_build_array(new.raw_payload),updated_at=now()
      where id=existing_id;
    return new;
  end if;

  insert into public.metadata_holding_queue(
    account_id,queue_key,artist_id,source_registration_ids,source_track_ids,source_composition_ids,title,
    recording_artist,release_title,release_label,release_date,isrc,iswc,upc,featured_artist_name,
    featured_artist_share,rightsholder_share,rights_types,provider_statuses,provider_reasons,raw_sources
  ) values (
    new.account_id,next_key,owner_id,array[new.id],source_track,source_composition,coalesce(nullif(new.title,''),'Untitled'),
    nullif(new.raw_payload->>'artist_names',''),nullif(new.raw_payload->>'release_title',''),nullif(new.raw_payload->>'release_label',''),
    nullif(new.raw_payload->>'release_date','')::date,coalesce(nullif(new.isrc,''),nullif(new.raw_payload->>'asset_industry_id','')),
    nullif(new.iswc,''),nullif(new.raw_payload->>'upc',''),nullif(new.raw_payload->>'neighboring_rights_featured_artist_name',''),
    nullif(new.raw_payload->>'neighboring_rights_featured_artist_share','')::numeric,
    nullif(new.raw_payload->>'neighboring_rights_rightsholder_share','')::numeric,coalesce(new.rights_types,'{}'),
    array[new.registration_status],case when coalesce(new.source_status_reason,'')='' then '{}' else array[new.source_status_reason] end,
    jsonb_build_array(new.raw_payload)
  ) on conflict(queue_key) do update set
    source_registration_ids=array(select distinct x from unnest(public.metadata_holding_queue.source_registration_ids||excluded.source_registration_ids) x),
    source_track_ids=array(select distinct x from unnest(public.metadata_holding_queue.source_track_ids||excluded.source_track_ids) x),
    source_composition_ids=array(select distinct x from unnest(public.metadata_holding_queue.source_composition_ids||excluded.source_composition_ids) x),
    rights_types=array(select distinct x from unnest(public.metadata_holding_queue.rights_types||excluded.rights_types) x),
    provider_statuses=array(select distinct x from unnest(public.metadata_holding_queue.provider_statuses||excluded.provider_statuses) x),
    provider_reasons=array(select distinct x from unnest(public.metadata_holding_queue.provider_reasons||excluded.provider_reasons) x),
    recording_artist=coalesce(public.metadata_holding_queue.recording_artist,excluded.recording_artist),
    isrc=coalesce(public.metadata_holding_queue.isrc,excluded.isrc),upc=coalesce(public.metadata_holding_queue.upc,excluded.upc),
    raw_sources=public.metadata_holding_queue.raw_sources||excluded.raw_sources,updated_at=now();
  return new;
end;
$$;

revoke all on function private.sync_mogul_metadata_queue() from public,anon,authenticated;
drop trigger if exists sync_mogul_metadata_queue on public.mogul_registration_records;
create trigger sync_mogul_metadata_queue after insert or update of artist_id,title,isrc,iswc,rights_types,registration_status,requires_artist_action,raw_payload
on public.mogul_registration_records for each row execute function private.sync_mogul_metadata_queue();

-- Existing records are seeded after deployment so the migration itself remains quick and atomic.
