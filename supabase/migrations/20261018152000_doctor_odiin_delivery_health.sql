-- DOCTOR ODIIN: deterministic release-health monitoring, artist guidance,
-- administrator alerts, supervised worker requests, and report snapshots.

create table if not exists public.doctor_odiin_health_checks (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.releases(id) on delete cascade,
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  check_code text not null,
  stage text not null,
  status text not null check (status in ('verified','waiting','warning','blocked','not_applicable')),
  title text not null,
  details text not null,
  corrective_action text,
  responsible_party text not null default 'artist',
  evidence jsonb not null default '{}'::jsonb,
  verified_external boolean not null default false,
  checked_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (release_id, check_code)
);

create table if not exists public.doctor_odiin_messages (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  release_id uuid references public.releases(id) on delete cascade,
  health_check_id uuid references public.doctor_odiin_health_checks(id) on delete set null,
  sender_kind text not null check (sender_kind in ('doctor','artist','admin')),
  sender_id uuid,
  severity text not null default 'info' check (severity in ('info','warning','blocked','resolved')),
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_by_artist_at timestamptz,
  read_by_admin_at timestamptz
);

create table if not exists public.doctor_odiin_admin_alerts (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.doctor_odiin_messages(id) on delete cascade,
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  release_id uuid references public.releases(id) on delete cascade,
  severity text not null,
  status text not null default 'new' check (status in ('new','acknowledged','closed')),
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid
);

create table if not exists public.doctor_odiin_worker_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by text not null default 'doctor_odiin',
  purpose text not null,
  scope jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','denied','active','completed','failed')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  decision_notes text
);

