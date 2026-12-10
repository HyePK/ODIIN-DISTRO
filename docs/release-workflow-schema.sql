-- Service-only allocator. Uses the existing ODIIN registrant and protected sequence.
create or replace function public.allocate_original_release_isrc(target_release uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare item record; origin text;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','') <> 'service_role' then
    raise exception 'Service authorization required';
  end if;
  select submission_origin into origin from public.releases where id=target_release and not is_sandbox and status in ('draft','review') for update;
  if origin is distinct from 'ORIGINAL' then return; end if;
  for item in select r.id from public.recordings r join public.release_tracks t on t.recording_id=r.id
    where t.release_id=target_release and nullif(trim(r.isrc),'') is null
  loop
    update public.recordings set isrc=private.next_odiin_isrc() where id=item.id and nullif(trim(isrc),'') is null;
  end loop;
end;
$$;
revoke all on function public.allocate_original_release_isrc(uuid) from public,anon,authenticated;
grant execute on function public.allocate_original_release_isrc(uuid) to service_role;
grant usage on schema private to service_role;
grant execute on function private.next_odiin_isrc() to service_role;
