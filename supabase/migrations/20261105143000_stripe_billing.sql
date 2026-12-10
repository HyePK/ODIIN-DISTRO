create extension if not exists supabase_vault with schema vault;

alter table public.artist_subscriptions
  add column if not exists provider_customer_id text,
  add column if not exists provider_payment_link_id text,
  add column if not exists last_provider_event_id text;

create unique index if not exists artist_subscriptions_provider_subscription_uidx
  on public.artist_subscriptions(provider_subscription_id)
  where provider_subscription_id is not null;

create table if not exists public.stripe_webhook_events (
  event_id text primary key,
  event_type text not null,
  livemode boolean not null,
  status text not null default 'received' check (status in ('received','processed','failed','ignored')),
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.stripe_webhook_events enable row level security;
revoke all on public.stripe_webhook_events from public, anon, authenticated;

create or replace function public.get_odiin_stripe_webhook_secret()
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'odiin_stripe_webhook_test'
  order by created_at desc
  limit 1;
$$;

revoke all on function public.get_odiin_stripe_webhook_secret() from public, anon, authenticated;
grant execute on function public.get_odiin_stripe_webhook_secret() to service_role;

