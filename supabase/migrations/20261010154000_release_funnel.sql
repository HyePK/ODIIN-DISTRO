-- ODIIN DISTRO release funnel, signed agreements, split sheets and protected ISRC allocation.

create sequence if not exists public.odiin_isrc_designation_seq
  as integer minvalue 400 maxvalue 99999 start with 400 no cycle;
revoke all on sequence public.odiin_isrc_designation_seq from public, anon, authenticated;

create unique index if not exists recordings_isrc_global_unique_idx
  on public.recordings (upper(isrc)) where isrc is not null;

alter table public.releases
  add column if not exists artist_ipi text,
  add column if not exists affiliate text,
  add column if not exists submission_origin text not null default 'ORIGINAL',
  add column if not exists master_rights_owner text;

alter table public.releases drop constraint if exists releases_affiliate_check;
alter table public.releases add constraint releases_affiliate_check
  check (affiliate is null or affiliate in ('BMI','ASCAP','SESAC'));
alter table public.releases drop constraint if exists releases_submission_origin_check;
alter table public.releases add constraint releases_submission_origin_check
  check (submission_origin in ('ORIGINAL','MIGRATION'));

create table if not exists public.artist_contract_overrides (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  status text not null default 'active' check (status in ('active','superseded','withdrawn')),
  object_path text not null,
  original_name text not null,
  distribution_fee_percent numeric(5,2) not null default 10 check (distribution_fee_percent between 0 and 100),
  publishing_admin_fee_percent numeric(5,2) not null default 10 check (publishing_admin_fee_percent between 0 and 100),
  terms_notes text,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists artist_contract_overrides_active_idx
  on public.artist_contract_overrides(artist_id) where status='active';
alter table public.artist_contract_overrides enable row level security;
drop policy if exists artist_contract_overrides_read on public.artist_contract_overrides;
create policy artist_contract_overrides_read on public.artist_contract_overrides
for select to authenticated using (artist_id=(select auth.uid()) or private.is_admin());
grant select on public.artist_contract_overrides to authenticated;

alter table public.agreements
  add column if not exists release_id uuid references public.releases(id) on delete cascade,
  add column if not exists template_kind text not null default 'standard',
  add column if not exists client_details jsonb not null default '{}'::jsonb,
  add column if not exists terms_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists signature_name text,
  add column if not exists signature_date date,
  add column if not exists distribution_fee_percent numeric(5,2) not null default 10,
  add column if not exists publishing_admin_fee_percent numeric(5,2) not null default 10,
  add column if not exists custom_override_id uuid references public.artist_contract_overrides(id) on delete set null;
alter table public.agreements drop constraint if exists agreements_template_kind_check;
alter table public.agreements add constraint agreements_template_kind_check
  check (template_kind in ('standard','custom'));
create unique index if not exists agreements_release_unique_idx
  on public.agreements(release_id) where release_id is not null;

create table if not exists public.release_approval_notifications (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.releases(id) on delete cascade,
  artist_id uuid not null references public.artist_profiles(id) on delete cascade,
  recipient_email text not null,
  subject text not null,
  message_body text not null,
  agreement_id uuid references public.agreements(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','sent','pending_configuration','failed')),
  provider_message_id text,
  error_message text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index if not exists release_approval_notification_once_idx
  on public.release_approval_notifications(release_id);
alter table public.release_approval_notifications enable row level security;
drop policy if exists release_approval_notifications_read on public.release_approval_notifications;
create policy release_approval_notifications_read on public.release_approval_notifications
for select to authenticated using (artist_id=(select auth.uid()) or private.is_admin());
grant select on public.release_approval_notifications to authenticated;

create or replace function private.next_odiin_isrc()
returns text
language plpgsql
security definer
set search_path=''
as $$
declare designation integer; candidate text;
begin
  loop
    designation := nextval('public.odiin_isrc_designation_seq');
    candidate := 'QT3NM24' || lpad(designation::text,5,'0');
    exit when not exists(select 1 from public.recordings where upper(isrc)=candidate);
  end loop;
  return candidate;
end;
$$;
revoke all on function private.next_odiin_isrc() from public,anon,authenticated;

create or replace function public.submit_artist_release_v2(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  uid uuid := auth.uid();
  rid uuid := (payload->>'id')::uuid;
  rec uuid := (payload->>'recording_id')::uuid;
  work_id uuid := gen_random_uuid();
  agreement_id uuid := gen_random_uuid();
  master_holder uuid := gen_random_uuid();
  holder_id uuid;
  publisher_holder_id uuid;
  audio text := payload->>'audio_path';
  art text := payload->>'artwork_path';
  sandbox boolean := coalesce((payload->>'is_sandbox')::boolean,false);
  channels text[] := array['Mogul registration','Labelcaster'];
  origin text := upper(coalesce(payload->>'submission_origin',''));
  affiliate text := upper(coalesce(payload->>'affiliate',''));
  assigned_isrc text;
  split jsonb;
  writer_total numeric;
  publisher_total numeric;
  override_row public.artist_contract_overrides%rowtype;
  dist_fee numeric := 10;
  pub_fee numeric := 10;
  agreement_kind text := 'standard';
  client jsonb := coalesce(payload->'client_details','{}'::jsonb);
  terms jsonb;
  signed_on date;
begin
  if uid is null then raise exception 'Sign in to upload a release'; end if;
  if exists(select 1 from public.releases where id=rid and artist_id=uid) then
    select r.isrc into assigned_isrc from public.recordings r join public.release_tracks t on t.recording_id=r.id where t.release_id=rid limit 1;
    return jsonb_build_object('release_id',rid,'recording_id',rec,'isrc',assigned_isrc,'agreement_id',(select id from public.agreements where release_id=rid));
  end if;
  if not exists(select 1 from public.artist_profiles where id=uid and account_status='active') then raise exception 'An active artist account is required'; end if;
  if coalesce(length(trim(payload->>'title')),0)=0 then raise exception 'Release title is required'; end if;
  if coalesce(length(trim(payload->>'primary_artist')),0)=0 then raise exception 'Recording artist name is required'; end if;
  if coalesce(length(trim(payload->>'artist_ipi')),0)=0 then raise exception 'Artist IPI number is required'; end if;
  if affiliate not in ('BMI','ASCAP','SESAC') then raise exception 'Choose BMI, ASCAP, or SESAC'; end if;
  if origin not in ('ORIGINAL','MIGRATION') then raise exception 'Choose ORIGINAL or MIGRATION'; end if;
  if nullif(payload->>'release_date','') is null then raise exception 'Release date is required'; end if;
  if payload->>'release_type' not in ('Single','EP','Album') then raise exception 'Choose a valid release type'; end if;
  if audio is null or split_part(audio,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-audio' and name=audio) then raise exception 'Upload an audio master before submitting'; end if;
  if art is null or split_part(art,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-artwork' and name=art) then raise exception 'Upload cover artwork before submitting'; end if;
  if coalesce(length(trim(client->>'legal_name')),0)=0 or coalesce(length(trim(client->>'email')),0)=0 or coalesce(length(trim(client->>'address')),0)=0 then raise exception 'Complete the agreement personal and business information'; end if;
  if coalesce(length(trim(payload->>'signature_name')),0)=0 then raise exception 'Sign the agreement before continuing'; end if;
  signed_on := nullif(payload->>'signature_date','')::date;
  if signed_on is null or signed_on>current_date then raise exception 'Choose a valid agreement date'; end if;
  if jsonb_typeof(payload->'splits') <> 'array' or jsonb_array_length(payload->'splits')=0 then raise exception 'Add at least one writer to the split sheet'; end if;

  select coalesce(sum((value->>'writer_share')::numeric),0),coalesce(sum((value->>'publisher_share')::numeric),0)
    into writer_total,publisher_total from jsonb_array_elements(payload->'splits');
  if round(writer_total,2)<>100 or round(publisher_total,2)<>100 then raise exception 'Writer and publishing shares must each total exactly 100%%'; end if;

  for split in select value from jsonb_array_elements(payload->'splits') loop
    if coalesce(length(trim(split->>'writer_name')),0)=0 or coalesce(length(trim(split->>'writer_ipi')),0)=0 then raise exception 'Every writer needs a legal name and IPI number'; end if;
    if upper(coalesce(split->>'affiliation','')) not in ('BMI','ASCAP','SESAC') then raise exception 'Every writer needs a BMI, ASCAP, or SESAC affiliation'; end if;
    if (split->>'writer_share')::numeric<=0 then raise exception 'Every listed writer must have a writer share'; end if;
    if (split->>'publisher_share')::numeric>0 and coalesce(length(trim(split->>'publisher_name')),0)=0 then raise exception 'Enter a publisher or self-published name for every publishing share'; end if;
  end loop;

  if origin='MIGRATION' then
    assigned_isrc := upper(regexp_replace(coalesce(payload->>'isrc',''),'[-[:space:]]','','g'));
    if assigned_isrc !~ '^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$' then raise exception 'Migration releases require a valid existing ISRC'; end if;
  else
    assigned_isrc := private.next_odiin_isrc();
  end if;

  select * into override_row from public.artist_contract_overrides where artist_id=uid and status='active' order by created_at desc limit 1;
  if found then
    agreement_kind := 'custom'; dist_fee := override_row.distribution_fee_percent; pub_fee := override_row.publishing_admin_fee_percent;
  end if;
  terms := jsonb_build_object(
    'agreement_title','ODIIN Music Distribution and Publishing Administration Agreement',
    'template_version','2026-10-10',
    'master_ownership','Client retains one hundred percent ownership and control of the sound recording masters.',
    'exclusive_license','Client grants ODIIN an exclusive worldwide license, while the release remains active under this agreement, to administer publishing and reproduce, encode, transmit, deliver, make available, promote, monetize, update and remove the approved release through authorized partners and services.',
    'distribution_fee_percent',dist_fee,
    'publishing_admin_fee_percent',pub_fee,
    'split_control','Artist supplies writer and publisher splits. ODIIN administration may correct or replace fee and split terms only through an authorized admin record or custom agreement.',
    'artist_warranties','Client confirms control of all submitted rights, accurate credits and splits, cleared samples and artwork, and no conflicting agreement.',
    'delivery_review','ODIIN may hold or reject incomplete, defective, disputed, duplicative or infringing submissions and does not guarantee provider acceptance, promotion, audience or revenue.',
    'termination','Either party may terminate on thirty days written notice, subject to partner processing times, accrued accounting duties, existing licenses and required takedown procedures.',
    'custom_override_controls',agreement_kind='custom',
    'custom_document_path',case when agreement_kind='custom' then override_row.object_path else null end
  );

  if coalesce((payload->>'radio')::boolean,false) then
    if not exists(select 1 from public.artist_profiles where id=uid and tier in ('radio','pro') and account_status='active') then raise exception 'Radio submissions require Radio or Pro access'; end if;
    channels:=array_append(channels,'OTS Global Radio');
  end if;

  insert into public.releases(id,artist_id,title,release_type,primary_artist,release_date,status,channels,artwork_path,is_sandbox,label_name,artist_ipi,affiliate,submission_origin,master_rights_owner)
  values(rid,uid,trim(payload->>'title'),payload->>'release_type',trim(payload->>'primary_artist'),(payload->>'release_date')::date,case when sandbox then 'draft' else 'review' end,channels,art,sandbox,'ODIIN DISTRO',trim(payload->>'artist_ipi'),affiliate,origin,trim(client->>'legal_name'));

  insert into public.musical_works(id,owner_artist_id,title,pro_name) values(work_id,uid,trim(payload->>'title'),affiliate);
  insert into public.recordings(id,owner_artist_id,musical_work_id,title,primary_artist,isrc,master_path)
  values(rec,uid,work_id,trim(payload->>'title'),trim(payload->>'primary_artist'),assigned_isrc,audio);
  insert into public.release_tracks(release_id,recording_id,track_number,disc_number) values(rid,rec,1,1);
  insert into public.assets(artist_id,release_id,recording_id,asset_type,bucket_id,object_path,mime_type,size_bytes) values
    (uid,rid,rec,'master','release-audio',audio,payload->>'audio_mime',(payload->>'audio_size')::bigint),
    (uid,rid,null,'artwork','release-artwork',art,payload->>'artwork_mime',(payload->>'artwork_size')::bigint);

  insert into public.agreements(id,artist_id,release_id,agreement_type,version,status,accepted_at,template_kind,client_details,terms_snapshot,signature_name,signature_date,distribution_fee_percent,publishing_admin_fee_percent,custom_override_id,document_path)
  values(agreement_id,uid,rid,'music_distribution_and_publishing','2026-10-10','accepted',now(),agreement_kind,client,terms,trim(payload->>'signature_name'),signed_on,dist_fee,pub_fee,case when agreement_kind='custom' then override_row.id else null end,case when agreement_kind='custom' then override_row.object_path else null end);

  insert into public.rightsholders(id,owner_artist_id,display_name,role,ipi_cae)
  values(master_holder,uid,trim(client->>'legal_name'),'master owner',trim(payload->>'artist_ipi'));
  insert into public.rights_splits(recording_id,rightsholder_id,right_type,share_basis_points,territory)
  values(rec,master_holder,'master',10000,'WW');

  for split in select value from jsonb_array_elements(payload->'splits') loop
    holder_id := gen_random_uuid();
    insert into public.rightsholders(id,owner_artist_id,display_name,role,ipi_cae)
    values(holder_id,uid,trim(split->>'writer_name'),'writer',trim(split->>'writer_ipi'));
    insert into public.rights_splits(musical_work_id,rightsholder_id,right_type,share_basis_points,territory)
    values(work_id,holder_id,'writer',round((split->>'writer_share')::numeric*100)::integer,'WW');
    if (split->>'publisher_share')::numeric>0 then
      publisher_holder_id := gen_random_uuid();
      insert into public.rightsholders(id,owner_artist_id,display_name,role,ipi_cae)
      values(publisher_holder_id,uid,trim(split->>'publisher_name'),'publisher',nullif(trim(split->>'publisher_ipi'),''));
      insert into public.rights_splits(musical_work_id,rightsholder_id,right_type,share_basis_points,territory)
      values(work_id,publisher_holder_id,'publisher',round((split->>'publisher_share')::numeric*100)::integer,'WW');
    end if;
  end loop;

  return jsonb_build_object('release_id',rid,'recording_id',rec,'isrc',assigned_isrc,'agreement_id',agreement_id,'status',case when sandbox then 'draft' else 'review' end);
exception when unique_violation then
  raise exception 'That ISRC is already assigned to another recording. ODIIN prevented the duplicate.';
end;
$$;
revoke all on function public.submit_artist_release_v2(jsonb) from public,anon;
grant execute on function public.submit_artist_release_v2(jsonb) to authenticated;
