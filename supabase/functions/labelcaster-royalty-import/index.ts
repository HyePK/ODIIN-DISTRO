import {createClient} from 'npm:@supabase/supabase-js@2.116.0';
import {decimalToScaled,normalizeIsrc,normalizeText,parseLabelcaster,scaledToDecimal} from '../_shared/labelcaster.ts';

const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json'};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
const check=(result:any)=>{if(result.error)throw new Error(result.error.message);return result.data};
const uuid=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const safeName=(value:string)=>String(value||'labelcaster.csv').replace(/[^a-z0-9._-]+/gi,'-').slice(0,160)||'labelcaster.csv';
const chunks=<T>(values:T[],size=200)=>Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));
const sha256=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(byte=>byte.toString(16).padStart(2,'0')).join('');

async function allRows(admin:any,batchId:string){
  const rows:any[]=[];for(let offset=0;;offset+=1000){const page=check(await admin.from('royalty_import_rows').select('*').eq('batch_id',batchId).order('row_number').range(offset,offset+999))||[];rows.push(...page);if(page.length<1000)break;}return rows;
}

async function catalog(admin:any){
  const [recordings,profiles,tracks,aliases]=await Promise.all([
    admin.from('recordings').select('id,owner_artist_id,title,primary_artist,isrc,archived_at').is('archived_at',null),
    admin.from('artist_profiles').select('id,artist_name,odiin_artist_id'),
    admin.from('release_tracks').select('recording_id,release_id'),
    admin.from('royalty_catalog_aliases').select('*').eq('active',true)
  ]);[recordings,profiles,tracks,aliases].forEach(check);
  return {recordings:recordings.data||[],profiles:profiles.data||[],tracks:tracks.data||[],aliases:aliases.data||[]};
}

async function summarize(admin:any,batchId:string){
  const batch=check(await admin.from('royalty_import_batches').select('*').eq('id',batchId).single()),rows=await allRows(admin,batchId),data=await catalog(admin);
  const profileMap=new Map(data.profiles.map((profile:any)=>[profile.id,profile]));
  const recordingMap=new Map(data.recordings.map((recording:any)=>[recording.id,recording]));
  const groups=new Map<string,any>();
  for(const row of rows){
    const key=[row.isrc||'',row.track_title||'',row.track_artist||''].join('|');
    const group=groups.get(key)||{isrc:row.isrc,track_title:row.track_title,track_artist:row.track_artist,row_count:0,units:0,source_gross:0,commission:0,source_net:0,artist_amount:0,posting_amount:0,statuses:new Set(),candidate_recording_id:row.candidate_recording_id,recording_id:row.recording_id,artist_id:row.artist_id,release_id:row.release_id};
    group.row_count++;group.units+=Number(row.units||0);group.source_gross+=Number(row.source_gross_amount||0);group.commission+=Number(row.source_commission_amount||0);group.source_net+=Number(row.source_net_amount||0);group.artist_amount+=Number(row.artist_reported_amount||0);group.posting_amount+=Number(row.posting_amount||0);group.statuses.add(row.match_status);group.recording_id=group.recording_id||row.recording_id;group.artist_id=group.artist_id||row.artist_id;group.release_id=group.release_id||row.release_id;groups.set(key,group);
  }
  const result=[...groups.values()].map(group=>{
    const candidate=recordingMap.get(group.recording_id||group.candidate_recording_id),profile=profileMap.get(group.artist_id||candidate?.owner_artist_id);
    const statuses=[...group.statuses];const status=statuses.includes('unmatched')?'unmatched':statuses.includes('suggested_metadata')?'suggested_metadata':statuses.includes('correction')?'correction':statuses.every(value=>value==='duplicate')?'duplicate':statuses.includes('verified_alias')?'verified_alias':'exact_isrc';
    return {...group,status,statuses,recording_title:candidate?.title||null,recording_artist:candidate?.primary_artist||null,artist_name:profile?.artist_name||null,odiin_artist_id:profile?.odiin_artist_id||null};
  }).sort((a,b)=>a.track_title?.toUpperCase()==='FLAWDA'?-1:b.track_title?.toUpperCase()==='FLAWDA'?1:String(a.track_title).localeCompare(String(b.track_title)));
  return {batch,groups:result,catalog:data.recordings.map((recording:any)=>({...recording,artist_name:profileMap.get(recording.owner_artist_id)?.artist_name||recording.primary_artist,release_id:data.tracks.find((track:any)=>track.recording_id===recording.id)?.release_id||null})).sort((a:any,b:any)=>String(a.title).localeCompare(String(b.title)))};
}

