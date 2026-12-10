-- Audiovisual intake is separate from sound-recording and publishing grants.
create table public.av_titles (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references auth.users(id),
  title text not null check (length(trim(title)) between 1 and 300),
  title_type text not null check (title_type in ('film','documentary','series','music_video')),
  synopsis text not null default '',
  languages text[] not null default '{}',
  territories text[] not null default '{}',
  licensing_models text[] not null default '{}',
  exclusivity text not null default 'nonexclusive' check (exclusivity in ('nonexclusive','exclusive','negotiated')),
  term_start date,
  term_end date,
  rights_claim jsonb not null default '{}'::jsonb,
  separate_music_rights_granted boolean not null default false,
  status text not null default 'draft' check (status in ('draft','submitted','rights_review','technical_review','approved','rejected','takedown_requested','taken_down')),
  review_note text not null default '',
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (term_end is null or term_start is null or term_end >= term_start),
  check (separate_music_rights_granted = false)
);
create index av_titles_creator_idx on public.av_titles(creator_id, created_at desc);
create table public.av_assets (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.av_titles(id) on delete cascade,
  creator_id uuid not null references auth.users(id),
  kind text not null check (kind in ('master','artwork','metadata','chain_of_title','music_clearance','caption','trailer')),
  object_path text not null unique,
  mime_type text not null,
  byte_size bigint not null check (byte_size > 0),
  qc_status text not null default 'pending' check (qc_status in ('pending','passed','failed')),
  qc_note text not null default '',
  created_at timestamptz not null default now(),
  unique (title_id,kind,object_path)
);
create index av_assets_title_idx on public.av_assets(title_id);
create table public.av_agreements (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.av_titles(id),
  creator_id uuid not null references auth.users(id),
  template_version text not null,
  template_sha256 text not null,
  schedule_snapshot jsonb not null,
  signed_pdf_path text,
  signature_name text,
  signed_at timestamptz,
  status text not null default 'pending' check (status in ('pending','signed','void')),
  created_at timestamptz not null default now(),
  check (status <> 'signed' or (signed_pdf_path is not null and signature_name is not null and signed_at is not null))
);
create table public.av_delivery (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.av_titles(id),
  destination text not null default 'odiin-streaming' check (destination = 'odiin-streaming'),
  status text not null default 'pending' check (status in ('pending','transferring','accepted','live','failed','takedown_requested','taken_down')),
  external_id text,
  attempt_count integer not null default 0,
  error_message text not null default '',
  updated_at timestamptz not null default now(),
  unique(title_id,destination)
);
-- No artist may grant approval, create a signed agreement, or change QC from the browser.
create or replace function public.av_guard_title() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.creator_id <> old.creator_id or new.id <> old.id then raise exception 'Title identity is immutable'; end if;
  if not (private.is_admin() or (select auth.role())='service_role') then
    if old.status <> 'draft' or new.status not in ('draft','submitted') then raise exception 'Draft only'; end if;
    if new.approved_at is distinct from old.approved_at or new.review_note is distinct from old.review_note then raise exception 'Review is administrator only'; end if;
    if new.status = 'submitted' and (cardinality(new.territories)=0 or cardinality(new.licensing_models)=0 or new.term_start is null or new.term_end is null or not exists(select 1 from public.av_assets where title_id=new.id and kind='master') or not exists(select 1 from public.av_assets where title_id=new.id and kind='chain_of_title')) then raise exception 'Complete rights, term, master and chain of title before submission'; end if;
  end if;
  if new.status='approved' and old.status is distinct from 'approved' then
    if old.status not in ('submitted','rights_review','technical_review')
      or not exists(select 1 from public.av_agreements a where a.title_id=new.id and a.status='signed')
      or not exists(select 1 from public.av_assets a where a.title_id=new.id and a.kind='master' and a.qc_status='passed')
      or not exists(select 1 from public.av_assets a where a.title_id=new.id and a.kind='chain_of_title' and a.qc_status='passed')
      or coalesce(new.rights_claim->>'disputed','false')='true'
      or new.exclusivity='negotiated' then
      raise exception 'Signed agreement, passed QC and standard undisputed rights required';
    end if;
    new.approved_at=now();
  end if;
  new.updated_at=now(); return new;
end $$;
create trigger av_title_guard before update on public.av_titles for each row execute function public.av_guard_title();
create or replace function public.av_guard_asset() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists(select 1 from public.av_titles t where t.id=new.title_id and t.creator_id=new.creator_id and t.status='draft') and not (private.is_admin() or (select auth.role())='service_role') then raise exception 'Assets require an owned draft'; end if;
  if split_part(new.object_path,'/',1) <> new.creator_id::text or split_part(new.object_path,'/',2) <> new.title_id::text then raise exception 'Asset path mismatch'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='av-private' and o.name=new.object_path) then raise exception 'Private asset must finish uploading first'; end if;
  if not (private.is_admin() or (select auth.role())='service_role') and (new.qc_status <> 'pending' or new.qc_note <> '') then raise exception 'QC is administrator only'; end if;
  return new;
