CREATE OR REPLACE FUNCTION public.submit_artist_release_v2(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  channels text[] := array['Labelcaster'];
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
  if affiliate<>'' and affiliate not in ('BMI','ASCAP','SESAC') then raise exception 'Choose BMI, ASCAP, or SESAC'; end if;
  if origin not in ('ORIGINAL','MIGRATION') then raise exception 'Choose ORIGINAL or MIGRATION'; end if;
  if nullif(payload->>'release_date','') is null then raise exception 'Release date is required'; end if;
  if payload->>'release_type' not in ('Single','EP','Album') then raise exception 'Choose a valid release type'; end if;
  if audio is null or split_part(audio,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-audio' and name=audio) then raise exception 'Upload an audio master before submitting'; end if;
  if art is null or split_part(art,'/',1)<>uid::text or not exists(select 1 from storage.objects where bucket_id='release-artwork' and name=art) then raise exception 'Upload cover artwork before submitting'; end if;
  if coalesce(length(trim(client->>'legal_name')),0)=0 or coalesce(length(trim(client->>'email')),0)=0 or coalesce(length(trim(client->>'address')),0)=0 then raise exception 'Complete the agreement personal and business information'; end if;
  if coalesce(length(trim(payload->>'signature_name')),0)=0 then raise exception 'Sign the agreement before continuing'; end if;
  signed_on := nullif(payload->>'signature_date','')::date;
  if signed_on is null or signed_on>current_date then raise exception 'Choose a valid agreement date'; end if;
  if jsonb_typeof(payload->'splits') <> 'array' then raise exception 'Publishing details must be an array'; end if;

  select coalesce(sum((value->>'writer_share')::numeric),0),coalesce(sum((value->>'publisher_share')::numeric),0)
    into writer_total,publisher_total from jsonb_array_elements(payload->'splits');
  if jsonb_array_length(payload->'splits')>0 and (round(writer_total,2)<>100 or round(publisher_total,2)<>100) then raise exception 'Writer and publishing shares must each total exactly 100%%'; end if;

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
$function$
