-- DOCTOR ODIIN: Mogul rights monitoring, royalty recovery and synchronized finance views.
create table if not exists public.rights_compositions (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references public.artist_profiles(id) on delete restrict,
  title text not null,
  iswc text,
  mogul_composition_id bigint,
  ownership_verified boolean not null default false,
  raw_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(mogul_composition_id),
  unique(artist_id,iswc)
);

create table if not exists public.mogul_import_batches (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  account_name text not null,
  import_type text not null check (import_type in ('registration','royalty','audit')),
  ingestion_method text not null default 'manual_csv' check (ingestion_method in ('manual_csv','authorized_connector','scheduled_transfer')),
  source_filename text,
  source_file_sha256 text,
  source_storage_path text,
  status text not null default 'review' check (status in ('review','approved','rejected')),
  row_count integer not null default 0,
  matched_count integer not null default 0,
  unmatched_count integer not null default 0,
  duplicate_count integer not null default 0,
  overlap_count integer not null default 0,
  warnings jsonb not null default '[]'::jsonb,
  created_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,source_file_sha256)
);

create table if not exists public.mogul_audit_snapshots (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid references public.mogul_import_batches(id) on delete restrict,
  account_id text not null,
  overall_score numeric(8,2),
  rating text,
  open_issue_count integer not null default 0,
  estimated_revenue_at_risk numeric(30,24) not null default 0,
  last_audited_at timestamptz,
  next_scheduled_at timestamptz,
  approved boolean not null default false,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.mogul_registration_records (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid references public.mogul_import_batches(id) on delete restrict,
  account_id text not null,
  source_issue_id text,
  source_track_id bigint,
  source_composition_id bigint,
  artist_id uuid references public.artist_profiles(id) on delete restrict,
  recording_id uuid references public.recordings(id) on delete restrict,
  composition_id uuid references public.rights_compositions(id) on delete restrict,
  title text not null,
  isrc text,
  iswc text,
  issue_type text,
  rights_types text[] not null default '{}',
  registration_status text not null default 'pending',
  estimated_revenue_at_risk numeric(30,24) not null default 0,
  match_status text not null default 'unmatched' check (match_status in ('exact_isrc','exact_iswc','verified_ownership','unmatched')),
  requires_artist_action boolean not null default false,
  admin_approved boolean not null default false,
  raw_payload jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,source_issue_id)
);

create table if not exists public.mogul_royalty_records (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.mogul_import_batches(id) on delete restrict,
  account_id text not null,
  source_transaction_id text not null,
  artist_id uuid references public.artist_profiles(id) on delete restrict,
  recording_id uuid references public.recordings(id) on delete restrict,
  composition_id uuid references public.rights_compositions(id) on delete restrict,
  title text not null,
  isrc text,
  iswc text,
  right_type text not null default 'unknown',
  source_name text,
  report_period_start date,
  report_period_end date,
  reported_amount numeric(30,24) not null default 0,
  collected_amount numeric(30,24) not null default 0,
  currency char(3) not null default 'USD',
  match_status text not null default 'unmatched' check (match_status in ('exact_isrc','exact_iswc','verified_ownership','unmatched')),
  reconciliation_status text not null default 'review_required' check (reconciliation_status in ('review_required','confirmed_unique','duplicate_labelcaster','duplicate_mogul','rejected')),
  overlap_external_line_id uuid references public.external_statement_lines(id) on delete restrict,
  admin_approved boolean not null default false,
  raw_payload jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  unique(account_id,source_transaction_id)
);

create index if not exists mogul_registration_artist_idx on public.mogul_registration_records(artist_id,registration_status);
create index if not exists mogul_registration_isrc_idx on public.mogul_registration_records(isrc);
create index if not exists mogul_registration_iswc_idx on public.mogul_registration_records(iswc);
create index if not exists mogul_royalty_artist_idx on public.mogul_royalty_records(artist_id,report_period_end);
create index if not exists mogul_royalty_isrc_idx on public.mogul_royalty_records(isrc);
create index if not exists mogul_royalty_batch_idx on public.mogul_royalty_records(batch_id);

alter table public.rights_compositions enable row level security;
alter table public.mogul_import_batches enable row level security;
alter table public.mogul_audit_snapshots enable row level security;
alter table public.mogul_registration_records enable row level security;
alter table public.mogul_royalty_records enable row level security;

create policy rights_compositions_read on public.rights_compositions for select to authenticated
  using (artist_id=(select auth.uid()) or private.is_admin());
create policy rights_compositions_admin_write on public.rights_compositions for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy mogul_batches_admin on public.mogul_import_batches for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy mogul_audits_admin on public.mogul_audit_snapshots for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy mogul_registrations_read on public.mogul_registration_records for select to authenticated
  using (private.is_admin() or (artist_id=(select auth.uid()) and admin_approved));
create policy mogul_registrations_admin_write on public.mogul_registration_records for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy mogul_royalties_read on public.mogul_royalty_records for select to authenticated
  using (private.is_admin() or (artist_id=(select auth.uid()) and admin_approved));
create policy mogul_royalties_admin_write on public.mogul_royalty_records for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

grant select on public.rights_compositions,public.mogul_registration_records,public.mogul_royalty_records to authenticated;
grant select,insert,update,delete on public.mogul_import_batches,public.mogul_audit_snapshots,public.mogul_registration_records,public.mogul_royalty_records,public.rights_compositions to service_role;
grant select,insert,update on public.mogul_import_batches,public.mogul_audit_snapshots,public.mogul_registration_records,public.mogul_royalty_records,public.rights_compositions to authenticated;

