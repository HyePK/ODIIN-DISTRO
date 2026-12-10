-- Admin-only money summaries for the Mogul review and approval workflow.
create or replace view public.mogul_batch_money_summary
with (security_invoker=true) as
select
  b.id as batch_id,
  b.status,
  b.source_filename,
  b.import_type,
  b.created_at,
  count(r.id)::bigint as money_row_count,
  count(distinct r.artist_id) filter (where r.artist_id is not null)::bigint as owner_count,
  count(distinct coalesce(r.recording_id::text,r.composition_id::text,r.isrc,r.iswc,r.title))::bigint as song_count,
  count(*) filter (where r.match_status='unmatched')::bigint as unmatched_count,
  coalesce(sum(r.reported_amount) filter (where r.reconciliation_status<>'duplicate_labelcaster'),0)::numeric(30,24) as reported_amount,
  coalesce(sum(r.collected_amount) filter (where r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as collected_amount,
  coalesce(sum(r.collected_amount) filter (where not r.admin_approved and r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as pending_approval_amount,
  coalesce(sum(r.collected_amount) filter (where r.admin_approved and r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as approved_amount
from public.mogul_import_batches b
left join public.mogul_royalty_records r on r.batch_id=b.id
group by b.id,b.status,b.source_filename,b.import_type,b.created_at;

create or replace view public.mogul_admin_money_summary
with (security_invoker=true) as
select
  coalesce(sum(r.reported_amount) filter (where r.reconciliation_status<>'duplicate_labelcaster'),0)::numeric(30,24) as reported_amount,
  coalesce(sum(r.collected_amount) filter (where r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as collected_amount,
  coalesce(sum(r.collected_amount) filter (where not r.admin_approved and r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as pending_approval_amount,
  coalesce(sum(r.collected_amount) filter (where r.admin_approved and r.reconciliation_status='confirmed_unique'),0)::numeric(30,24) as approved_record_amount,
  coalesce((select sum(coalesce(l.amount_exact,l.amount_cents::numeric/100))
    from public.ledger_entries l
    where lower(l.source)='mogul' and l.status not in ('rejected','void','reversed')),0)::numeric(30,24) as approved_ledger_amount
from public.mogul_royalty_records r;

revoke all on public.mogul_batch_money_summary,public.mogul_admin_money_summary from public,anon,authenticated;
grant select on public.mogul_batch_money_summary,public.mogul_admin_money_summary to service_role;

create or replace view public.labelcaster_batch_money_summary
with (security_invoker=true) as
select
  b.id as batch_id,
  b.status,
  b.source_filename,
  b.report_period_start,
  b.report_period_end,
  b.created_at,
  count(r.id)::bigint as money_row_count,
  count(distinct r.artist_id) filter (where r.artist_id is not null)::bigint as owner_count,
  count(distinct coalesce(r.recording_id::text,r.isrc,r.track_title))::bigint as song_count,
  count(*) filter (where r.match_status in ('unmatched','suggested_metadata'))::bigint as unmatched_count,
  coalesce(sum(r.posting_amount) filter (where r.review_status='staged' and r.match_status not in ('duplicate','unmatched','suggested_metadata')),0)::numeric(30,24) as pending_approval_amount
from public.royalty_import_batches b
left join public.royalty_import_rows r on r.batch_id=b.id
where b.provider='labelcaster'
group by b.id,b.status,b.source_filename,b.report_period_start,b.report_period_end,b.created_at;

revoke all on public.labelcaster_batch_money_summary from public,anon,authenticated;
grant select on public.labelcaster_batch_money_summary to service_role;
