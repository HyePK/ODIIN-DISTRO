alter table public.artist_profiles drop constraint artist_profiles_tier_check;
alter table public.artist_profiles add constraint artist_profiles_tier_check check(tier in ('free','studio','radio','pro','collaborator','ambassador'));
create table public.epk_drafts (
 artist_id uuid primary key references public.artist_profiles(id) on delete cascade,
 content jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);
alter table public.epk_drafts enable row level security;
grant select,insert,update on public.epk_drafts to authenticated;
create policy epk_drafts_read on public.epk_drafts for select to authenticated using(artist_id=(select auth.uid()));
create policy epk_drafts_insert on public.epk_drafts for insert to authenticated with check(artist_id=(select auth.uid()));
create policy epk_drafts_update on public.epk_drafts for update to authenticated using(artist_id=(select auth.uid())) with check(artist_id=(select auth.uid()));
create or replace function public.submit_artist_release(payload jsonb) returns uuid language plpgsql security invoker set search_path='' as $$
declare uid uuid:=auth.uid(); rid uuid:=(payload->>'id')::uuid; rec uuid:=(payload->>'recording_id')::uuid; audio text:=payload->>'audio_path'; art text:=payload->>'artwork_path'; sandbox boolean:=coalesce((payload->>'is_sandbox')::boolean,false); channels text[]:=array['Mogul registration','Labelcaster'];
begin
 if uid is null then raise exception 'Sign in to upload a release'; end if;
 if exists(select 1 from public.releases where id=rid and artist_id=uid) then return rid; end if;
 if coalesce(length(trim(payload->>'title')),0)=0 or coalesce(length(trim(payload->>'primary_artist')),0)=0 then raise exception 'Release title and artist name are required'; end if;
 if audio is null or split_part(audio,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-audio' and name=audio) then raise exception 'Upload an audio master before submitting'; end if;
 if art is null or split_part(art,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-artwork' and name=art) then raise exception 'Upload cover artwork before submitting'; end if;
 if coalesce((payload->>'radio')::boolean,false) then
  if not exists(select 1 from public.artist_profiles where id=uid and tier in ('radio','pro') and account_status='active') then raise exception 'Radio submissions require Radio or Pro access'; end if;
  channels:=array_append(channels,'OTS Global Radio');
 end if;
 insert into public.releases(id,artist_id,title,release_type,primary_artist,upc,release_date,status,channels,artwork_path,is_sandbox)
 values(rid,uid,trim(payload->>'title'),payload->>'release_type',trim(payload->>'primary_artist'),nullif(payload->>'upc',''),nullif(payload->>'release_date','')::date,case when sandbox then 'draft' else 'review' end,channels,art,sandbox);
 insert into public.recordings(id,owner_artist_id,title,primary_artist,isrc,master_path) values(rec,uid,trim(payload->>'title'),trim(payload->>'primary_artist'),nullif(payload->>'isrc',''),audio);
 insert into public.release_tracks(release_id,recording_id,track_number,disc_number) values(rid,rec,1,1);
 insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,mime_type,size_bytes) values
 (uid,rid,rec,'master','release-audio',audio,payload->>'audio_mime',(payload->>'audio_size')::bigint),
 (uid,rid,null,'artwork','release-artwork',art,payload->>'artwork_mime',(payload->>'artwork_size')::bigint);
 return rid;
end;$$;
revoke all on function public.submit_artist_release(jsonb) from public,anon;
grant execute on function public.submit_artist_release(jsonb) to authenticated;
create or replace function private.queue_release_destinations() returns trigger language plpgsql security definer set search_path='' as $$
declare dest text; begin
 foreach dest in array new.channels loop
 insert into public.distribution_jobs(artist_id,release_id,destination,status,error_message)
 values(new.artist_id,new.id,dest,case when new.is_sandbox or dest in ('Mogul registration','Labelcaster') then 'blocked' else 'queued' end,
 case when new.is_sandbox then 'Sandbox: no external delivery.' when dest='Mogul registration' then 'Held for registration review: official outbound API mapping is not configured.' when dest='Labelcaster' then 'Held for delivery review: official outbound API mapping is not configured.' else null end)
 on conflict(release_id,destination,job_type) do nothing;
 end loop;return new;
end;$$;
revoke all on function private.queue_release_destinations() from public,anon,authenticated;
