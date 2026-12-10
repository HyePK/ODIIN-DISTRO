-- Recoverable, administrator-only history for content removed from the live site.
create table if not exists public.content_archive (
  id uuid primary key default gen_random_uuid(),
  content_type text not null,
  original_id uuid,
  owner_artist_id uuid,
  deleted_by uuid,
  delete_operation text not null,
  record_snapshot jsonb not null,
  file_manifest jsonb not null default '[]'::jsonb,
  status text not null default 'archived' check (status in ('archived','restored','purge_requested','purged')),
  archived_at timestamptz not null default now(),
  restored_at timestamptz,
  purged_at timestamptz
);

create index if not exists content_archive_owner_time_idx on public.content_archive(owner_artist_id,archived_at desc);
create index if not exists content_archive_type_time_idx on public.content_archive(content_type,archived_at desc);
alter table public.content_archive enable row level security;
drop policy if exists content_archive_admin_read on public.content_archive;
create policy content_archive_admin_read on public.content_archive
for select to authenticated using (private.is_admin());
revoke all on public.content_archive from anon,authenticated;
grant select on public.content_archive to authenticated;
grant all on public.content_archive to service_role;

alter table public.admin_file_deletions
  add column if not exists archive_id uuid references public.content_archive(id) on delete set null,
  add column if not exists status text not null default 'archived',
  add column if not exists retain_until timestamptz,
  add column if not exists archived_at timestamptz not null default now();

-- A null retain_until means the file is retained indefinitely. A future, explicit
-- purge workflow may set status=purge_requested and a retention deadline.
update public.admin_file_deletions set status='archived' where status is null;

create or replace function private.archive_deleted_content()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  snapshot jsonb := to_jsonb(old);
  manifest jsonb := '[]'::jsonb;
  owner_text text;
  original_text text;
  archive_row_id uuid;
  item jsonb;
begin
  owner_text := coalesce(snapshot->>'artist_id', snapshot->>'owner_artist_id');
  if tg_table_name='artist_profiles' then owner_text := snapshot->>'id'; end if;
  original_text := snapshot->>'id';

  if tg_table_name in ('assets','epks') and nullif(snapshot->>'object_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket',snapshot->>'bucket_id','path',snapshot->>'object_path'));
  elsif tg_table_name='artist_chat_messages' and nullif(snapshot->>'attachment_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket',snapshot->>'attachment_bucket','path',snapshot->>'attachment_path'));
  elsif tg_table_name='releases' and nullif(snapshot->>'artwork_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket','release-artwork','path',snapshot->>'artwork_path'));
  elsif tg_table_name='recordings' and nullif(snapshot->>'master_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket','release-audio','path',snapshot->>'master_path'));
  elsif tg_table_name='artist_contract_overrides' and nullif(snapshot->>'object_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket','artist-documents','path',snapshot->>'object_path'));
  elsif tg_table_name='global_playlist_tracks' and nullif(snapshot->>'artwork_path','') is not null then
    manifest := jsonb_build_array(jsonb_build_object('bucket',coalesce(snapshot->>'artwork_bucket','playlist-artwork'),'path',snapshot->>'artwork_path'));
  elsif tg_table_name='artist_profiles' then
    if nullif(snapshot->>'avatar_path','') is not null then
      manifest := manifest || jsonb_build_array(jsonb_build_object('bucket','artist-media','path',snapshot->>'avatar_path'));
    end if;
    if nullif(snapshot->>'banner_path','') is not null then
      manifest := manifest || jsonb_build_array(jsonb_build_object('bucket','artist-media','path',snapshot->>'banner_path'));
    end if;
  end if;

  insert into public.content_archive(
    content_type,original_id,owner_artist_id,deleted_by,delete_operation,record_snapshot,file_manifest
  ) values (
    tg_table_name,
    case when original_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then original_text::uuid end,
    case when owner_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then owner_text::uuid end,
    auth.uid(),
    coalesce(nullif(current_setting('app.archive_operation',true),''),lower(tg_op)),
    snapshot,
    manifest
  ) returning id into archive_row_id;

  for item in select value from jsonb_array_elements(manifest) loop
    if nullif(item->>'bucket','') is not null and nullif(item->>'path','') is not null then
      insert into public.admin_file_deletions(bucket_id,object_path,archive_id,status,retain_until)
      values(item->>'bucket',item->>'path',archive_row_id,'archived',null)
      on conflict(bucket_id,object_path) do update
      set archive_id=excluded.archive_id,status='archived',retain_until=null,archived_at=now();
    end if;
  end loop;
  return old;
end;
$$;

create or replace function private.archive_replaced_content()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  snapshot jsonb := to_jsonb(old);
  manifest jsonb := '[]'::jsonb;
  archive_row_id uuid;
  bucket_name text;
  file_path text;
begin
  if tg_table_name='assets' and old.object_path is distinct from new.object_path then
    bucket_name := snapshot->>'bucket_id';
    file_path := snapshot->>'object_path';
    manifest := jsonb_build_array(jsonb_build_object('bucket',bucket_name,'path',file_path));
  elsif tg_table_name='recordings' and old.archived_at is null and new.archived_at is not null then
    bucket_name := 'release-audio';
    file_path := snapshot->>'master_path';
    if nullif(file_path,'') is not null then
      manifest := jsonb_build_array(jsonb_build_object('bucket',bucket_name,'path',file_path));
    end if;
  else
    return new;
  end if;

  insert into public.content_archive(
    content_type,original_id,owner_artist_id,deleted_by,delete_operation,record_snapshot,file_manifest
  ) values (
    tg_table_name,
    (snapshot->>'id')::uuid,
    coalesce(snapshot->>'artist_id',snapshot->>'owner_artist_id')::uuid,
    auth.uid(),
    case when tg_table_name='assets' then 'replace_asset' else 'archive_recording' end,
    snapshot,
    manifest
  ) returning id into archive_row_id;

  if nullif(bucket_name,'') is not null and nullif(file_path,'') is not null then
    insert into public.admin_file_deletions(bucket_id,object_path,archive_id,status,retain_until)
    values(bucket_name,file_path,archive_row_id,'archived',null)
    on conflict(bucket_id,object_path) do update
    set archive_id=excluded.archive_id,status='archived',retain_until=null,archived_at=now();
  end if;
  return new;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'artist_profiles','releases','recordings','assets','musical_works','release_tracks',
    'agreements','rightsholders','rights_splits','distribution_jobs',
    'artist_contract_overrides','release_approval_notifications','epks','epk_drafts',
    'artist_chat_messages','global_playlists','global_playlist_tracks'
  ] loop
    if to_regclass('public.'||table_name) is not null then
      execute format('drop trigger if exists archive_before_delete on public.%I',table_name);
      execute format('create trigger archive_before_delete before delete on public.%I for each row execute function private.archive_deleted_content()',table_name);
    end if;
  end loop;
end;
$$;

drop trigger if exists archive_asset_replacement on public.assets;
create trigger archive_asset_replacement before update of object_path on public.assets
for each row when (old.object_path is distinct from new.object_path)
execute function private.archive_replaced_content();

drop trigger if exists archive_recording_retirement on public.recordings;
create trigger archive_recording_retirement before update of archived_at on public.recordings
for each row when (old.archived_at is null and new.archived_at is not null)
execute function private.archive_replaced_content();

comment on table public.content_archive is 'Immutable snapshots and file manifests for content removed from the live ODIIN site.';
