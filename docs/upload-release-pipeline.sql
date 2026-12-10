-- Additive pipeline repair. Never deletes catalog, files, playlists or money records.
alter table public.odiin_submission_workflow add column if not exists cleared_at timestamptz;
alter table public.odiin_submission_workflow add column if not exists upc_readiness text not null default 'Awaiting Labelcaster assignment';
alter table public.odiin_submission_workflow add column if not exists playlist_entry_id uuid;
create table if not exists public.odiin_workflow_events (
 id uuid primary key default gen_random_uuid(), workflow_id uuid not null references public.odiin_submission_workflow(id),
 artist_id uuid not null references auth.users(id), release_id uuid not null references public.releases(id),
 status text not null, message text not null, created_at timestamptz not null default now()
);
alter table public.odiin_workflow_events enable row level security;
create policy workflow_events_read on public.odiin_workflow_events for select to authenticated
 using (artist_id=(select auth.uid()) or (select private.is_admin()));
grant select on public.odiin_workflow_events to authenticated;
grant all on public.odiin_workflow_events to service_role;
create index if not exists odiin_workflow_events_release_idx on public.odiin_workflow_events(release_id,created_at);
create index if not exists odiin_workflow_events_artist_idx on public.odiin_workflow_events(artist_id);
create index if not exists odiin_workflow_events_workflow_idx on public.odiin_workflow_events(workflow_id);