create table if not exists public.doctor_odiin_reports (
  id uuid primary key default gen_random_uuid(),
  report_type text not null check (report_type in ('master','artist')),
  artist_id uuid references public.artist_profiles(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  status text not null default 'generated' check (status in ('generated','delivered','failed')),
  payload jsonb not null default '{}'::jsonb,
  generated_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (report_type, artist_id, period_start, period_end)
);

create index if not exists doctor_health_artist_idx on public.doctor_odiin_health_checks(artist_id, checked_at desc);
create index if not exists doctor_health_status_idx on public.doctor_odiin_health_checks(status, stage);
create index if not exists doctor_messages_artist_idx on public.doctor_odiin_messages(artist_id, created_at desc);
create index if not exists doctor_alerts_status_idx on public.doctor_odiin_admin_alerts(status, created_at desc);
create index if not exists doctor_reports_artist_idx on public.doctor_odiin_reports(artist_id, period_end desc);

alter table public.doctor_odiin_health_checks enable row level security;
alter table public.doctor_odiin_messages enable row level security;
alter table public.doctor_odiin_admin_alerts enable row level security;
alter table public.doctor_odiin_worker_requests enable row level security;
alter table public.doctor_odiin_reports enable row level security;

drop policy if exists doctor_health_read on public.doctor_odiin_health_checks;
create policy doctor_health_read on public.doctor_odiin_health_checks for select to authenticated
using (artist_id = (select auth.uid()) or private.is_admin());

drop policy if exists doctor_messages_read on public.doctor_odiin_messages;
create policy doctor_messages_read on public.doctor_odiin_messages for select to authenticated
using (artist_id = (select auth.uid()) or private.is_admin());

drop policy if exists doctor_messages_artist_insert on public.doctor_odiin_messages;
create policy doctor_messages_artist_insert on public.doctor_odiin_messages for insert to authenticated
with check (
  artist_id = (select auth.uid()) and sender_kind = 'artist' and sender_id = (select auth.uid())
  and (release_id is null or exists (
    select 1 from public.releases r where r.id = release_id and r.artist_id = (select auth.uid())
  ))
);

drop policy if exists doctor_messages_artist_update on public.doctor_odiin_messages;
create policy doctor_messages_artist_update on public.doctor_odiin_messages for update to authenticated
using (artist_id = (select auth.uid()))
with check (artist_id = (select auth.uid()));

drop policy if exists doctor_alerts_admin on public.doctor_odiin_admin_alerts;
create policy doctor_alerts_admin on public.doctor_odiin_admin_alerts for all to authenticated
using (private.is_admin()) with check (private.is_admin());

drop policy if exists doctor_workers_admin on public.doctor_odiin_worker_requests;
create policy doctor_workers_admin on public.doctor_odiin_worker_requests for all to authenticated
using (private.is_admin()) with check (private.is_admin());

drop policy if exists doctor_reports_read on public.doctor_odiin_reports;
create policy doctor_reports_read on public.doctor_odiin_reports for select to authenticated
using (artist_id = (select auth.uid()) or private.is_admin());

revoke all on public.doctor_odiin_health_checks, public.doctor_odiin_messages,
  public.doctor_odiin_admin_alerts, public.doctor_odiin_worker_requests,
  public.doctor_odiin_reports from anon;
grant select on public.doctor_odiin_health_checks, public.doctor_odiin_messages,
  public.doctor_odiin_reports to authenticated;
grant insert, update on public.doctor_odiin_messages to authenticated;
grant all on public.doctor_odiin_health_checks, public.doctor_odiin_messages,
  public.doctor_odiin_admin_alerts, public.doctor_odiin_worker_requests,
  public.doctor_odiin_reports to service_role;
grant all on public.doctor_odiin_admin_alerts, public.doctor_odiin_worker_requests to authenticated;

create or replace function private.doctor_odiin_alert_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.doctor_odiin_admin_alerts(message_id, artist_id, release_id, severity)
  values (new.id, new.artist_id, new.release_id, new.severity)
  on conflict (message_id) do nothing;
  return new;
end;
$$;

drop trigger if exists doctor_odiin_message_alert on public.doctor_odiin_messages;
create trigger doctor_odiin_message_alert
after insert on public.doctor_odiin_messages
for each row execute function private.doctor_odiin_alert_message();

create or replace function private.doctor_odiin_notify_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('warning','blocked')
     and (tg_op = 'INSERT' or old.status is distinct from new.status or old.details is distinct from new.details) then
    insert into public.doctor_odiin_messages(
      artist_id, release_id, health_check_id, sender_kind, severity, subject, body
    ) values (
      new.artist_id, new.release_id, new.id, 'doctor', new.status,
      'Release health: ' || new.title,
      new.details || case when new.corrective_action is not null then E'\n\nWhat to do: ' || new.corrective_action else '' end
    );
  elsif new.status = 'verified' and tg_op = 'UPDATE' and old.status in ('warning','blocked') then
    insert into public.doctor_odiin_messages(
      artist_id, release_id, health_check_id, sender_kind, severity, subject, body
    ) values (
      new.artist_id, new.release_id, new.id, 'doctor', 'resolved',
      'Resolved: ' || new.title,
      new.details
    );
  end if;
  return new;
end;
$$;

drop trigger if exists doctor_odiin_check_message on public.doctor_odiin_health_checks;
create trigger doctor_odiin_check_message
after insert or update on public.doctor_odiin_health_checks
for each row execute function private.doctor_odiin_notify_check();

create or replace function private.doctor_odiin_upsert_check(
  p_release uuid,
  p_artist uuid,
  p_code text,
  p_stage text,
  p_status text,
  p_title text,
  p_details text,
  p_action text,
  p_responsible text,
  p_evidence jsonb default '{}'::jsonb,
  p_external boolean default false
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.doctor_odiin_health_checks(
    release_id,artist_id,check_code,stage,status,title,details,corrective_action,
    responsible_party,evidence,verified_external,checked_at,resolved_at
  ) values (
    p_release,p_artist,p_code,p_stage,p_status,p_title,p_details,p_action,
    p_responsible,coalesce(p_evidence,'{}'::jsonb),p_external,now(),
    case when p_status='verified' then now() else null end
  )
  on conflict (release_id,check_code) do update set
    stage=excluded.stage,status=excluded.status,title=excluded.title,details=excluded.details,
    corrective_action=excluded.corrective_action,responsible_party=excluded.responsible_party,
    evidence=excluded.evidence,verified_external=excluded.verified_external,
    checked_at=excluded.checked_at,
    resolved_at=case when excluded.status='verified' then coalesce(public.doctor_odiin_health_checks.resolved_at,now()) else null end;
$$;

create or replace function private.doctor_odiin_scan_release_internal(target_release uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.releases%rowtype;
  p public.artist_profiles%rowtype;
  rec public.recordings%rowtype;
  agreement_count integer := 0;
  writer_total integer := 0;
  publisher_total integer := 0;
  master_count integer := 0;
  artwork_count integer := 0;
  label_job public.distribution_jobs%rowtype;
  mogul_job public.distribution_jobs%rowtype;
  pro_case public.registration_cases%rowtype;
  mlc_case public.registration_cases%rowtype;
  sx_case public.registration_cases%rowtype;
begin
  select * into r from public.releases where id=target_release;
  if not found then return; end if;
  select * into p from public.artist_profiles where id=r.artist_id;
  select rr.* into rec
  from public.release_tracks rt join public.recordings rr on rr.id=rt.recording_id
  where rt.release_id=r.id order by rt.track_number nulls last limit 1;

  select count(*) into master_count from public.assets where release_id=r.id and asset_type in ('master','audio_master');
  if rec.master_path is not null then master_count := greatest(master_count,1); end if;
  select count(*) into artwork_count from public.assets where release_id=r.id and asset_type in ('artwork','cover_art');
  select count(*) into agreement_count from public.agreements where release_id=r.id and status='accepted';
  if rec.musical_work_id is not null then
    select coalesce(sum(share_basis_points),0) into writer_total from public.rights_splits where musical_work_id=rec.musical_work_id and right_type='writer';
    select coalesce(sum(share_basis_points),0) into publisher_total from public.rights_splits where musical_work_id=rec.musical_work_id and right_type='publisher';
  end if;

  select * into label_job from public.distribution_jobs where release_id=r.id and lower(destination) like '%labelcaster%' order by updated_at desc limit 1;
  select * into mogul_job from public.distribution_jobs where release_id=r.id and lower(destination) like '%mogul%' order by updated_at desc limit 1;
  select * into pro_case from public.registration_cases where artist_id=r.artist_id and upper(agency)=upper(coalesce(r.affiliate,p.pro_name,'')) order by created_at desc limit 1;
  select * into mlc_case from public.registration_cases where artist_id=r.artist_id and upper(agency) like '%MLC%' order by created_at desc limit 1;
  select * into sx_case from public.registration_cases where artist_id=r.artist_id and upper(agency) like '%SOUNDEXCHANGE%' order by created_at desc limit 1;

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'release_metadata','intake',
    case when r.title is not null and r.primary_artist is not null and r.release_type is not null and r.release_date is not null then 'verified' else 'blocked' end,
    'Release metadata',
    case when r.title is not null and r.primary_artist is not null and r.release_type is not null and r.release_date is not null then 'Core release fields are complete.' else 'The title, recording artist, release type, or release date is missing.' end,
    'Open the release review and complete every missing core field.','artist',jsonb_build_object('title',r.title,'artist',r.primary_artist,'release_date',r.release_date),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'artist_rights_identity','rights',
    case when coalesce(r.artist_ipi,p.ipi_cae) is not null and coalesce(r.affiliate,p.pro_name) is not null then 'verified' else 'blocked' end,
    'Artist IPI and affiliate',
    case when coalesce(r.artist_ipi,p.ipi_cae) is not null and coalesce(r.affiliate,p.pro_name) is not null then 'The artist IPI and performing-rights affiliate are recorded.' else 'The artist IPI or BMI/ASCAP/SESAC affiliation is missing.' end,
    'Add the correct IPI/CAE number and BMI, ASCAP, or SESAC affiliation to the artist profile and release.','artist',jsonb_build_object('ipi',coalesce(r.artist_ipi,p.ipi_cae),'affiliate',coalesce(r.affiliate,p.pro_name)),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'master_file','files',case when master_count>0 then 'verified' else 'blocked' end,
    'Audio master',case when master_count>0 then 'A master-file record is attached.' else 'No audio master is attached to this release.' end,
    'Upload the final mastered WAV or approved delivery master.','artist',jsonb_build_object('master_path',rec.master_path),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'cover_art','files',case when artwork_count>0 then 'verified' else 'blocked' end,
    'Cover artwork',case when artwork_count>0 then 'Cover artwork is attached.' else 'No cover-art record is attached to this release.' end,
    'Upload final square cover artwork and confirm that ODIIN may deliver it.','artist','{}'::jsonb,false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'agreement','authority',case when agreement_count>0 then 'verified' else 'blocked' end,
    'Signed ODIIN agreement',case when agreement_count>0 then 'An accepted release agreement is stored.' else 'No accepted distribution and publishing-administration agreement is stored.' end,
    'Complete and sign the agreement stage for this release.','artist',jsonb_build_object('accepted_agreements',agreement_count),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'splits','rights',case when writer_total=10000 and publisher_total=10000 then 'verified' else 'blocked' end,
    'Writer and publisher splits',case when writer_total=10000 and publisher_total=10000 then 'Writer and publishing splits each total 100%.' else format('Writer splits total %s%% and publishing splits total %s%%.',writer_total/100.0,publisher_total/100.0) end,
    'Correct the split sheet so writer shares total 100% and publishing shares total 100%.','artist',jsonb_build_object('writer_basis_points',writer_total,'publisher_basis_points',publisher_total),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'isrc','identifiers',case when rec.isrc is not null then 'verified' else 'blocked' end,
    'ISRC',case when rec.isrc is not null then 'A unique ISRC is assigned: '||rec.isrc else 'No ISRC is assigned to the recording.' end,
    'Complete the release submission so ODIIN can assign or preserve the valid ISRC.','system',jsonb_build_object('isrc',rec.isrc),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'admin_approval','approval',case when r.status in ('approved','delivered','live') then 'verified' when r.status='review' then 'waiting' else 'blocked' end,
    'ODIIN admin approval',case when r.status in ('approved','delivered','live') then 'ODIIN approval is recorded.' when r.status='review' then 'The release is waiting for ODIIN administrator review.' else 'The release is not in an approvable state.' end,
    'Wait for admin review, or correct the blocking items listed by DOCTOR ODIIN.','admin',jsonb_build_object('release_status',r.status),false);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'labelcaster_delivery','delivery',
    case when label_job.provider_reference is not null and label_job.status in ('accepted','delivered','complete','live') then 'verified' when r.is_sandbox then 'not_applicable' when label_job.status in ('queued','processing','submitted') then 'waiting' else 'blocked' end,
    'Labelcaster delivery',
    case when label_job.provider_reference is not null and label_job.status in ('accepted','delivered','complete','live') then 'Labelcaster acknowledgement '||label_job.provider_reference||' is recorded.' when r.is_sandbox then 'Sandbox releases are never delivered externally.' when label_job.status in ('queued','processing','submitted') then 'The Labelcaster job is waiting for a provider acknowledgement.' else coalesce(label_job.error_message,'Labelcaster production delivery is not configured.') end,
    'ODIIN administration must connect authorized production credentials, validate the outbound mapping, submit the release, and store the returned acknowledgement.','admin',jsonb_build_object('status',label_job.status,'provider_reference',label_job.provider_reference),label_job.provider_reference is not null);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'mogul_registration','registration',
    case when mogul_job.provider_reference is not null and mogul_job.status in ('accepted','registered','complete') then 'verified' when r.is_sandbox then 'not_applicable' when mogul_job.status in ('queued','processing','submitted') then 'waiting' else 'blocked' end,
    'Mogul registration and administration',
    case when mogul_job.provider_reference is not null and mogul_job.status in ('accepted','registered','complete') then 'Mogul reference '||mogul_job.provider_reference||' is recorded.' when r.is_sandbox then 'Sandbox releases are never registered externally.' when mogul_job.status in ('queued','processing','submitted') then 'The Mogul job is waiting for a provider acknowledgement.' else coalesce(mogul_job.error_message,'Authorized Mogul registration is not configured.') end,
    'ODIIN administration must obtain delegated authority and production access, submit the rights data, and store the returned registration reference.','admin',jsonb_build_object('status',mogul_job.status,'provider_reference',mogul_job.provider_reference),mogul_job.provider_reference is not null);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'pro_administration','administration',
    case when pro_case.external_reference is not null and pro_case.status in ('accepted','registered','complete') then 'verified' when pro_case.status in ('queued','ready','submitted','processing') then 'waiting' else 'blocked' end,
    coalesce(r.affiliate,p.pro_name,'PRO')||' administration',
    case when pro_case.external_reference is not null then 'External PRO reference '||pro_case.external_reference||' is recorded.' when pro_case.status in ('queued','ready','submitted','processing') then 'PRO administration is pending.' else 'No verified PRO registration response is recorded.' end,
    'Confirm the correct PRO, authority, work registration, and external acknowledgement.','admin',jsonb_build_object('agency',pro_case.agency,'status',pro_case.status,'external_reference',pro_case.external_reference),pro_case.external_reference is not null);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'mlc_administration','administration',
    case when mlc_case.external_reference is not null and mlc_case.status in ('accepted','registered','complete') then 'verified' when mlc_case.status in ('queued','ready','submitted','processing') then 'waiting' else 'blocked' end,
    'The MLC mechanical administration',case when mlc_case.external_reference is not null then 'The MLC reference '||mlc_case.external_reference||' is recorded.' else 'No verified MLC registration response is recorded.' end,
    'Complete delegated access and store The MLC work-registration acknowledgement.','admin',jsonb_build_object('status',mlc_case.status,'external_reference',mlc_case.external_reference),mlc_case.external_reference is not null);

  perform private.doctor_odiin_upsert_check(r.id,r.artist_id,'soundexchange_administration','administration',
    case when sx_case.external_reference is not null and sx_case.status in ('accepted','registered','complete') then 'verified' when sx_case.status in ('queued','ready','submitted','processing') then 'waiting' else 'blocked' end,
    'SoundExchange sound-recording administration',case when sx_case.external_reference is not null then 'SoundExchange reference '||sx_case.external_reference||' is recorded.' else 'No verified SoundExchange registration response is recorded.' end,
    'Complete rights-owner and featured-artist authority and store the SoundExchange acknowledgement.','admin',jsonb_build_object('status',sx_case.status,'external_reference',sx_case.external_reference),sx_case.external_reference is not null);
