alter table public.odiin_global_bridge_users add column if not exists enabled boolean not null default true;
grant select(user_id,enabled) on public.odiin_global_bridge_users to authenticated;
create policy global_user_status_read on public.odiin_global_bridge_users for select to authenticated using(user_id=(select auth.uid()));
do $policy$ declare item record; begin
 for item in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity and c.relname not in ('odiin_global_bridge_users','odiin_global_bridge_config')
 loop
  execute format('create policy odiin_global_account_enabled on public.%I as restrictive for all to authenticated using (not exists(select 1 from public.odiin_global_bridge_users g where g.user_id=(select auth.uid()) and not g.enabled)) with check (not exists(select 1 from public.odiin_global_bridge_users g where g.user_id=(select auth.uid()) and not g.enabled))',item.relname);
 end loop;
end $policy$;
