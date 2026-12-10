import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const text=(v:unknown)=>String(v??"").trim();
const norm=(v:unknown)=>text(v).toUpperCase().replace(/[^A-Z0-9]/g,"");
const titleKey=(v:unknown)=>norm(v);
const number=(v:unknown)=>{const n=Number(text(v).replace(/[$,]/g,""));return Number.isFinite(n)?n:0};
const first=(row:Record<string,string>,keys:string[])=>{for(const key of keys)if(text(row[key]))return text(row[key]);return ""};
const actionFor=(status:string,rights:string[],reason:string)=>{
  if(reason)return `Correct the provider rejection: ${reason} Then resubmit the registration after every writer approves the splits.`;
  if(/failed|rejected/.test(status))return 'Correct the missing ownership, identifier, writer, publisher, or split information shown by Mogul, then resubmit the failed registration.';
  if(/in_progress|pending|automated_registration_required/.test(status))return 'Confirm the writer and publisher splits, IPI/PRO details, ISRC/ISWC links, and provider authorization, then monitor Mogul until registration completes.';
  const labels:{[key:string]:string}={NEIGHBORING_RIGHTS_FEATURED_ARTIST:'featured-artist neighboring rights',NEIGHBORING_RIGHTS_RIGHTSHOLDER:'master-owner neighboring rights',PUBLIC_PERFORMANCE_WRITER:'writer performance rights',PUBLIC_PERFORMANCE_PUBLISHER:'publisher performance rights',MECHANICAL_DOMESTIC:'U.S. mechanical rights',MECHANICAL_INTERNATIONAL:'international mechanical rights'};
  const missing=rights.map(r=>labels[r]||r.replaceAll('_',' ').toLowerCase()).join(', ');
  return missing?`Verify ownership and approved splits, then complete: ${missing}.`:'Review the Mogul registration record and supply any missing identifiers, ownership, or split information.';
};

