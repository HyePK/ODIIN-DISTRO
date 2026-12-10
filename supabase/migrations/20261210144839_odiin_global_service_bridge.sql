create table if not exists public.odiin_global_bridge_config(service text primary key, secret text not null, origin text not null);
alter table public.odiin_global_bridge_config enable row level security;
revoke all on public.odiin_global_bridge_config from anon, authenticated;
grant all on public.odiin_global_bridge_config to service_role;
create table if not exists public.odiin_global_bridge_users(user_id uuid primary key references auth.users(id) on delete cascade, global_id uuid not null, service text not null, hub_session text not null, updated_at timestamptz not null default now());
alter table public.odiin_global_bridge_users enable row level security;
revoke all on public.odiin_global_bridge_users from anon, authenticated;
grant all on public.odiin_global_bridge_users to service_role;
