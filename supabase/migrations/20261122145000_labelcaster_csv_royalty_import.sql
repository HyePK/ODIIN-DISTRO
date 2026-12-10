-- DOCTOR ODIIN: immutable Labelcaster CSV intake, review, reconciliation and approval.
-- Uploaded source rows remain unchanged. Corrections post as separate deltas.

create table if not exists public.royalty_import_batches (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'labelcaster' check (provider in ('labelcaster')),
  ingestion_method text not null default 'manual_csv' check (ingestion_method in ('manual_csv','automated_retrieval')),
  adapter_version text not null default 'labelcaster_csv_v1',
  source_filename text not null,
  source_file_sha256 text not null,
  source_storage_path text not null,
  source_statement_id text,
  correction_of uuid references public.royalty_import_batches(id) on delete restrict,
  status text not null default 'review' check (status in ('review','approved','rejected','failed')),
  report_period_start date,
  report_period_end date,
  row_count integer not null default 0 check (row_count >= 0),
  unique_transaction_count integer not null default 0 check (unique_transaction_count >= 0),
  matched_count integer not null default 0 check (matched_count >= 0),
  suggested_count integer not null default 0 check (suggested_count >= 0),
  unmatched_count integer not null default 0 check (unmatched_count >= 0),
  duplicate_count integer not null default 0 check (duplicate_count >= 0),
  correction_count integer not null default 0 check (correction_count >= 0),
  source_gross_amount numeric(30,24) not null default 0,
  source_commission_amount numeric(30,24) not null default 0,
  source_net_amount numeric(30,24) not null default 0,
  source_artist_split_amount numeric(30,24) not null default 0,
  calculated_net_amount numeric(30,24) not null default 0,
  reconciliation_difference numeric(30,24) not null default 0,
  csv_header jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  created_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider,source_file_sha256)
);

create table if not exists public.royalty_import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.royalty_import_batches(id) on delete restrict,
  row_number integer not null check (row_number > 1),
  source_transaction_id text not null,
  label_name text,
  report_date date,
  sales_start_date date,
  sales_end_date date,
  upc text,
  release_title text,
  release_artist text,
  isrc text,
  track_title text,
  track_artist text,
  dsp text,
  configuration text,
  source_type text,
  country_code text,
  units numeric(30,12) not null default 0,
  source_gross_amount numeric(30,24) not null default 0,
  source_commission_amount numeric(30,24) not null default 0,
  source_net_amount numeric(30,24) not null default 0,
  artist_reported_amount numeric(30,24) not null default 0,
  posting_amount numeric(30,24) not null default 0,
  recording_id uuid references public.recordings(id) on delete set null,
  release_id uuid references public.releases(id) on delete set null,
  artist_id uuid references public.artist_profiles(id) on delete set null,
  candidate_recording_id uuid references public.recordings(id) on delete set null,
  match_status text not null default 'unmatched' check (match_status in ('exact_isrc','verified_alias','suggested_metadata','unmatched','duplicate','correction')),
  match_note text,
  original_row_id uuid references public.royalty_import_rows(id) on delete restrict,
  review_status text not null default 'staged' check (review_status in ('staged','approved','rejected')),
  raw_payload jsonb not null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique(batch_id,row_number)
);

create table if not exists public.royalty_catalog_aliases (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'labelcaster',
  source_isrc text not null,
  recording_id uuid not null references public.recordings(id) on delete restrict,
  release_id uuid references public.releases(id) on delete set null,
  artist_id uuid not null references public.artist_profiles(id) on delete restrict,
  metadata_signature jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  verified_by uuid not null references auth.users(id) on delete restrict,
  verified_at timestamptz not null default now(),
  unique(provider,source_isrc)
);