end;
$$;

create or replace function public.doctor_odiin_scan_release(target_release uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare release_artist uuid;
begin
  select artist_id into release_artist from public.releases where id=target_release;
  if release_artist is null then raise exception 'Release not found'; end if;
  if coalesce(auth.jwt()->>'role','') <> 'service_role'
     and release_artist <> auth.uid()
     and not private.is_admin() then
    raise exception 'Not authorized';
  end if;
  perform private.doctor_odiin_scan_release_internal(target_release);
end;
$$;
revoke all on function public.doctor_odiin_scan_release(uuid) from public, anon;
grant execute on function public.doctor_odiin_scan_release(uuid) to authenticated, service_role;

create or replace function private.doctor_odiin_scan_all()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare item record;
declare blocked_count integer;
begin
  for item in select id from public.releases where is_sandbox=false loop
    perform private.doctor_odiin_scan_release_internal(item.id);
  end loop;
  select count(distinct release_id) into blocked_count from public.doctor_odiin_health_checks where status='blocked';
  if blocked_count >= 5 and not exists(select 1 from public.doctor_odiin_worker_requests where status in ('pending','approved','active')) then
    insert into public.doctor_odiin_worker_requests(purpose,scope)
    values ('Parallel release-health triage',jsonb_build_object('blocked_releases',blocked_count,'reason','Backlog threshold reached'));
  end if;
end;
$$;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('doctor-odiin-hourly-health','17 * * * *','select private.doctor_odiin_scan_all();');

select private.doctor_odiin_scan_all();
