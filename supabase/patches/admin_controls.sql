alter table public.recordings add column if not exists archived_at timestamptz;
-- Durable file cleanup outbox. Only the authenticated admin endpoint uses these functions.
create table if not exists public.admin_file_deletions (
 id uuid primary key default gen_random_uuid(), bucket_id text not null, object_path text not null,
 created_at timestamptz not null default now(), unique(bucket_id,object_path)
);
alter table public.admin_file_deletions enable row level security;
revoke all on public.admin_file_deletions from anon,authenticated;
grant all on public.admin_file_deletions to service_role;

create or replace function public.admin_catalog_action(actor uuid, operation text, target uuid, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r record; ids uuid[]; actual uuid[]; snapshot jsonb; n integer;
begin
 -- Execution is restricted to service_role; admin-manage validates the live Auth user and binds actor.
 if actor is null then raise exception 'Verified administrator is required'; end if;
 if operation='add_release' then
  if not exists(select 1 from public.artist_profiles where id=target) then raise exception 'Artist not found'; end if;
  if split_part(payload->>'audio_path','/',1)<>target::text or split_part(payload->>'artwork_path','/',1)<>target::text then raise exception 'Files must belong to this artist'; end if;
  if not exists(select 1 from storage.objects where bucket_id='release-audio' and name=payload->>'audio_path') or not exists(select 1 from storage.objects where bucket_id='release-artwork' and name=payload->>'artwork_path') then raise exception 'Upload both files before saving the release'; end if;
  if exists(select 1 from public.releases where id=(payload->>'id')::uuid and artist_id=target) then return jsonb_build_object('ok',true); end if;
  insert into public.releases(id,artist_id,title,primary_artist,release_type,status,artwork_path,channels) values((payload->>'id')::uuid,target,payload->>'title',payload->>'primary_artist','Single','review',payload->>'artwork_path',array['Mogul registration','Labelcaster']);
  insert into public.recordings(id,owner_artist_id,title,primary_artist,master_path) values((payload->>'recording_id')::uuid,target,payload->>'title',payload->>'primary_artist',payload->>'audio_path');
  insert into public.release_tracks(release_id,recording_id,track_number,disc_number) values((payload->>'id')::uuid,(payload->>'recording_id')::uuid,1,1);
  insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,mime_type,size_bytes) values
  (target,(payload->>'id')::uuid,(payload->>'recording_id')::uuid,'master','release-audio',payload->>'audio_path',payload->>'audio_mime',(payload->>'audio_size')::bigint),
  (target,(payload->>'id')::uuid,null,'artwork','release-artwork',payload->>'artwork_path',payload->>'artwork_mime',(payload->>'artwork_size')::bigint);
 elsif operation='replace_asset' then
  select * into r from public.assets where id=target for update;
  if not found then raise exception 'Upload not found'; end if;
  snapshot:=to_jsonb(r);
  if split_part(payload->>'path','/',1)<>r.artist_id::text or not exists(select 1 from storage.objects where bucket_id=r.bucket_id and name=payload->>'path') then raise exception 'Upload the replacement to this artist first'; end if;
  update public.assets set object_path=payload->>'path',mime_type=payload->>'mime',size_bytes=(payload->>'size')::bigint where id=target;
  if r.bucket_id='release-audio' then update public.recordings set master_path=payload->>'path' where master_path=r.object_path; end if;
  if r.bucket_id='release-artwork' then update public.releases set artwork_path=payload->>'path' where artwork_path=r.object_path; end if;
  if r.object_path<>payload->>'path' then insert into public.admin_file_deletions(bucket_id,object_path) values(r.bucket_id,r.object_path) on conflict do nothing; end if;
 elsif operation='prepare_account_delete' then
  if target=actor then raise exception 'Administrator accounts cannot be deleted here'; end if;
  if exists(select 1 from public.platform_revenue_entries p join public.playback_sessions s on s.id=p.playback_session_id join public.recordings r on r.id=s.recording_id where r.owner_artist_id=target) or exists(select 1 from public.payout_requests where artist_id=target) or exists(select 1 from public.ledger_entries where artist_id=target) or exists(select 1 from public.payouts where artist_id=target) or exists(select 1 from public.royalty_statements where artist_id=target) or exists(select 1 from public.external_statements where artist_id=target) then raise exception 'This account has financial history. Suspend it instead; archive its financial records before permanent deletion.'; end if;
  if exists(select 1 from public.registration_cases where created_by=target) or exists(select 1 from public.recovery_cases where created_by=target) or exists(select 1 from public.royalty_searches where created_by=target) or exists(select 1 from public.integration_jobs where requested_by=target) then raise exception 'This account created operational records. Reassign those records before deletion.'; end if;
  select to_jsonb(x) into snapshot from public.artist_profiles x where id=target for update;
  update public.artist_profiles set account_status='banned',is_published=false where id=target;
  insert into public.admin_file_deletions(bucket_id,object_path)
   select bucket_id,name from storage.objects where bucket_id in ('release-audio','release-artwork','artist-media','artist-documents','epk-files','artist-chat') and (split_part(name,'/',1)=target::text or owner_id=target::text) on conflict do nothing;
  delete from public.artist_chat_messages where artist_id=target;
  delete from public.global_playlist_tracks where artist_id=target or recording_id in(select id from public.recordings where owner_artist_id=target);
  delete from public.release_tracks where recording_id in(select id from public.recordings where owner_artist_id=target);
 elsif operation='playlist_order' then
  perform 1 from public.global_playlists where id=target for update;
  if not found then raise exception 'Playlist not found'; end if;
  select array_agg(value::uuid order by ordinality) into ids from jsonb_array_elements_text(payload->'ids') with ordinality;
  select array_agg(id order by id) into actual from public.global_playlist_tracks where playlist_id=target;
  if coalesce(cardinality(ids),0)<>coalesce(cardinality(actual),0) or coalesce((select array_agg(x order by x) from unnest(ids) x),'{}'::uuid[])<>coalesce(actual,'{}'::uuid[]) then raise exception 'Playlist changed. Refresh before saving the order.'; end if;
  update public.global_playlist_tracks t set position=x.pos-1 from unnest(ids) with ordinality x(id,pos) where t.id=x.id and t.playlist_id=target;
 elsif operation='delete_release' then
  select to_jsonb(x) into snapshot from public.releases x where id=target for update;
  if snapshot is null then raise exception 'Release not found'; end if;
  insert into public.admin_file_deletions(bucket_id,object_path) select bucket_id,object_path from public.assets where release_id=target on conflict do nothing;
  -- Remove recordings only when this is their only release. Preserve shared recordings and masters.
  for r in select recording_id from public.release_tracks where release_id=target loop
   if not exists(select 1 from public.release_tracks where recording_id=r.recording_id and release_id<>target) then
    perform public.admin_catalog_action(actor,'delete_recording',r.recording_id,'{}');
   else
    delete from public.admin_file_deletions q using public.assets a where a.recording_id=r.recording_id and q.bucket_id=a.bucket_id and q.object_path=a.object_path;
    update public.assets set release_id=null where release_id=target and recording_id=r.recording_id;
   end if;
  end loop;
  delete from public.releases where id=target;
 elsif operation='delete_recording' then
  select to_jsonb(x) into snapshot from public.recordings x where id=target for update;
  if snapshot is null then raise exception 'Recording not found'; end if;
  insert into public.admin_file_deletions(bucket_id,object_path) select bucket_id,object_path from public.assets where recording_id=target on conflict do nothing;
  if nullif(snapshot->>'master_path','') is not null then
   insert into public.admin_file_deletions(bucket_id,object_path) values('release-audio',snapshot->>'master_path') on conflict do nothing;
  end if;
  delete from public.global_playlist_tracks where recording_id=target;
  delete from public.release_tracks where recording_id=target;
  -- Retain recording identity and historical listening/royalty references.
  delete from public.assets where recording_id=target;
  update public.recordings set master_path=null,archived_at=now() where id=target;
 elsif operation='delete_asset' then
  select * into r from public.assets where id=target for update;
  if not found then raise exception 'Upload not found'; end if;
  snapshot:=to_jsonb(r);
  insert into public.admin_file_deletions(bucket_id,object_path) values(r.bucket_id,r.object_path) on conflict do nothing;
  if r.bucket_id='release-audio' then
   delete from public.global_playlist_tracks where recording_id in(select id from public.recordings where master_path=r.object_path);
   update public.recordings set master_path=null where master_path=r.object_path;
  end if;
  if r.bucket_id='release-artwork' then update public.releases set artwork_path=null where artwork_path=r.object_path; end if;
  delete from public.assets where id=target;
 elsif operation='delete_epk' then
  select * into r from public.epks where id=target for update;
  if not found then raise exception 'EPK not found'; end if;
  snapshot:=to_jsonb(r);
  if r.object_path is not null then insert into public.admin_file_deletions(bucket_id,object_path) values(r.bucket_id,r.object_path) on conflict do nothing; end if;
  delete from public.epks where id=target;
 elsif operation='delete_chat' then
  select * into r from public.artist_chat_messages where id=target for update;
  if not found then raise exception 'Message not found'; end if;
  snapshot:=to_jsonb(r);
  if r.attachment_path is not null then insert into public.admin_file_deletions(bucket_id,object_path) values(r.attachment_bucket,r.attachment_path) on conflict do nothing; end if;
  delete from public.artist_chat_messages where id=target;
 else raise exception 'Unsupported catalog operation';
 end if;
 insert into public.audit_log(actor_id,action,entity_type,entity_id,before_data,after_data) values(actor,operation,'admin_catalog',target,snapshot,payload);
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function public.admin_catalog_action(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_catalog_action(uuid,text,uuid,jsonb) to service_role;