create table if not exists public.royalty_import_events (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.royalty_import_batches(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists royalty_import_rows_batch_match_idx on public.royalty_import_rows(batch_id,match_status,review_status);
create index if not exists royalty_import_rows_source_transaction_idx on public.royalty_import_rows(source_transaction_id);
create index if not exists royalty_import_rows_artist_idx on public.royalty_import_rows(artist_id) where artist_id is not null;
create index if not exists royalty_import_rows_isrc_idx on public.royalty_import_rows(isrc) where isrc is not null;
create index if not exists royalty_import_events_batch_idx on public.royalty_import_events(batch_id,created_at desc);

alter table public.external_statement_lines
  add column if not exists source_provider text,
  add column if not exists import_batch_id uuid references public.royalty_import_batches(id) on delete restrict,
  add column if not exists import_row_id uuid references public.royalty_import_rows(id) on delete restrict,
  add column if not exists correction_of uuid references public.external_statement_lines(id) on delete restrict,
  add column if not exists exact_units numeric(30,12),
  add column if not exists source_gross_amount numeric(30,24),
  add column if not exists source_commission_amount numeric(30,24),
  add column if not exists source_net_amount numeric(30,24),
  add column if not exists artist_reported_amount numeric(30,24);

create unique index if not exists external_statement_import_row_uidx on public.external_statement_lines(import_row_id) where import_row_id is not null;
create index if not exists external_statement_source_transaction_idx on public.external_statement_lines(source_provider,source_transaction_id);

alter table public.ledger_entries
  add column if not exists source_import_batch_id uuid references public.royalty_import_batches(id) on delete restrict,
  add column if not exists amount_exact numeric(30,24);
create unique index if not exists ledger_import_artist_category_uidx
  on public.ledger_entries(source_import_batch_id,artist_id,category) where source_import_batch_id is not null;

alter table public.royalty_statements
  add column if not exists source_import_batch_id uuid references public.royalty_import_batches(id) on delete restrict;
create unique index if not exists royalty_statement_import_artist_uidx
  on public.royalty_statements(source_import_batch_id,artist_id) where source_import_batch_id is not null;

alter table public.royalty_import_batches enable row level security;
alter table public.royalty_import_rows enable row level security;
alter table public.royalty_catalog_aliases enable row level security;
alter table public.royalty_import_events enable row level security;

drop policy if exists royalty_import_batches_admin_read on public.royalty_import_batches;
create policy royalty_import_batches_admin_read on public.royalty_import_batches for select to authenticated using (private.is_admin());
drop policy if exists royalty_import_rows_owner_or_admin_read on public.royalty_import_rows;
create policy royalty_import_rows_owner_or_admin_read on public.royalty_import_rows for select to authenticated
 using ((artist_id = (select auth.uid())) or private.is_admin());
drop policy if exists royalty_catalog_aliases_admin_read on public.royalty_catalog_aliases;
create policy royalty_catalog_aliases_admin_read on public.royalty_catalog_aliases for select to authenticated using (private.is_admin());
drop policy if exists royalty_import_events_admin_read on public.royalty_import_events;
create policy royalty_import_events_admin_read on public.royalty_import_events for select to authenticated using (private.is_admin());

grant select on public.royalty_import_batches,public.royalty_import_rows,public.royalty_catalog_aliases,public.royalty_import_events to authenticated;

create or replace function public.approve_labelcaster_royalty_import(target_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  actor uuid := auth.uid();
  batch_row public.royalty_import_batches%rowtype;
  artist_group record;
  source_row record;
  statement_uuid uuid;
  correction_line uuid;
  artist_total numeric(30,24);
  approved_rows integer := 0;
  artist_count integer := 0;
begin
  if actor is null or not private.is_admin() then raise exception 'Administrator access required'; end if;
  select * into batch_row from public.royalty_import_batches where id=target_batch for update;
  if batch_row.id is null then raise exception 'Royalty import batch not found'; end if;
  if batch_row.status='approved' then
    return jsonb_build_object('batch_id',batch_row.id,'status','approved','already_approved',true);
  end if;
  if batch_row.status<>'review' then raise exception 'Only a batch in review can be approved'; end if;
  if abs(batch_row.reconciliation_difference) > 0.000000000001 then raise exception 'Statement totals do not reconcile'; end if;
  if exists(select 1 from public.royalty_import_rows r where r.batch_id=target_batch and r.review_status='staged' and r.match_status in ('suggested_metadata','unmatched')) then
    raise exception 'Every unmatched or suggested recording must be verified before approval';
  end if;
  if exists(select 1 from public.royalty_import_rows r where r.batch_id=target_batch and r.review_status='staged' and r.match_status not in ('exact_isrc','verified_alias','duplicate','correction')) then
    raise exception 'The batch contains unresolved royalty rows';
  end if;

  for artist_group in
    select r.artist_id,min(r.sales_start_date) period_start,max(r.sales_end_date) period_end,sum(r.posting_amount) amount
    from public.royalty_import_rows r
    where r.batch_id=target_batch and r.review_status='staged' and r.match_status in ('exact_isrc','verified_alias','correction')
    group by r.artist_id
  loop
    if artist_group.artist_id is null then raise exception 'A royalty row is missing its artist'; end if;
    artist_count := artist_count + 1;
    artist_total := artist_group.amount;
    insert into public.external_statements(
      artist_id,provider,period_start,period_end,currency,status,source_path,source_statement_id,imported_at
    ) values (
      artist_group.artist_id,'Labelcaster',artist_group.period_start,artist_group.period_end,'USD','reconciled',
      batch_row.source_storage_path,batch_row.id::text||':'||artist_group.artist_id::text,now()
    ) returning id into statement_uuid;

    for source_row in
      select * from public.royalty_import_rows r
      where r.batch_id=target_batch and r.artist_id=artist_group.artist_id and r.review_status='staged'
        and r.match_status in ('exact_isrc','verified_alias','correction')
      order by r.row_number
    loop
      correction_line := null;
      if source_row.original_row_id is not null then
        select l.id into correction_line from public.external_statement_lines l where l.import_row_id=source_row.original_row_id limit 1;
      end if;
      insert into public.external_statement_lines(
        statement_id,recording_id,isrc,territory,usage_count,gross_amount_cents,matched,
        source_line_id,source_transaction_id,release_id,artist_id,upc,dsp,right_type,usage_type,
        usage_period_start,usage_period_end,report_period_start,report_period_end,currency,
        fee_amount_cents,net_amount_cents,reconciliation_status,duplicate_of,payable_status,
        admin_approved_by,admin_approved_at,reconciliation_reason,raw_payload,source_provider,
        import_batch_id,import_row_id,correction_of,exact_units,source_gross_amount,
        source_commission_amount,source_net_amount,artist_reported_amount
      ) values (
        statement_uuid,source_row.recording_id,source_row.isrc,source_row.country_code,round(source_row.units)::bigint,
        round(source_row.source_gross_amount*100)::bigint,true,source_row.source_transaction_id,
        source_row.source_transaction_id,source_row.release_id,source_row.artist_id,source_row.upc,
        source_row.dsp,'master',source_row.configuration,source_row.sales_start_date,source_row.sales_end_date,
        source_row.report_date,source_row.report_date,'USD',round(source_row.source_commission_amount*100)::bigint,
        round(source_row.posting_amount*100)::bigint,
        case when source_row.match_status='correction' then 'adjustment' else 'confirmed_unique' end,
        null,'held',actor,now(),
        case when source_row.match_status='correction' then 'Labelcaster correction retained as a separate accounting delta.' else 'Labelcaster source transaction approved after ISRC and catalog verification.' end,
        source_row.raw_payload,'labelcaster',target_batch,source_row.id,correction_line,source_row.units,
        case when source_row.match_status='correction' then null else source_row.source_gross_amount end,
        case when source_row.match_status='correction' then null else source_row.source_commission_amount end,
        case when source_row.match_status='correction' then null else source_row.source_net_amount end,
        source_row.posting_amount
      );
      approved_rows := approved_rows + 1;
    end loop;

    insert into public.ledger_entries(
      artist_id,source,category,entry_type,amount_cents,status,currency,description,
      period_start,period_end,source_import_batch_id,amount_exact
    ) values (
      artist_group.artist_id,'Labelcaster','external_dsp_master',
      case when batch_row.correction_of is null then 'earning' else 'adjustment' end,
      round(artist_total*100)::bigint,'held','USD',
      case when batch_row.correction_of is null then 'Approved Labelcaster royalty statement; payout not issued.' else 'Approved Labelcaster correction; payout not issued.' end,
      artist_group.period_start,artist_group.period_end,target_batch,artist_total
    );

    insert into public.royalty_statements(artist_id,period_start,period_end,total_cents,status,published_at,source_import_batch_id)
    values (artist_group.artist_id,artist_group.period_start,artist_group.period_end,round(artist_total*100)::bigint,'published',now(),target_batch);
  end loop;

  update public.royalty_import_rows set review_status='approved',approved_at=now()
  where batch_id=target_batch and review_status='staged';
  update public.royalty_import_batches set status='approved',approved_by=actor,approved_at=now(),updated_at=now()
  where id=target_batch;
  insert into public.royalty_import_events(batch_id,actor_id,event_type,event_data)
  values(target_batch,actor,'approved',jsonb_build_object('approved_rows',approved_rows,'artist_count',artist_count,'payout_issued',false));
  insert into public.audit_log(actor_id,action,entity_type,entity_id,after_data)
  values(actor,'labelcaster_import_approved','royalty_import_batch',target_batch,jsonb_build_object('rows',approved_rows,'artists',artist_count,'payout_issued',false));
  return jsonb_build_object('batch_id',target_batch,'status','approved','approved_rows',approved_rows,'artist_count',artist_count,'payout_issued',false);
end;
$$;

revoke all on function public.approve_labelcaster_royalty_import(uuid) from public,anon;
grant execute on function public.approve_labelcaster_royalty_import(uuid) to authenticated,service_role;

create or replace view public.artist_royalty_balances with (security_invoker=true) as
with reported as (
  select artist_id,sum(posting_amount) reported_amount,count(*) transaction_count,
    min(sales_start_date) period_start,max(sales_end_date) period_end
  from public.royalty_import_rows
  where review_status='approved' and match_status in ('exact_isrc','verified_alias','correction')
  group by artist_id
), paid as (
  select artist_id,sum(amount_cents)::numeric/100 paid_amount
  from public.payouts where status='paid' group by artist_id
)
select p.id artist_id,p.artist_name,
  coalesce(r.reported_amount,0)::numeric(30,24) reported_amount,
  coalesce(d.paid_amount,0)::numeric(30,24) paid_amount,
  greatest(coalesce(r.reported_amount,0)-coalesce(d.paid_amount,0),0)::numeric(30,24) outstanding_amount,
  coalesce(r.transaction_count,0)::bigint transaction_count,r.period_start,r.period_end
from public.artist_profiles p
left join reported r on r.artist_id=p.id
left join paid d on d.artist_id=p.id;

revoke all on public.artist_royalty_balances from anon;
grant select on public.artist_royalty_balances to authenticated;