create or replace function private.odiin_refresh_pipeline(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r public.releases%rowtype; w public.odiin_submission_workflow%rowtype; missing jsonb:='[]';
 rec uuid; dest text; signed_ok boolean; next_status text; delivery public.distribution_jobs%rowtype;
begin
 select * into r from public.releases where id=rid;
 if not found or r.is_sandbox then return; end if;
 select recording_id into rec from public.release_tracks where release_id=rid order by track_number limit 1;
 if rec is null then return; end if;
 select * into w from public.odiin_submission_workflow where release_id=rid for update;
 dest:=case when found then w.destination when 'ODIIN Playlist Queue'=any(r.channels) then 'playlist' else 'release' end;
 if w.id is null then
  insert into public.odiin_submission_workflow(artist_id,release_id,recording_id,destination,status)
  values(r.artist_id,rid,rec,dest,'submitted') on conflict(release_id) do nothing;
  select * into w from public.odiin_submission_workflow where release_id=rid for update;
 end if;
 if dest='playlist' then return; end if;
 if nullif(trim(r.title),'') is null then missing:=missing||'"Release title"'::jsonb; end if;
 if nullif(trim(r.primary_artist),'') is null then missing:=missing||'"Artist name"'::jsonb; end if;
 if r.release_date is null then missing:=missing||'"Release date"'::jsonb; end if;
 if nullif(trim(r.master_rights_owner),'') is null then missing:=missing||'"Master ownership"'::jsonb; end if;
 if exists(select 1 from public.release_tracks t join public.recordings c on c.id=t.recording_id where t.release_id=rid and
  (nullif(trim(c.title),'') is null or nullif(trim(c.primary_artist),'') is null or coalesce(c.isrc,'') !~ '^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$'))
 then missing:=missing||'"Track metadata and valid ISRC"'::jsonb; end if;
 if exists(select 1 from public.release_tracks t join public.recordings c on c.id=t.recording_id join public.recordings other on other.isrc=c.isrc and other.id<>c.id where t.release_id=rid)
 then missing:=missing||'"Duplicate ISRC conflict"'::jsonb; end if;
 if exists(select 1 from public.release_tracks t join public.recordings c on c.id=t.recording_id where t.release_id=rid and not exists(
  select 1 from public.assets a join storage.objects o on o.bucket_id=a.bucket_id and o.name=a.object_path
  where a.release_id=rid and a.recording_id=c.id and a.asset_type in ('master','audio_master') and a.object_path=c.master_path and a.size_bytes>0
 )) then missing:=missing||'"Uploaded audio master for every track"'::jsonb; end if;
 if not exists(select 1 from public.assets a join storage.objects o on o.bucket_id=a.bucket_id and o.name=a.object_path where a.release_id=rid and a.asset_type in ('artwork','cover_art','cover_artwork') and a.size_bytes>0)
 then missing:=missing||'"Uploaded cover artwork"'::jsonb; end if;
 select exists(select 1 from public.agreements a join storage.objects o on o.bucket_id='artist-documents' and o.name=a.document_path where a.release_id=rid and a.artist_id=r.artist_id and a.status='accepted' and nullif(a.signature_name,'') is not null and a.signature_date is not null and a.accepted_at is not null) into signed_ok;
 if not signed_ok then missing:=missing||'"Confirmed signature and archived agreement PDF"'::jsonb; end if;
 select * into delivery from public.distribution_jobs where release_id=rid and lower(destination)='labelcaster' order by updated_at desc limit 1;
 next_status:=case
  when r.status in ('denied','rejected','archived') then 'needs_information'
  when w.monitoring_at is not null then 'monitoring'
  when delivery.status='complete' and nullif(delivery.provider_reference,'') is not null then 'monitoring'
  when missing<>'[]'::jsonb then 'needs_information'
  when r.status in ('approved','delivered','live') then 'ready_for_labelcaster'
  else 'cleared_for_release' end;
 update public.odiin_submission_workflow set status=next_status,missing_items=missing,agreement_confirmed=signed_ok,
  upc_readiness=case when nullif(r.upc,'') is null then 'Awaiting Labelcaster assignment (not a blocker)' else 'Assigned: '||r.upc end,
  cleared_at=case when missing='[]'::jsonb then coalesce(cleared_at,now()) else null end,
  labelcaster_reference=coalesce(delivery.provider_reference,labelcaster_reference),
  delivered_at=case when next_status='monitoring' then coalesce(delivered_at,now()) else delivered_at end,
  monitoring_at=case when next_status='monitoring' then coalesce(monitoring_at,now()) else monitoring_at end,updated_at=now()
 where id=w.id and (status,missing_items,agreement_confirmed,upc_readiness,labelcaster_reference) is distinct from
  (next_status,missing,signed_ok,case when nullif(r.upc,'') is null then 'Awaiting Labelcaster assignment (not a blocker)' else 'Assigned: '||r.upc end,coalesce(delivery.provider_reference,w.labelcaster_reference));
 if w.status is distinct from next_status then
  insert into public.odiin_workflow_events(workflow_id,artist_id,release_id,status,message)
  values(w.id,r.artist_id,rid,next_status,case next_status when 'cleared_for_release' then 'Cleared for Release — administrator approval required before Labelcaster delivery.' when 'monitoring' then 'Labelcaster delivery recorded. Royalty Monitoring started; royalty and registration work cannot block this release.' else replace(next_status,'_',' ') end);
 end if;
end $$;

create or replace function public.odiin_submit_playlist(payload jsonb,p_artist uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare rid uuid:=(payload->>'id')::uuid; rec uuid:=(payload->>'recording_id')::uuid;
 path text:=payload->>'audio_path'; art text:=payload->>'artwork_path'; bytes bigint;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Backend access required'; end if;
 if exists(select 1 from public.releases where id=rid and artist_id=p_artist and 'ODIIN Playlist Queue'=any(channels)) then return jsonb_build_object('release_id',rid); end if;
 if nullif(trim(payload->>'title'),'') is null or nullif(trim(payload->>'primary_artist'),'') is null then raise exception 'Title and artist are required'; end if;
 if split_part(path,'/',1)<>p_artist::text or split_part(path,'/',2)<>rid::text then raise exception 'Upload path does not belong to this artist and submission'; end if;
 select (metadata->>'size')::bigint into bytes from storage.objects where bucket_id='release-audio' and name=path;
 if coalesce(bytes,0)<=0 then raise exception 'Uploaded audio could not be verified'; end if;
 if art is not null and (split_part(art,'/',1)<>p_artist::text or split_part(art,'/',2)<>rid::text or not exists(select 1 from storage.objects where bucket_id='release-artwork' and name=art)) then raise exception 'Artwork could not be verified'; end if;
 insert into public.releases(id,artist_id,title,primary_artist,release_type,status,channels,artwork_path,master_rights_owner)
 values(rid,p_artist,payload->>'title',payload->>'primary_artist','Single','review',array['ODIIN Playlist Queue'],art,payload->>'primary_artist');
 insert into public.recordings(id,owner_artist_id,title,primary_artist,master_path) values(rec,p_artist,payload->>'title',payload->>'primary_artist',path);
 insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,mime_type,size_bytes)
 values(p_artist,rid,rec,'master','release-audio',path,payload->>'audio_mime',bytes);
 if art is not null then
  insert into public.assets(artist_id,release_id,asset_type,bucket_id,object_path,mime_type,size_bytes)
  select p_artist,rid,'artwork','release-artwork',art,payload->>'artwork_mime',(metadata->>'size')::bigint from storage.objects where bucket_id='release-artwork' and name=art;
 end if;
 insert into public.release_tracks(release_id,recording_id,track_number,disc_number) values(rid,rec,1,1);
 return jsonb_build_object('release_id',rid,'destination','playlist');
end $$;
revoke all on function public.odiin_submit_playlist(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.odiin_submit_playlist(jsonb,uuid) to service_role;

create or replace function public.odiin_pipeline_action(p_release uuid,p_action text,p_admin uuid,p_reference text default null) returns text
language plpgsql security invoker set search_path='' as $$
declare w public.odiin_submission_workflow%rowtype; r public.releases%rowtype; playlist uuid; entry uuid;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Backend access required'; end if;
 if not exists(select 1 from auth.users where id=p_admin and raw_app_meta_data->>'role'='admin') then raise exception 'Administrator required'; end if;
 perform private.odiin_refresh_pipeline(p_release);
 select * into w from public.odiin_submission_workflow where release_id=p_release for update;
 select * into r from public.releases where id=p_release for update;
 if w.id is null or r.status in ('denied','rejected','archived') then raise exception 'Release unavailable'; end if;
 if p_action='approve_playlist' and w.destination='playlist' and w.status in ('submitted','approved') then
  if not exists(select 1 from public.recordings c join storage.objects o on o.bucket_id='release-audio' and o.name=c.master_path where c.id=w.recording_id) then raise exception 'Audio missing'; end if;
  if w.status='approved' then return 'approved'; end if;
  select id into playlist from public.global_playlists where is_public order by created_at limit 1 for update;
  if playlist is null then raise exception 'Configure a public playlist first'; end if;
  select id into entry from public.global_playlist_tracks where playlist_id=playlist and recording_id=w.recording_id;
  if entry is null then
   insert into public.global_playlist_tracks(playlist_id,recording_id,artist_id,added_by,position)
   select playlist,w.recording_id,w.artist_id,p_admin,coalesce(max(position),0)+1 from public.global_playlist_tracks where playlist_id=playlist returning id into entry;
  end if;
  update public.odiin_submission_workflow set status='approved',playlist_entry_id=entry,reviewed_at=now(),reviewed_by=p_admin,updated_at=now() where id=w.id;
 elsif p_action='remove_playlist' and w.destination='playlist' then
  delete from public.global_playlist_tracks where id=w.playlist_entry_id and recording_id=w.recording_id;
  update public.odiin_submission_workflow set status='removed',reviewed_at=now(),reviewed_by=p_admin,updated_at=now() where id=w.id;
 elsif p_action='authorize' and w.destination='release' and w.status='cleared_for_release' and w.missing_items='[]'::jsonb then
  update public.releases set status='approved',updated_at=now() where id=p_release;
 elsif p_action='record_delivery' and w.destination='release' and r.status='approved' and w.status in ('ready_for_labelcaster','monitoring') then
  if nullif(trim(p_reference),'') is null then raise exception 'Actual Labelcaster delivery reference required'; end if;
  insert into public.distribution_jobs(artist_id,release_id,destination,status,provider_reference)
  values(r.artist_id,r.id,'Labelcaster','complete',trim(p_reference)) on conflict(release_id,destination,job_type)
  do update set status='complete',provider_reference=excluded.provider_reference,error_message=null,updated_at=now();
 else raise exception 'Action not permitted for this submission state'; end if;
 insert into public.audit_log(actor_id,action,entity_type,entity_id,after_data) values(p_admin,'pipeline_'||p_action,'release',r.id,jsonb_build_object('reference',p_reference));
 select status into w.status from public.odiin_submission_workflow where release_id=p_release;
 return w.status;
end $$;
revoke all on function public.odiin_pipeline_action(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.odiin_pipeline_action(uuid,text,uuid,text) to service_role;
revoke execute on function public.odiin_admin_workflow_action(uuid,text,text) from public,anon,authenticated;
revoke all on function private.odiin_refresh_pipeline(uuid) from public,anon,authenticated;
grant execute on function private.odiin_refresh_pipeline(uuid) to service_role;

create or replace function private.odiin_pipeline_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare rid uuid; v jsonb:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
 if tg_table_name='recordings' then
  for rid in select release_id from public.release_tracks where recording_id=(v->>'id')::uuid loop perform private.odiin_refresh_pipeline(rid); end loop;
 else
  rid:=case when tg_table_name='releases' then (v->>'id')::uuid else (v->>'release_id')::uuid end;
  perform private.odiin_refresh_pipeline(rid);
 end if;
 return null;
end $$;
revoke all on function private.odiin_pipeline_changed() from public,anon,authenticated;
do $$ declare tbl text; begin
 foreach tbl in array array['releases','release_tracks','recordings','assets','agreements','distribution_jobs'] loop
  execute format('create trigger odiin_pipeline_changed after insert or update or delete on public.%I for each row execute function private.odiin_pipeline_changed()',tbl);
 end loop;
end $$;
-- Artists cannot forge clearance, agreement verification or delivery acknowledgement.
drop policy if exists workflow_artist_insert on public.odiin_submission_workflow;
revoke insert,update,delete on public.odiin_submission_workflow from authenticated;
grant select on public.odiin_submission_workflow to authenticated;
grant all on public.odiin_submission_workflow to service_role;

-- Bound uploads are immutable through artist credentials. Service-admin removal stays explicit.
create or replace function private.odiin_object_is_bound(bucket text,path text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.assets a where a.bucket_id=bucket and a.object_path=path)
 or (bucket='release-audio' and exists(select 1 from public.recordings r where r.master_path=path))
 or (bucket='artist-documents' and exists(select 1 from public.agreements a where a.document_path=path));
$$;
revoke all on function private.odiin_object_is_bound(text,text) from public,anon;
grant execute on function private.odiin_object_is_bound(text,text) to authenticated,service_role;
create policy preserve_bound_upload_update on storage.objects as restrictive for update to authenticated
 using (not private.odiin_object_is_bound(bucket_id,name)) with check (not private.odiin_object_is_bound(bucket_id,name));
create policy preserve_bound_upload_delete on storage.objects as restrictive for delete to authenticated
 using (not private.odiin_object_is_bound(bucket_id,name));

-- Refresh only workflow state for existing releases. No automatic signing, approval or dispatch.
do $$ declare rid uuid; begin for rid in select id from public.releases where not is_sandbox loop perform private.odiin_refresh_pipeline(rid); end loop; end $$;
do $$ declare tbl text; begin
 foreach tbl in array array['odiin_submission_workflow','odiin_workflow_events'] loop
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=tbl) then
   execute format('alter publication supabase_realtime add table public.%I',tbl);
  end if;
 end loop;
end $$;
