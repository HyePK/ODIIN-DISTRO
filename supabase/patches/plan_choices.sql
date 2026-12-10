create table public.artist_plan_requests(artist_id uuid primary key references public.artist_profiles(id) on delete cascade,tier text not null check(tier in ('free','studio','radio','pro')),updated_at timestamptz not null default now());
alter table public.artist_plan_requests enable row level security;
grant select,insert,update on public.artist_plan_requests to authenticated;
create policy artist_plan_request_read on public.artist_plan_requests for select to authenticated using(artist_id=(select auth.uid()) or private.is_admin());
create policy artist_plan_request_insert on public.artist_plan_requests for insert to authenticated with check(artist_id=(select auth.uid()));
create policy artist_plan_request_update on public.artist_plan_requests for update to authenticated using(artist_id=(select auth.uid())) with check(artist_id=(select auth.uid()));