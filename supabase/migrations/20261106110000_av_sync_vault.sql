-- Only the trusted service role can read the Distro-to-Streaming signing key.
create or replace function public.av_internal_sync_secret()
returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name='odiin-av-sync' limit 1
$$;
revoke all on function public.av_internal_sync_secret() from public, anon, authenticated;
grant execute on function public.av_internal_sync_secret() to service_role;