function parseCsv(input:string){
  const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
  for(let i=0;i<input.length;i++){const ch=input[i];if(ch==='"'){if(quoted&&input[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(ch===','&&!quoted){row.push(cell);cell=""}else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&input[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell=""}else cell+=ch}
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);if(rows.length<2)throw new Error("The export has no data rows.");
  const headers=rows[0].map(h=>h.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_"));
  return rows.slice(1).map(values=>Object.fromEntries(headers.map((h,i)=>[h,text(values[i])])));
}
async function sha256(bytes:Uint8Array){const digest=await crypto.subtle.digest("SHA-256",bytes);return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,"0")).join("")}

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  try{
    const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const auth=req.headers.get('Authorization')||'';
    const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}}),service=createClient(url,serviceKey);
    const {data:{user},error:userError}=await userClient.auth.getUser();
    if(userError||!user||user.app_metadata?.role!=='admin')return json({error:'Administrator access required.'},403);
    let action='',body:any={};
    if((req.headers.get('content-type')||'').includes('multipart/form-data')){body=await req.formData();action=text(body.get('action'))}else{body=await req.json().catch(()=>({}));action=text(body.action)}

    if(action==='list'){
      let [{data:batches,error:bError},{data:audits},{data:registrations},{data:royalties},{data:profiles},{data:batchMoney},{data:moneySummary}]=await Promise.all([
        service.from('mogul_import_batches').select('*').order('created_at',{ascending:false}).limit(50),
        service.from('mogul_audit_snapshots').select('*').order('created_at',{ascending:false}).limit(10),
        service.from('mogul_registration_records').select('*').order('updated_at',{ascending:false}).limit(500),
        service.from('mogul_royalty_records').select('*').order('imported_at',{ascending:false}).limit(500),
        service.from('artist_profiles').select('id,artist_name,odiin_artist_id'),
        service.from('mogul_batch_money_summary').select('*').order('created_at',{ascending:false}).limit(50),
        service.from('mogul_admin_money_summary').select('*').maybeSingle()
      ]);if(bError)throw bError;
      const names=new Map((profiles||[]).map((profile:any)=>[profile.id,profile]));
      const moneyByBatch=new Map((batchMoney||[]).map((item:any)=>[item.batch_id,item]));
      return json({
        batches:(batches||[]).map((batch:any)=>({...batch,money:moneyByBatch.get(batch.id)||null})),
        audits,
        registrations:(registrations||[]).map((record:any)=>({...record,artist_name:names.get(record.artist_id)?.artist_name||null})),
        royalties:(royalties||[]).map((record:any)=>({...record,artist_name:names.get(record.artist_id)?.artist_name||null})),
        moneySummary:moneySummary||{}
      });
    }
    if(action==='approve'){
      const {data,error}=await userClient.rpc('approve_mogul_import',{target_batch:text(body.batchId)});if(error)throw error;return json(data);
    }
    if(action==='reject'){
      const id=text(body.batchId);const {error}=await service.from('mogul_import_batches').update({status:'rejected',updated_at:new Date().toISOString()}).eq('id',id).eq('status','review');if(error)throw error;return json({batchId:id,status:'rejected'});
    }
    if(!['import','reprocess'].includes(action))return json({error:'Unknown action.'},400);

    let file:File|undefined,bytes:Uint8Array,hash:string,rows:Record<string,string>[],batch:any,importType:string,accountId:string,accountName:string;
    if(action==='reprocess'){
      const found=await service.from('mogul_import_batches').select('*').eq('id',text(body.batchId)).single();if(found.error)throw found.error;batch=found.data;
      if(!batch.source_storage_path)throw new Error('This import has no stored source file.');
      const download=await service.storage.from('royalty-statements').download(batch.source_storage_path);if(download.error)throw download.error;
      bytes=new Uint8Array(await download.data.arrayBuffer());hash=batch.source_file_sha256;rows=parseCsv(new TextDecoder().decode(bytes));importType=batch.import_type;accountId=batch.account_id;accountName=batch.account_name;
    }else{
      file=body.get('file');if(!(file instanceof File))return json({error:'Choose a Mogul CSV export.'},400);
      if(file.size>10*1024*1024)return json({error:'Mogul exports must be 10 MB or smaller.'},400);
      importType=text(body.get('importType'));if(!['registration','royalty','audit'].includes(importType))return json({error:'Choose registration, royalty, or audit.'},400);
      accountId=text(body.get('accountId'))||'6ac6fd44-8b9e-4d5c-90f2-a59f110e633e';accountName=text(body.get('accountName'))||'OnTheSpotEntertainment GROUP';
      bytes=new Uint8Array(await file.arrayBuffer());hash=await sha256(bytes);rows=parseCsv(new TextDecoder().decode(bytes));
      const prior=await service.from('mogul_import_batches').select('id,status').eq('account_id',accountId).eq('source_file_sha256',hash).maybeSingle();if(prior.data)return json({error:'This exact Mogul export was already imported.',batchId:prior.data.id},409);
      const path=`mogul/${accountId}/${new Date().toISOString().replace(/[:.]/g,'-')}-${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
      const up=await service.storage.from('royalty-statements').upload(path,bytes,{contentType:file.type||'text/csv',upsert:false});if(up.error)throw up.error;
      const inserted=await service.from('mogul_import_batches').insert({account_id:accountId,account_name:accountName,import_type:importType,source_filename:file.name,source_file_sha256:hash,source_storage_path:path,source_drive_file_id:text(body.get('driveFileId'))||null,source_drive_checksum:text(body.get('driveChecksum'))||null,source_drive_url:text(body.get('driveUrl'))||null,ingestion_method:text(body.get('ingestionMethod'))||'manual_csv',row_count:rows.length,created_by:user.id}).select('*').single();if(inserted.error)throw inserted.error;batch=inserted.data;
    }

    const registrationDetail=rows.some(row=>text(row.isrc)&&text(row.track_title)&&text(row.association_type));
    const effectiveType=registrationDetail?'registration':importType;
    const [recordingResult,compositionResult,lineResult,profileResult,rightsholderResult,workResult,aliasResult,assetLinkResult]=await Promise.all([
      service.from('recordings').select('id,owner_artist_id,title,primary_artist,isrc'),
      service.from('rights_compositions').select('id,artist_id,title,iswc,mogul_composition_id'),
      service.from('external_statement_lines').select('id,isrc,right_type,usage_period_start,usage_period_end').not('isrc','is',null),
      service.from('artist_profiles').select('id,artist_name,legal_name,ipi_cae'),
      service.from('rightsholders').select('owner_artist_id,display_name,ipi_cae'),
      service.from('musical_works').select('id,owner_artist_id,title,iswc'),
      service.from('artist_identity_aliases').select('artist_id,normalized_alias').eq('provider','mogul'),
      service.from('mogul_asset_links').select('*').eq('account_id',accountId)
    ]);
    const recordings=recordingResult.data||[],compositions=compositionResult.data||[],labelcaster=lineResult.data||[],profiles=profileResult.data||[],rightsholders=rightsholderResult.data||[],works=workResult.data||[],aliases=aliasResult.data||[],assetLinks=assetLinkResult.data||[];
    let matched=0,unmatched=0,duplicates=0,overlaps=0;
    const ownerForIpi=(ipi:string)=>{if(!ipi)return null;const profile=profiles.find(p=>norm(p.ipi_cae)===norm(ipi));if(profile)return profile.id;return rightsholders.find(r=>norm(r.ipi_cae)===norm(ipi))?.owner_artist_id||null};
    const ownerForAlias=(value:string)=>{const candidates=value.split(/[|;,]/).map(norm).filter(Boolean);return aliases.find(a=>candidates.includes(a.normalized_alias))?.artist_id||null};
    const linkFor=(assetType:string,assetId:string)=>assetId?assetLinks.find(l=>l.asset_type===assetType&&String(l.mogul_asset_id)===String(assetId)):null;
    const groupOwners=new Map<string,string>();
    for(const row of rows){const owner=ownerForIpi(first(row,['ipnamenumber','ipi','ipi_cae','rightsholder_ipi'])),key=titleKey(first(row,['track_title','composition_title','title','name']));if(owner&&key)groupOwners.set(key,owner)}

    if(effectiveType==='registration'){
      const inserts=rows.map((row,i)=>{
        const assetType=first(row,['asset_type']).toUpperCase(),assetId=first(row,['asset_id','source_asset_id']),link=linkFor(assetType,assetId);
        const industryId=first(row,['asset_industry_id','industry_id']),isrc=first(row,['isrc','recording_isrc'])||(assetType==='TRACK'?industryId:''),iswc=first(row,['iswc','composition_iswc'])||(assetType==='COMPOSITION'?industryId:'');
        const sourceTrack=first(row,['track_id','source_track_id'])||(assetType==='TRACK'?assetId:''),sourceComp=first(row,['composition_id','source_composition_id'])||(assetType==='COMPOSITION'?assetId:'');
        const title=first(row,['track_title','composition_title','asset_title','title','name'])||link?.title||'Untitled Mogul record';
        const rec=link?.recording_id?recordings.find(r=>r.id===link.recording_id):(isrc?recordings.find(r=>norm(r.isrc)===norm(isrc)):null);
        const comp=link?.composition_id?compositions.find(c=>c.id===link.composition_id):(iswc?compositions.find(c=>norm(c.iswc)===norm(iswc)):sourceComp?compositions.find(c=>String(c.mogul_composition_id)===sourceComp):null);
        const verifiedOwner=ownerForIpi(first(row,['ipnamenumber','ipi','ipi_cae','rightsholder_ipi']))||groupOwners.get(titleKey(title))||null;
        const work=verifiedOwner?works.find(w=>titleKey(w.title)===titleKey(title)&&w.owner_artist_id===verifiedOwner):null;
        const artistId=link?.artist_id||rec?.owner_artist_id||comp?.artist_id||ownerForAlias(first(row,['artist_names','artists','source_artist']))||(work?.owner_artist_id===verifiedOwner?verifiedOwner:null)||null;
        const matchStatus=rec?'exact_isrc':comp&&iswc?'exact_iswc':artistId?'verified_ownership':'unmatched';
        const soundExchange=Boolean(text(row.association_type)),status=(first(row,['registration_status','status','songviewstatus'])||(soundExchange?(text(row.hold).toLowerCase()==='no'?'registered':'held'):'pending')).toLowerCase();
        const rights=first(row,['missing_rights_types','rights_types','rights_type']).split(/[|;,]/).map(v=>v.trim()).filter(Boolean);if(soundExchange&&!rights.length)rights.push('NEIGHBORING_RIGHTS_RIGHTSHOLDER');const reason=first(row,['status_reason','source_status_reason']);
        if(artistId)matched++;else unmatched++;
        return {batch_id:batch.id,account_id:accountId,source_issue_id:first(row,['registration_id','source_registration_id','issue_id','id','sxid'])||`${hash}:${i+1}`,source_track_id:sourceTrack?Number(sourceTrack):null,source_composition_id:sourceComp?Number(sourceComp):null,artist_id:artistId,recording_id:rec?.id||null,composition_id:comp?.id||null,title,isrc:isrc||null,iswc:iswc||null,issue_type:first(row,['issue_type','type','category'])||(soundExchange?'SOUNDEXCHANGE_RIGHTSHOLDER_SHARE':row.ipnamenumber?'BMI_CATALOG_REGISTRATION':null),rights_types:rights,registration_status:status,estimated_revenue_at_risk:number(first(row,['estimated_revenue_at_risk','revenue_at_risk','dollar_estimate','estimated_missing_royalties'])),source_priority:first(row,['priority','source_priority'])||null,estimate_confidence:first(row,['estimate_confidence'])||null,estimate_low:number(first(row,['estimate_low']))||null,estimate_high:number(first(row,['estimate_high']))||null,source_status_reason:reason||null,recommended_action:first(row,['recommended_action'])||actionFor(status,rights,reason),content_sources:row.content_sources?JSON.parse(row.content_sources):[],match_status:matchStatus,requires_artist_action:/action|required|missing|failed|rejected|held|todo/.test(status)||rights.length>0,admin_approved:batch.status==='approved',raw_payload:row,updated_at:new Date().toISOString()};
      });
      const ins=await service.from('mogul_registration_records').upsert(inserts,{onConflict:'account_id,source_issue_id'});if(ins.error)throw ins.error;
    }else if(effectiveType==='royalty'){
      const txIds=rows.map((r,i)=>first(r,['source_transaction_id','transaction_id','revenue_entry_id','id'])||((r.report_id&&r.sheet_number&&r.line_number)?`mogul:${r.report_id}:${r.sheet_number}:${r.line_number}`:`${hash}:${i+1}`)),existing=await service.from('mogul_royalty_records').select('source_transaction_id').in('source_transaction_id',txIds),seen=new Set((existing.data||[]).filter(()=>action==='import').map(x=>x.source_transaction_id));
      const inserts=[];for(let i=0;i<rows.length;i++){const row=rows[i],tx=txIds[i];if(seen.has(tx)){duplicates++;continue}const assetType=first(row,['asset_type']).toUpperCase(),assetId=first(row,['source_asset_id','asset_id']),link=linkFor(assetType,assetId),industryId=first(row,['industry_id','asset_industry_id']),isrc=first(row,['isrc','recording_isrc'])||(assetType==='TRACK'?industryId:''),iswc=first(row,['iswc','composition_iswc'])||(assetType==='COMPOSITION'?industryId:''),rec=link?.recording_id?recordings.find(r=>r.id===link.recording_id):(isrc?recordings.find(r=>norm(r.isrc)===norm(isrc)):null),comp=link?.composition_id?compositions.find(c=>c.id===link.composition_id):(iswc?compositions.find(c=>norm(c.iswc)===norm(iswc)):null),artistId=link?.artist_id||rec?.owner_artist_id||comp?.artist_id||ownerForAlias(first(row,['artist_names','artist_name','artists','source_artist']))||null,rightType=(first(row,['right_type','rights_type','royalty_type'])||'unknown').toLowerCase(),start=first(row,['report_period_start','period_start','sales_start_date','sales_period','reporting_period_date']),end=first(row,['report_period_end','period_end','sales_end_date','sales_period','reporting_period_date'])||start,overlap=/master|sound_recording|distribution/.test(rightType)?labelcaster.find(l=>norm(l.isrc)===norm(isrc)&&(!start||!l.usage_period_end||l.usage_period_end>=start)&&(!end||!l.usage_period_start||l.usage_period_start<=end)):null,reconciliation=overlap?'duplicate_labelcaster':artistId?'confirmed_unique':'review_required';if(overlap)overlaps++;if(artistId)matched++;else unmatched++;inserts.push({batch_id:batch.id,account_id:accountId,source_transaction_id:tx,artist_id:artistId,recording_id:rec?.id||null,composition_id:comp?.id||null,title:first(row,['track_title','composition_title','asset_title','title','name'])||link?.title||'Untitled Mogul royalty',isrc:isrc||null,iswc:iswc||null,right_type:rightType,source_name:first(row,['source','integration_name','dsp','target','provider'])||'Mogul',report_period_start:start||null,report_period_end:end||null,reported_amount:number(first(row,['reported_amount','gross_amount','amount','royalty_amount','revenue_usd','total_revenue'])),collected_amount:number(first(row,['collected_amount','net_amount','paid_amount','received_amount'])),match_status:rec?'exact_isrc':comp&&iswc?'exact_iswc':artistId?'verified_ownership':'unmatched',reconciliation_status:reconciliation,overlap_external_line_id:overlap?.id||null,admin_approved:batch.status==='approved',raw_payload:row});}
      if(inserts.length){const ins=await service.from('mogul_royalty_records').upsert(inserts,{onConflict:'account_id,source_transaction_id'});if(ins.error)throw ins.error}
    }else{
      const row=rows[0],payload={batch_id:batch.id,account_id:accountId,overall_score:number(first(row,['overall_score','score'])),rating:first(row,['rating','band'])||null,open_issue_count:number(first(row,['open_issue_count','total_open_count','issues'])),estimated_revenue_at_risk:number(first(row,['estimated_revenue_at_risk','revenue_at_risk'])),last_audited_at:first(row,['last_audited_at','audit_date'])||null,next_scheduled_at:first(row,['next_scheduled_at','next_audit_date'])||null,approved:batch.status==='approved',raw_payload:row};
      const existing=await service.from('mogul_audit_snapshots').select('id').eq('batch_id',batch.id).maybeSingle();const result=existing.data?await service.from('mogul_audit_snapshots').update(payload).eq('id',existing.data.id):await service.from('mogul_audit_snapshots').insert(payload);if(result.error)throw result.error;matched=1;
    }
    const warnings=[];if(unmatched)warnings.push(`${unmatched} record(s) did not match a verified ODIIN artist.`);if(duplicates)warnings.push(`${duplicates} duplicate Mogul transaction(s) were ignored.`);if(overlaps)warnings.push(`${overlaps} master royalty row(s) overlap Labelcaster and will not be counted twice.`);
    const upd=await service.from('mogul_import_batches').update({row_count:rows.length,matched_count:matched,unmatched_count:unmatched,duplicate_count:duplicates,overlap_count:overlaps,warnings,updated_at:new Date().toISOString()}).eq('id',batch.id).select('*').single();if(upd.error)throw upd.error;
    return json({batch:upd.data,warnings,reprocessed:action==='reprocess',detectedType:effectiveType});
  }catch(error){return json({error:error instanceof Error?error.message:'Mogul import failed.'},400)}
});