end $$;
create trigger av_asset_guard before insert on public.av_assets for each row execute function public.av_guard_asset();
create or replace function public.av_guard_delivery() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status in ('transferring','accepted','live') and not exists(select 1 from public.av_titles t where t.id=new.title_id and t.status='approved') then raise exception 'Title has no active audiovisual approval'; end if;
  return new;
end $$;
create trigger av_delivery_guard before insert or update on public.av_delivery for each row execute function public.av_guard_delivery();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('av-private','av-private',false,2147483648,array['video/mp4','video/quicktime','video/webm','image/jpeg','image/png','image/webp','application/pdf','text/vtt','application/json'])
on conflict (id) do nothing;
create policy av_private_read on storage.objects for select to authenticated using (bucket_id='av-private' and (split_part(name,'/',1)=(select auth.uid())::text or private.is_admin()));
create policy av_private_insert on storage.objects for insert to authenticated with check (bucket_id='av-private' and split_part(name,'/',1)=(select auth.uid())::text and exists(select 1 from public.av_titles t where t.id::text=split_part(name,'/',2) and t.creator_id=(select auth.uid()) and t.status='draft'));
create policy av_private_update on storage.objects for update to authenticated using (bucket_id='av-private' and split_part(name,'/',1)=(select auth.uid())::text and exists(select 1 from public.av_titles t where t.id::text=split_part(name,'/',2) and t.creator_id=(select auth.uid()) and t.status='draft') and not exists(select 1 from public.av_assets a where a.object_path=name)) with check (bucket_id='av-private' and split_part(name,'/',1)=(select auth.uid())::text and exists(select 1 from public.av_titles t where t.id::text=split_part(name,'/',2) and t.creator_id=(select auth.uid()) and t.status='draft') and not exists(select 1 from public.av_assets a where a.object_path=name));
create policy av_private_delete on storage.objects for delete to authenticated using (bucket_id='av-private' and split_part(name,'/',1)=(select auth.uid())::text and exists(select 1 from public.av_titles t where t.id::text=split_part(name,'/',2) and t.creator_id=(select auth.uid()) and t.status='draft') and not exists(select 1 from public.av_assets a where a.object_path=name));
alter table public.av_titles enable row level security;
alter table public.av_assets enable row level security;
alter table public.av_agreements enable row level security;
alter table public.av_delivery enable row level security;
create policy av_titles_read on public.av_titles for select to authenticated using (creator_id=(select auth.uid()) or private.is_admin());
create policy av_titles_create on public.av_titles for insert to authenticated with check (creator_id=(select auth.uid()) and status='draft' and approved_at is null);
create policy av_titles_edit on public.av_titles for update to authenticated using (creator_id=(select auth.uid()) and status='draft' or private.is_admin()) with check (creator_id=(select auth.uid()) or private.is_admin());
create policy av_assets_read on public.av_assets for select to authenticated using (creator_id=(select auth.uid()) or private.is_admin());
create policy av_assets_create on public.av_assets for insert to authenticated with check (creator_id=(select auth.uid()) and qc_status='pending');
create policy av_agreements_read on public.av_agreements for select to authenticated using (creator_id=(select auth.uid()) or private.is_admin());
create policy av_delivery_read on public.av_delivery for select to authenticated using (exists(select 1 from public.av_titles t where t.id=title_id and t.creator_id=(select auth.uid())) or private.is_admin());
grant select,insert,update on public.av_titles to authenticated;
grant select,insert on public.av_assets to authenticated;
grant select on public.av_agreements,public.av_delivery to authenticated;
grant all on public.av_titles,public.av_assets,public.av_agreements,public.av_delivery to service_role;
-- Reconciliation is a read-only, unmapped event view. No payout or fee is posted.
create view public.av_streaming_reconciliation with (security_invoker=true) as
select d.title_id,d.external_id,e.source_ledger_id,e.occurred_at,e.watched_seconds,e.gross_cents,e.creator_cents,e.platform_cents,e.currency
from public.av_delivery d join public.streaming_royalty_events e on e.source_event_id=d.external_id;
revoke all on public.av_streaming_reconciliation from public,anon,authenticated;
grant select on public.av_streaming_reconciliation to service_role;
create or replace function public.av_creator_usage_report()
returns table(title_id uuid, qualified_views bigint, gross_reported_cents bigint, creator_reported_cents bigint)
language sql stable security definer set search_path = '' as $$
  select t.id, count(e.id)::bigint, coalesce(sum(e.gross_cents),0)::bigint, coalesce(sum(e.creator_cents),0)::bigint
  from public.av_titles t
  left join public.av_delivery d on d.title_id=t.id and d.destination='odiin-streaming'
  left join public.streaming_royalty_events e on e.source_event_id=d.external_id and e.entry_type='qualified_view'
  where t.creator_id=(select auth.uid())
  group by t.id
$$;
revoke all on function public.av_creator_usage_report() from public,anon;
grant execute on function public.av_creator_usage_report() to authenticated;
