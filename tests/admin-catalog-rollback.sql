begin;
set local role service_role;
do $$
declare artist uuid:='48a9154d-5dfa-4b82-8869-6e89fbf9b930'; actor uuid:='5775b943-c3c7-4dbd-bb9e-0b53abc338f3'; rid uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); t1 uuid:=gen_random_uuid();t2 uuid:=gen_random_uuid();
begin
 if not exists(select 1 from public.artist_profiles where id=artist) then raise exception 'QA artist missing'; end if;
 insert into public.releases(id,artist_id,title,primary_artist,release_type,status,is_sandbox) values(rid,artist,'Admin control rollback test','Sandbox','Single','draft',true);
 insert into public.recordings(id,owner_artist_id,title,primary_artist,master_path) values(a,artist,'Sandbox A','Sandbox',artist::text||'/admin-rollback/a.wav'),(b,artist,'Sandbox B','Sandbox',artist::text||'/admin-rollback/b.wav');
 insert into public.release_tracks(release_id,recording_id,track_number,disc_number) values(rid,a,1,1),(rid,b,2,1);
 insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path) values(artist,rid,a,'master','release-audio',artist::text||'/admin-rollback/a.wav');
 insert into public.global_playlists(id,name,is_public,created_by) values(p,'Admin rollback test',false,actor);
 insert into public.global_playlist_tracks(id,playlist_id,recording_id,artist_id,position,added_by) values(t1,p,a,artist,0,actor),(t2,p,b,artist,1,actor);
 perform public.admin_catalog_action(actor,'playlist_order',p,jsonb_build_object('ids',jsonb_build_array(t2,t1)));
 if (select position from public.global_playlist_tracks where id=t2)<>0 then raise exception 'Ordering failed'; end if;
 begin
  perform public.admin_catalog_action(actor,'playlist_order',p,jsonb_build_object('ids',jsonb_build_array(t1,t1)));
  raise exception 'Duplicate order was accepted';
 exception when raise_exception then
  if sqlerrm='Duplicate order was accepted' then raise; end if;
 end;
 perform public.admin_catalog_action(actor,'delete_recording',a,'{}');
 if exists(select 1 from public.global_playlist_tracks where recording_id=a) or exists(select 1 from public.release_tracks where recording_id=a) then raise exception 'Deleted recording still linked'; end if;
 if not exists(select 1 from public.recordings where id=a and archived_at is not null and master_path is null) then raise exception 'History not retained'; end if;
 if not exists(select 1 from public.admin_file_deletions where object_path=artist::text||'/admin-rollback/a.wav') then raise exception 'File cleanup not queued'; end if;
 perform public.admin_catalog_action(actor,'delete_release',rid,'{}');
 if exists(select 1 from public.releases where id=rid) then raise exception 'Release not deleted'; end if;
 if not exists(select 1 from public.recordings where id=b and archived_at is not null) then raise exception 'Release music not archived'; end if;
end $$;
rollback;
select 'Rollback verification passed: playlist ordering, duplicate rejection, music deletion, history retention, cleanup queue and release deletion' as result;
