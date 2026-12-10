-- Artist-scoped royalty reporting and correction of the original empty-identifier match.

update public.mogul_registration_records
set artist_id=null,recording_id=null,composition_id=null,match_status='unmatched',updated_at=now()
where batch_id='887dc3c5-ffbd-4069-a1c1-4feb3f3b0f8b'::uuid
  and recording_id='3133108d-b699-4e59-8b63-b02509adf189'::uuid;

update public.mogul_import_batches b
set matched_count=(select count(*) from public.mogul_registration_records r where r.batch_id=b.id and r.artist_id is not null),
    unmatched_count=(select count(*) from public.mogul_registration_records r where r.batch_id=b.id and r.artist_id is null),
    warnings=jsonb_build_array('Registration rows need a verified ISRC, ISWC, or rightsholder IPI before artist delivery.'),
    updated_at=now()
where b.id='887dc3c5-ffbd-4069-a1c1-4feb3f3b0f8b'::uuid;

create or replace view public.royalty_reporting_rollup with (security_invoker=true) as
select 'Labelcaster'::text source,coalesce(nullif(r.dsp,''),'Unspecified DSP')::text platform,
  r.artist_id,r.recording_id,coalesce(nullif(r.track_title,''),nullif(r.release_title,''),'Untitled recording')::text title,
  coalesce(nullif(r.track_artist,''),nullif(r.release_artist,''),'Unknown artist')::text source_artist,r.isrc,
  min(r.sales_start_date) period_start,max(r.sales_end_date) period_end,count(*)::bigint transaction_count,
  sum(r.units)::numeric(30,12) play_count,sum(r.source_gross_amount)::numeric(30,24) gross_amount,
  sum(r.artist_reported_amount)::numeric(30,24) reported_amount,
  sum(case when r.review_status='approved' then r.posting_amount else 0 end)::numeric(30,24) collected_amount,
  sum(case when r.review_status='staged' then r.posting_amount else 0 end)::numeric(30,24) pending_amount,
  r.review_status::text status,r.match_status::text match_status,r.batch_id
from public.royalty_import_rows r
where r.review_status<>'rejected' and (private.is_admin() or r.artist_id=(select auth.uid()))
group by r.batch_id,r.dsp,r.artist_id,r.recording_id,r.track_title,r.release_title,r.track_artist,r.release_artist,r.isrc,r.review_status,r.match_status
union all
select 'Mogul'::text source,coalesce(nullif(m.source_name,''),'Mogul')::text platform,m.artist_id,m.recording_id,m.title,
  coalesce(p.artist_name,'Unknown artist')::text source_artist,m.isrc,min(m.report_period_start),max(m.report_period_end),count(*)::bigint,
  0::numeric(30,12),sum(m.reported_amount)::numeric(30,24),sum(m.reported_amount)::numeric(30,24),
  sum(case when m.admin_approved and m.reconciliation_status='confirmed_unique' then m.collected_amount else 0 end)::numeric(30,24),
  sum(case when not m.admin_approved and m.reconciliation_status<>'duplicate_labelcaster' then m.collected_amount else 0 end)::numeric(30,24),
  case when m.admin_approved then 'approved' else 'staged' end::text,m.match_status::text,m.batch_id
from public.mogul_royalty_records m left join public.artist_profiles p on p.id=m.artist_id
where m.reconciliation_status<>'rejected' and (private.is_admin() or m.artist_id=(select auth.uid()))
group by m.batch_id,m.source_name,m.artist_id,m.recording_id,m.title,p.artist_name,m.isrc,m.admin_approved,m.match_status;

revoke all on public.royalty_reporting_rollup from public,anon;
grant select on public.royalty_reporting_rollup to authenticated;