async function refreshCounts(admin:any,batchId:string){
  const rows=await allRows(admin,batchId),count=(name:string)=>rows.filter(row=>row.match_status===name).length;
  const unmatched=[...new Set(rows.filter(row=>row.match_status==='unmatched').map(row=>row.isrc||`${row.track_title} — ${row.track_artist}`))];
  const suggested=[...new Set(rows.filter(row=>row.match_status==='suggested_metadata').map(row=>row.isrc||`${row.track_title} — ${row.track_artist}`))];
  const warnings:any[]=[];
  if(unmatched.length)warnings.push({type:'unmatched_isrc',count:unmatched.length,values:unmatched.slice(0,50)});
  if(suggested.length)warnings.push({type:'metadata_verification_required',count:suggested.length,values:suggested.slice(0,50)});
  if(count('duplicate'))warnings.push({type:'duplicate_transactions',count:count('duplicate')});
  const patch={matched_count:count('exact_isrc')+count('verified_alias')+count('correction'),suggested_count:count('suggested_metadata'),unmatched_count:count('unmatched'),duplicate_count:count('duplicate'),correction_count:count('correction'),warnings,updated_at:new Date().toISOString()};
  check(await admin.from('royalty_import_batches').update(patch).eq('id',batchId));return patch;
}

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers});
  if(req.method!=='POST')return reply({error:'Method not allowed'},405);
  try{
    const token=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'');if(!token)return reply({error:'Sign in as an administrator'},401);
    const url=Deno.env.get('SUPABASE_URL')!,serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,anonKey=Deno.env.get('SUPABASE_ANON_KEY')!;
    const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}}),auth=await admin.auth.getUser(token),actor=auth.data.user;
    if(auth.error||!actor)return reply({error:'Your session expired. Sign in again.'},401);
    if(actor.app_metadata?.role!=='admin')return reply({error:'Administrator access required'},403);
    const body=await req.json(),action=String(body.action||'list');

    if(action==='list'){
      const [batchResult,moneyResult]=await Promise.all([
        admin.from('royalty_import_batches').select('*').order('created_at',{ascending:false}).limit(50),
        admin.from('labelcaster_batch_money_summary').select('*').order('created_at',{ascending:false}).limit(50)
      ]);
      const batches=check(batchResult)||[],money=check(moneyResult)||[],byBatch=new Map(money.map((item:any)=>[item.batch_id,item]));
      return reply({batches:batches.map((batch:any)=>({...batch,money:byBatch.get(batch.id)||null}))});
    }
    if(action==='batch'){
      if(!uuid(body.batchId))return reply({error:'Choose a valid import batch'},400);
      return reply(await summarize(admin,body.batchId));
    }
    if(action==='preview'){
      const filename=String(body.filename||'').trim(),csvText=String(body.csvText||'');if(!filename.toLowerCase().endsWith('.csv'))return reply({error:'Choose a Labelcaster CSV file'},400);
      if(body.correctionOf&&!uuid(body.correctionOf))return reply({error:'Choose a valid original batch for this correction'},400);
      const parsed=parseLabelcaster(csvText),fileHash=await sha256(csvText);
      const existing=check(await admin.from('royalty_import_batches').select('id,status,source_filename').eq('provider','labelcaster').eq('source_file_sha256',fileHash).maybeSingle());
      if(existing)return reply({duplicate_file:true,batch_id:existing.id,status:existing.status,message:`This exact file was already imported as ${existing.source_filename}.`,...(await summarize(admin,existing.id))});
      if(body.correctionOf){const original=check(await admin.from('royalty_import_batches').select('id,status').eq('id',body.correctionOf).single());if(original.status!=='approved')return reply({error:'Corrections must reference an approved import batch'},400);}
      const batchId=crypto.randomUUID(),storagePath=`labelcaster/${new Date().getUTCFullYear()}/${batchId}/${safeName(filename)}`;
      const buckets=check(await admin.storage.listBuckets())||[];
      if(!buckets.some((bucket:any)=>bucket.id==='royalty-statements')){const created=await admin.storage.createBucket('royalty-statements',{public:false,fileSizeLimit:5_000_000,allowedMimeTypes:['text/csv','application/csv','application/vnd.ms-excel','text/plain']});if(created.error&&!/already exists/i.test(created.error.message))throw created.error;}
      const upload=await admin.storage.from('royalty-statements').upload(storagePath,new Blob([csvText],{type:'text/csv'}),{upsert:false,contentType:'text/csv'});if(upload.error)throw upload.error;
      const data=await catalog(admin),profiles=new Map(data.profiles.map((profile:any)=>[profile.id,profile])),tracks=new Map(data.tracks.map((track:any)=>[track.recording_id,track.release_id]));
      const byIsrc=new Map<string,any[]>(),byMetadata=new Map<string,any[]>(),aliasMap=new Map(data.aliases.map((alias:any)=>[normalizeIsrc(alias.source_isrc),alias]));
      for(const recording of data.recordings){const isrc=normalizeIsrc(recording.isrc);if(isrc){const values=byIsrc.get(isrc)||[];values.push(recording);byIsrc.set(isrc,values)}const artist=profiles.get(recording.owner_artist_id)?.artist_name||recording.primary_artist;for(const name of [artist,recording.primary_artist]){const key=`${normalizeText(recording.title)}|${normalizeText(name)}`,values=byMetadata.get(key)||[];if(!values.some(item=>item.id===recording.id))values.push(recording);byMetadata.set(key,values)}}
      const sourceIds=parsed.rows.map(row=>row.values.revenue_entry_id),priorRows:any[]=[];
      for(const group of chunks([...new Set(sourceIds)],100)){const result=check(await admin.from('royalty_import_rows').select('id,source_transaction_id,artist_reported_amount,recording_id,release_id,artist_id,isrc,review_status,created_at').in('source_transaction_id',group).eq('review_status','approved').order('created_at',{ascending:false}))||[];priorRows.push(...result)}
      const priorMap=new Map<string,any>();for(const row of priorRows)if(!priorMap.has(row.source_transaction_id))priorMap.set(row.source_transaction_id,row);
      const withinFile=new Set<string>(),payloads:any[]=[];
      for(const row of parsed.rows){
        const v=row.values,sourceId=v.revenue_entry_id,isrc=normalizeIsrc(v.ISRC),prior=priorMap.get(sourceId);let match_status='unmatched',recording:any=null,candidate:any=null,original_row_id=null,posting=v.your_split,match_note='No catalog recording matches this ISRC.';
        if(withinFile.has(sourceId)){match_status='duplicate';posting='0';match_note='Duplicate source transaction ID inside this CSV.';}
        else if(prior){original_row_id=prior.id;recording=data.recordings.find((item:any)=>item.id===prior.recording_id);if(body.correctionOf&&decimalToScaled(v.your_split)!==decimalToScaled(String(prior.artist_reported_amount))){match_status='correction';posting=scaledToDecimal(decimalToScaled(v.your_split)-decimalToScaled(String(prior.artist_reported_amount)));match_note='Correction retained as a new revision; only the difference will post.';}else{match_status='duplicate';posting='0';match_note='Source transaction ID already exists in an approved import.';}}
        else if(aliasMap.has(isrc)){const alias=aliasMap.get(isrc);recording=data.recordings.find((item:any)=>item.id===alias.recording_id);match_status='verified_alias';match_note='Matched through an administrator-verified Labelcaster ISRC alias.';}
        else if((byIsrc.get(isrc)||[]).length===1){recording=byIsrc.get(isrc)![0];match_status='exact_isrc';match_note='Exact ISRC match to the ODIIN recording catalog.';}
        else {const candidates=[...(byMetadata.get(`${normalizeText(v.track_title)}|${normalizeText(v.track_artist)}`)||[]),...(byMetadata.get(`${normalizeText(v.release_title)}|${normalizeText(v.release_artist)}`)||[])].filter((item:any,index:number,array:any[])=>array.findIndex(other=>other.id===item.id)===index);if(candidates.length===1){candidate=candidates[0];match_status='suggested_metadata';match_note='Title and artist match, but the ODIIN catalog ISRC must be verified by an administrator.';}else if(candidates.length>1)match_note='More than one catalog recording matches the title and artist; administrator selection is required.';}
        withinFile.add(sourceId);const matched=recording||null,artistId=matched?.owner_artist_id||prior?.artist_id||null,releaseId=matched?tracks.get(matched.id)||null:prior?.release_id||null;
        payloads.push({batch_id:batchId,row_number:row.rowNumber,source_transaction_id:sourceId,label_name:v.label||null,report_date:v.report_date||null,sales_start_date:v.sales_start_date||null,sales_end_date:v.sales_end_date||null,upc:v.UPC||null,release_title:v.release_title||null,release_artist:v.release_artist||null,isrc:v.ISRC||null,track_title:v.track_title||null,track_artist:v.track_artist||null,dsp:v.channel||null,configuration:v.configuration||null,source_type:v.type||null,country_code:v.country_code||null,units:v.units||'0',source_gross_amount:v.net_royalty_revenue||'0',source_commission_amount:v.labelcaster_commission||'0',source_net_amount:v.total_royalty_revenue||'0',artist_reported_amount:v.your_split||'0',posting_amount:posting,recording_id:matched?.id||prior?.recording_id||null,release_id:releaseId,artist_id:artistId,candidate_recording_id:candidate?.id||null,match_status,match_note,original_row_id,raw_payload:v});
      }
      check(await admin.from('royalty_import_batches').insert({id:batchId,provider:'labelcaster',ingestion_method:'manual_csv',adapter_version:'labelcaster_csv_v1',source_filename:filename,source_file_sha256:fileHash,source_storage_path:storagePath,source_statement_id:`${parsed.reportStart}_${parsed.reportEnd}_${fileHash.slice(0,12)}`,correction_of:body.correctionOf||null,status:'review',report_period_start:parsed.reportStart,report_period_end:parsed.reportEnd,row_count:parsed.rows.length,unique_transaction_count:parsed.uniqueTransactions,source_gross_amount:parsed.totals.gross,source_commission_amount:parsed.totals.commission,source_net_amount:parsed.totals.net,source_artist_split_amount:parsed.totals.artistSplit,calculated_net_amount:parsed.totals.calculatedNet,reconciliation_difference:parsed.totals.difference,csv_header:parsed.header,created_by:actor.id}));
      for(const group of chunks(payloads,250))check(await admin.from('royalty_import_rows').insert(group));
      const counts=await refreshCounts(admin,batchId);check(await admin.from('royalty_import_events').insert({batch_id:batchId,actor_id:actor.id,event_type:'uploaded_for_review',event_data:{filename,row_count:payloads.length,file_sha256:fileHash,...counts}}));
      check(await admin.from('audit_log').insert({actor_id:actor.id,action:'labelcaster_csv_uploaded',entity_type:'royalty_import_batch',entity_id:batchId,after_data:{filename,row_count:payloads.length,status:'review'}}));
      return reply(await summarize(admin,batchId));
    }
    if(action==='verify'){
      if(!uuid(body.batchId)||!uuid(body.recordingId)||!String(body.isrc||'').trim())return reply({error:'Choose an import, ISRC and recording'},400);
      const batch=check(await admin.from('royalty_import_batches').select('id,status').eq('id',body.batchId).single());if(batch.status!=='review')return reply({error:'Only imports in review can be changed'},400);
      const recording=check(await admin.from('recordings').select('id,owner_artist_id,title,primary_artist').eq('id',body.recordingId).single()),track=check(await admin.from('release_tracks').select('release_id').eq('recording_id',recording.id).limit(1).maybeSingle()),sourceIsrc=normalizeIsrc(body.isrc);
      if(!sourceIsrc)return reply({error:'The statement row has no usable ISRC'},400);
      check(await admin.from('royalty_catalog_aliases').upsert({provider:'labelcaster',source_isrc:sourceIsrc,recording_id:recording.id,release_id:track?.release_id||null,artist_id:recording.owner_artist_id,metadata_signature:{title:recording.title,artist:recording.primary_artist},active:true,verified_by:actor.id,verified_at:new Date().toISOString()},{onConflict:'provider,source_isrc'}));
      check(await admin.from('royalty_import_rows').update({recording_id:recording.id,release_id:track?.release_id||null,artist_id:recording.owner_artist_id,candidate_recording_id:null,match_status:'verified_alias',match_note:'Administrator verified the Labelcaster ISRC against ODIIN catalog metadata.'}).eq('batch_id',body.batchId).eq('isrc',body.isrc).eq('review_status','staged'));
      await refreshCounts(admin,body.batchId);check(await admin.from('royalty_import_events').insert({batch_id:body.batchId,actor_id:actor.id,event_type:'catalog_match_verified',event_data:{source_isrc:sourceIsrc,recording_id:recording.id}}));return reply(await summarize(admin,body.batchId));
    }
    if(action==='approve'){
      if(!uuid(body.batchId))return reply({error:'Choose a valid import batch'},400);
      const userClient=createClient(url,anonKey,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false}}),approved=await userClient.rpc('approve_labelcaster_royalty_import',{target_batch:body.batchId});if(approved.error)throw approved.error;return reply({approval:approved.data,...(await summarize(admin,body.batchId))});
    }
    if(action==='reject'){
      if(!uuid(body.batchId))return reply({error:'Choose a valid import batch'},400);
      const result=check(await admin.from('royalty_import_batches').update({status:'rejected',updated_at:new Date().toISOString()}).eq('id',body.batchId).eq('status','review').select('id').maybeSingle());if(!result)return reply({error:'Only an import in review can be rejected'},400);
      check(await admin.from('royalty_import_rows').update({review_status:'rejected'}).eq('batch_id',body.batchId).eq('review_status','staged'));check(await admin.from('royalty_import_events').insert({batch_id:body.batchId,actor_id:actor.id,event_type:'rejected',event_data:{reason:String(body.reason||'Administrator rejected import').slice(0,500)}}));return reply({ok:true,status:'rejected'});
    }
    return reply({error:'Unknown action'},400);
  }catch(error){console.error(error);return reply({error:error instanceof Error?error.message:'Royalty import failed'},400);}
});

