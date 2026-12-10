drop function if exists public.get_odiin_stripe_webhook_secret();

create or replace function public.get_odiin_stripe_webhook_secret(secret_name text)
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = secret_name
    and secret_name in ('odiin_stripe_webhook_test','odiin_stripe_webhook_live')
  order by created_at desc
  limit 1;
$$;

revoke all on function public.get_odiin_stripe_webhook_secret(text) from public, anon, authenticated;
grant execute on function public.get_odiin_stripe_webhook_secret(text) to service_role;

