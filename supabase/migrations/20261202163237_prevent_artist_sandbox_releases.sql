create or replace function private.force_artist_releases_to_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_sandbox
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    new.is_sandbox := false;
    if new.status = 'draft' then
      new.status := 'review';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists force_artist_releases_to_review on public.releases;
create trigger force_artist_releases_to_review
before insert or update of is_sandbox, status on public.releases
for each row execute function private.force_artist_releases_to_review();

revoke all on function private.force_artist_releases_to_review() from public, anon, authenticated;
