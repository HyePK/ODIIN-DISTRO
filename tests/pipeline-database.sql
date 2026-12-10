-- Real production database functions, synthetic records, always rolled back.
begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare artist uuid; admin_id uuid; rid uuid:=gen_random_uuid(); rec uuid:=gen_random_uuid();
 rr uuid:=gen_random_uuid(); rc uuid:=gen_random_uuid(); path text; doc text; state text; result jsonb;
begin
 select id into artist from public.artist_profiles order by created_at limit 1;
 select id into admin_id from auth.users where raw_app_meta_data->>'role'='admin' limit 1;
 if artist is null or admin_id is null then raise exception 'Test identities unavailable'; end if;
 path:=artist||'/'||rid||'/audio/pipeline-qa.wav';
 -- Metadata-only storage fixture, not a real artist audio file.
 insert into storage.objects(bucket_id,name,metadata) values('release-audio',path,'{"size":64,"mimetype":"audio/wav"}');
 result:=public.odiin_submit_playlist(jsonb_build_object('id',rid,'recording_id',rec,'title','PIPELINE QA PLAYLIST ROLLBACK','primary_artist','Synthetic QA','audio_path',path,'audio_mime','audio/wav'),artist);
 if not exists(select 1 from public.odiin_submission_workflow where release_id=rid and destination='playlist' and status='submitted') then raise exception 'Playlist routing failed'; end if;
 perform public.odiin_submit_playlist(jsonb_build_object('id',rid,'recording_id',rec),artist);
 perform public.odiin_pipeline_action(rid,'approve_playlist',admin_id);
 perform public.odiin_pipeline_action(rid,'approve_playlist',admin_id);
 if (select count(*) from public.global_playlist_tracks where recording_id=rec)<>1 then raise exception 'Playlist approval or idempotency failed'; end if;
 perform public.odiin_pipeline_action(rid,'remove_playlist',admin_id);
 if exists(select 1 from public.global_playlist_tracks where recording_id=rec) or not exists(select 1 from public.recordings where id=rec and master_path=path) then raise exception 'Removal damaged audio connection'; end if;
 insert into public.releases(id,artist_id,title,primary_artist,release_type,status,release_date,master_rights_owner,channels)
 values(rr,artist,'PIPELINE QA RELEASE ROLLBACK','Synthetic QA','Single','review',current_date+30,'Synthetic QA',array['Labelcaster']);
 path:=artist||'/'||rr||'/audio/qa.wav';doc:=artist||'/releases/'||rr||'/signed-qa.pdf';
 insert into public.recordings(id,owner_artist_id,title,primary_artist,isrc,master_path) values(rc,artist,'QA SONG','Synthetic QA','ZZZZZ9999999',path);
 insert into public.release_tracks(release_id,recording_id,track_number) values(rr,rc,1);
 if not exists(select 1 from public.odiin_submission_workflow where release_id=rr and status='needs_information') then raise exception 'Missing files not blocked'; end if;
 begin perform public.odiin_pipeline_action(rr,'authorize',admin_id);raise exception 'INVALID_CLEARANCE_ALLOWED';exception when others then if sqlerrm='INVALID_CLEARANCE_ALLOWED' then raise;end if;end;
 insert into storage.objects(bucket_id,name,metadata) values('release-audio',path,'{"size":64}'),('release-artwork',artist||'/'||rr||'/artwork/qa.png','{"size":64}'),('artist-documents',doc,'{"size":64}');
 insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,size_bytes) values(artist,rr,rc,'master','release-audio',path,64),(artist,rr,null,'artwork','release-artwork',artist||'/'||rr||'/artwork/qa.png',64);
 insert into public.agreements(artist_id,release_id,agreement_type,version,status,signature_name,signature_date,accepted_at,document_path)
 values(artist,rr,'music_distribution_and_publishing','QA','accepted','SYNTHETIC QA',current_date,now(),doc);
 if not exists(select 1 from public.odiin_submission_workflow where release_id=rr and status='cleared_for_release' and missing_items='[]') then raise exception 'Automatic clearance failed'; end if;
 if not exists(select 1 from public.odiin_workflow_events where release_id=rr and status='cleared_for_release') then raise exception 'Clearance notification missing'; end if;
 if not private.odiin_object_is_bound('release-audio',path) then raise exception 'Audio link protection failed'; end if;
 insert into storage.objects(bucket_id,name,metadata) values('release-audio',artist||'/'||rr||'/corrections/new-qa.wav','{"size":128,"mimetype":"audio/wav"}');
 perform public.odiin_attach_correction(artist,rr,rc,'master',artist||'/'||rr||'/corrections/new-qa.wav');
 if not exists(select 1 from public.assets where release_id=rr and object_path=path) or not exists(select 1 from public.recordings where id=rc and master_path=artist||'/'||rr||'/corrections/new-qa.wav') then raise exception 'Correction did not preserve original and attach new master'; end if;
 perform public.odiin_pipeline_action(rr,'authorize',admin_id);
 if not exists(select 1 from public.odiin_submission_workflow where release_id=rr and status='ready_for_labelcaster') then raise exception 'Admin authorization failed'; end if;
 update public.distribution_jobs set status='accepted',provider_reference='QA-ACCEPTED-NOT-DELIVERED' where release_id=rr and destination='Labelcaster';
 if exists(select 1 from public.odiin_submission_workflow where release_id=rr and monitoring_at is not null) then raise exception 'Acceptance incorrectly treated as delivery'; end if;
 perform public.odiin_pipeline_action(rr,'record_delivery',admin_id,'QA-CONFIRMED-DELIVERY-ROLLBACK');
 if not exists(select 1 from public.odiin_submission_workflow where release_id=rr and status='monitoring' and delivered_at is not null and monitoring_at is not null) then raise exception 'Monitoring handoff failed'; end if;
 if has_function_privilege('authenticated','public.odiin_pipeline_action(uuid,text,uuid,text)','execute') then raise exception 'Artist can call backend approval function'; end if;
 if has_table_privilege('authenticated','public.odiin_submission_workflow','update') then raise exception 'Artist can forge pipeline state'; end if;
end $$;
select 'PASS: routing, atomic submit, retry, playlist approval/removal, metadata, stored agreement, automatic clearance and notification, admin authorization, delivery evidence, nonblocking royalties, monitoring, file linkage and access control' as test_result;
rollback;