create or replace view public.financial_account_summary with (security_invoker=true) as
with reported as (
  select artist_id,
    sum(coalesce(amount_exact,amount_cents::numeric/100)) filter (where status not in ('rejected','void','reversed')) reported_amount,
    count(*) filter (where status not in ('rejected','void','reversed')) transaction_count
  from public.ledger_entries group by artist_id
), paid as (
  select artist_id,sum(amount_cents)::numeric/100 paid_amount
  from public.payouts where status='paid' group by artist_id
), risk as (
  select artist_id,sum(estimated_revenue_at_risk) estimated_missing_amount,
    count(*) filter (where registration_status not in ('registered','complete','verified_in_mogul_catalog')) open_registration_count
  from public.mogul_registration_records where admin_approved group by artist_id
), pending as (
  select artist_id,sum(posting_amount) pending_review_amount
  from public.royalty_import_rows where review_status='staged' and artist_id is not null group by artist_id
)
select p.id artist_id,p.artist_name,
  coalesce(r.reported_amount,0)::numeric(30,24) reported_amount,
  coalesce(d.paid_amount,0)::numeric(30,24) paid_amount,
  greatest(coalesce(r.reported_amount,0)-coalesce(d.paid_amount,0),0)::numeric(30,24) outstanding_amount,
  coalesce(k.estimated_missing_amount,0)::numeric(30,24) estimated_missing_amount,
  coalesce(n.pending_review_amount,0)::numeric(30,24) pending_review_amount,
  coalesce(r.transaction_count,0)::bigint transaction_count,
  coalesce(k.open_registration_count,0)::bigint open_registration_count
from public.artist_profiles p
left join reported r on r.artist_id=p.id
left join paid d on d.artist_id=p.id
left join risk k on k.artist_id=p.id
left join pending n on n.artist_id=p.id;

drop view if exists public.artist_royalty_balances;
create view public.artist_royalty_balances with (security_invoker=true) as
select * from public.financial_account_summary;
revoke all on public.financial_account_summary,public.artist_royalty_balances from anon;
grant select on public.financial_account_summary,public.artist_royalty_balances to authenticated;

create or replace function public.approve_mogul_import(target_batch uuid)
returns jsonb language plpgsql security definer set search_path=public,private,pg_temp as $$
declare actor uuid:=auth.uid(); b public.mogul_import_batches%rowtype; posted integer:=0; rec record;
begin
  if actor is null or not private.is_admin() then raise exception 'Administrator access required'; end if;
  select * into b from public.mogul_import_batches where id=target_batch for update;
  if not found then raise exception 'Mogul import not found'; end if;
  if b.status<>'review' then raise exception 'Only review imports may be approved'; end if;
  if exists(select 1 from public.mogul_royalty_records where batch_id=target_batch and match_status='unmatched') then raise exception 'Unmatched royalty rows must be resolved'; end if;
  update public.mogul_registration_records set admin_approved=true,updated_at=now() where batch_id=target_batch;
  update public.mogul_royalty_records set admin_approved=true where batch_id=target_batch;
  update public.mogul_audit_snapshots set approved=true where batch_id=target_batch;
  for rec in select artist_id,min(report_period_start) period_start,max(report_period_end) period_end,sum(collected_amount) amount
    from public.mogul_royalty_records where batch_id=target_batch and reconciliation_status='confirmed_unique' and collected_amount<>0 group by artist_id
  loop
    insert into public.ledger_entries(artist_id,source,category,entry_type,amount_cents,status,currency,description,period_start,period_end,amount_exact)
    values(rec.artist_id,'Mogul','rights_recovery','earning',round(rec.amount*100)::bigint,'held','USD','Approved Mogul collected royalty; payout not issued.',rec.period_start,rec.period_end,rec.amount);
    insert into public.royalty_statements(artist_id,period_start,period_end,total_cents,status,published_at)
    values(rec.artist_id,rec.period_start,rec.period_end,round(rec.amount*100)::bigint,'published',now());
    posted:=posted+1;
  end loop;
  insert into public.doctor_odiin_messages(artist_id,sender_kind,sender_id,severity,subject,body)
    select distinct artist_id,'doctor',actor,case when requires_artist_action then 'warning' else 'info' end,
      'Mogul registration status updated',
      title||': '||replace(registration_status,'_',' ')||case when requires_artist_action then '. Artist action is required.' else '.' end
    from public.mogul_registration_records where batch_id=target_batch and artist_id is not null;
  update public.mogul_import_batches set status='approved',approved_by=actor,approved_at=now(),updated_at=now() where id=target_batch;
  insert into public.audit_log(actor_id,action,entity_type,entity_id,after_data)
  values(actor,'mogul_import_approved','mogul_import_batch',target_batch,jsonb_build_object('ledger_groups',posted,'payout_issued',false,'registrations_submitted',false));
  return jsonb_build_object('batch_id',target_batch,'status','approved','ledger_groups',posted,'payout_issued',false,'registrations_submitted',false);
end; $$;
revoke all on function public.approve_mogul_import(uuid) from public,anon;
grant execute on function public.approve_mogul_import(uuid) to authenticated,service_role;

do $$ declare t text; begin
  foreach t in array array['ledger_entries','payouts','royalty_statements','external_statement_lines','royalty_import_rows','royalty_import_batches','recovery_cases','royalty_searches','mogul_import_batches','mogul_registration_records','mogul_royalty_records'] loop
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I',t);
    end if;
  end loop;
end $$;
