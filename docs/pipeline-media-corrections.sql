create or replace function public.odiin_attach_correction(p_artist uuid,p_release uuid,p_recording uuid,p_kind text,p_path text) returns void
language plpgsql security invoker set search_path='' as $$
declare r public.releases%rowtype; bucket text; bytes bigint; mime text;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Backend access required'; end if;
 select * into r from public.releases where id=p_release for update;
 if r.id is null or r.artist_id<>p_artist or r.status not in ('draft','review') then raise exception 'Only the artist can correct files before approval'; end if;
 if p_kind not in ('master','artwork') then raise exception 'Invalid media type'; end if;
 bucket:=case when p_kind='master' then 'release-audio' else 'release-artwork' end;
 if split_part(p_path,'/',1)<>p_artist::text or split_part(p_path,'/',2)<>p_release::text then raise exception 'Foreign upload path'; end if;
 select (metadata->>'size')::bigint,metadata->>'mimetype' into bytes,mime from storage.objects where bucket_id=bucket and name=p_path;
 if coalesce(bytes,0)<=0 then raise exception 'Verified uploaded object required'; end if;
 if p_kind='master' then
  if not exists(select 1 from public.release_tracks t join public.recordings c on c.id=t.recording_id where t.release_id=p_release and c.id=p_recording and c.owner_artist_id=p_artist) then raise exception 'Track ownership mismatch'; end if;
  update public.recordings set master_path=p_path where id=p_recording;
 else update public.releases set artwork_path=p_path,updated_at=now() where id=p_release; end if;
 -- Keep every previous asset and original object. New active paths identify the current media.
 if not exists(select 1 from public.assets where release_id=p_release and bucket_id=bucket and object_path=p_path) then
  insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,size_bytes,mime_type)
  values(p_artist,p_release,case when p_kind='master' then p_recording else null end,p_kind,bucket,p_path,bytes,mime);
 end if;
 perform private.odiin_refresh_pipeline(p_release);
end $$;
revoke all on function public.odiin_attach_correction(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.odiin_attach_correction(uuid,uuid,uuid,text,text) to service_role;

create or replace function private.odiin_preserve_media_links() returns trigger
language plpgsql set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'role','')='service_role' or private.is_admin() or current_user='postgres' then
  if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_table_name='recordings' and tg_op='UPDATE' then
  if (new.master_path,new.owner_artist_id) is distinct from (old.master_path,old.owner_artist_id) then raise exception 'Use the verified file correction workflow; existing audio links are protected'; end if;
 elsif tg_op='DELETE' or tg_table_name='assets' then
  raise exception 'Linked release media can only be removed by an administrator';
 end if;
 return new;
end $$;
revoke all on function private.odiin_preserve_media_links() from public,anon,authenticated;
create trigger odiin_preserve_recording_links before update or delete on public.recordings for each row execute function private.odiin_preserve_media_links();
create trigger odiin_preserve_asset_links before update or delete on public.assets for each row execute function private.odiin_preserve_media_links();
