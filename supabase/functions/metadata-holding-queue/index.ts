import { createClient } from 'npm:@supabase/supabase-js@2.116.0';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
const value=(input:unknown)=>String(input??'').trim();
const number=(input:unknown)=>{const n=Number(input);return Number.isFinite(n)?n:0};
const cleanCode=(input:unknown)=>value(input).toUpperCase().replace(/[\s-]/g,'');
const allowedMetadata=['title','recording_artist','release_title','release_label','release_date','country_of_recording','isrc','iswc','upc','pro_name','master_rights_owner','featured_artist_name','featured_artist_share','rightsholder_share'];

function validate(queue:any,splits:any[]){
  const missing:string[]=[];const errors:string[]=[];const rights=(queue.rights_types||[]).map((x:string)=>x.toUpperCase());
  const composition=Boolean(queue.source_composition_ids?.length)||rights.some((x:string)=>/MECHANICAL|PUBLIC_PERFORMANCE/.test(x));
  const neighboring=rights.some((x:string)=>x.startsWith('NEIGHBORING_RIGHTS'));
  const track=Boolean(queue.source_track_ids?.length)||neighboring;
  if(!value(queue.title))missing.push('Song title');
  if(!value(queue.recording_artist))missing.push('Recording artist');
  if(track&&!cleanCode(queue.isrc))missing.push('ISRC');
  if(track&&!value(queue.release_title))missing.push('Release title');
  if(track&&!value(queue.upc))missing.push('UPC');
  if(track&&!value(queue.release_date))missing.push('Release date');
  if(track&&!value(queue.release_label))missing.push('Release label');
  if(track&&!value(queue.master_rights_owner))missing.push('Master rights owner');
  if(neighboring&&!value(queue.featured_artist_name))missing.push('Featured artist');
  if(neighboring&&number(queue.featured_artist_share)<=0)missing.push('Featured artist share');
  if(neighboring&&number(queue.rightsholder_share)<=0)missing.push('Rightsholder share');
  if(composition){
    if(!value(queue.pro_name))missing.push('Primary PRO');
    if(!splits.length)missing.push('Writer and publisher splits');
    splits.forEach((split,index)=>{
      const row=index+1;
      if(!value(split.writer_name))missing.push(`Writer ${row} legal name`);
      if(!value(split.writer_ipi))missing.push(`Writer ${row} IPI`);
      if(!value(split.writer_pro))missing.push(`Writer ${row} PRO`);
      if(number(split.writer_share)<=0)missing.push(`Writer ${row} share`);
      if(number(split.publisher_share)>0){
        if(!value(split.publisher_name))missing.push(`Publisher ${row} name`);
        if(!value(split.publisher_ipi))missing.push(`Publisher ${row} IPI`);
        if(!value(split.publisher_pro))missing.push(`Publisher ${row} PRO`);
      }
      if(!split.split_approved)missing.push(`Writer ${row} split approval`);
    });
    const writerTotal=splits.reduce((sum,row)=>sum+number(row.writer_share),0);
    const publisherTotal=splits.reduce((sum,row)=>sum+number(row.publisher_share),0);
    if(Math.abs(writerTotal-100)>.005)errors.push(`Writer shares total ${writerTotal.toFixed(2)}%; they must total 100%.`);
    if(Math.abs(publisherTotal-100)>.005)errors.push(`Publisher shares total ${publisherTotal.toFixed(2)}%; they must total 100%.`);
  }
  if(queue.isrc&&!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(cleanCode(queue.isrc)))errors.push('ISRC must contain 12 valid characters.');
  return {missing:[...new Set(missing)],errors:[...new Set(errors)]};
}

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return json({error:'Method not allowed'},405);
  try{
    const authorization=req.headers.get('authorization')||'';
    if(!authorization.startsWith('Bearer '))return json({error:'Sign in required'},401);
    const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const userClient=createClient(url,anon,{global:{headers:{Authorization:authorization}}});
    const service=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const auth=await userClient.auth.getUser();const user=auth.data.user;
    if(auth.error||!user)return json({error:'Your session expired. Sign in again.'},401);
    const role=value(user.app_metadata?.role).toLowerCase(),isAdmin=role==='admin',isProcessor=isAdmin||role==='agent';
    const body=await req.json().catch(()=>({})),action=value(body.action||'list');
    const owned=async(id:string)=>{
      const found=await service.from('metadata_holding_queue').select('*').eq('id',id).single();
      if(found.error)throw new Error(found.error.message);
      if(!isAdmin&&found.data.artist_id!==user.id)throw new Error('You can edit only songs assigned to your artist account.');
      return found.data;
    };
    if(action==='list'){
      const rows=await userClient.from('metadata_holding_queue').select('*,artist_profiles(artist_name,legal_name,ipi_cae,pro_name),metadata_holding_queue_splits(*)').order('updated_at',{ascending:false});
      if(rows.error)throw new Error(rows.error.message);return json({queue:rows.data||[],role});
    }
    if(action==='assign'){
      if(!isAdmin)return json({error:'Administrator access required'},403);
      const id=value(body.id),artistId=value(body.artistId)||null;
      if(artistId){const profile=await service.from('artist_profiles').select('id').eq('id',artistId).single();if(profile.error)throw new Error('Choose a valid ODIIN artist.');}
      const result=await service.from('metadata_holding_queue').update({artist_id:artistId,updated_by:user.id,updated_at:new Date().toISOString()}).eq('id',id).select().single();
      if(result.error)throw new Error(result.error.message);return json({queue:result.data});
    }
    if(action==='save'){
      const id=value(body.id),current=await owned(id),metadata:any={};
      for(const key of allowedMetadata)if(Object.prototype.hasOwnProperty.call(body.metadata||{},key))metadata[key]=(body.metadata as any)[key]||null;
      metadata.isrc=metadata.isrc?cleanCode(metadata.isrc):null;metadata.iswc=metadata.iswc?cleanCode(metadata.iswc):null;metadata.upc=metadata.upc?value(metadata.upc):null;
      const splits=Array.isArray(body.splits)?body.splits.map((row:any,index:number)=>({queue_id:id,sort_order:index,writer_name:value(row.writer_name)||null,writer_ipi:value(row.writer_ipi)||null,writer_pro:value(row.writer_pro).toUpperCase()||null,writer_share:Math.max(0,Math.min(100,number(row.writer_share))),publisher_name:value(row.publisher_name)||null,publisher_ipi:value(row.publisher_ipi)||null,publisher_pro:value(row.publisher_pro).toUpperCase()||null,publisher_share:Math.max(0,Math.min(100,number(row.publisher_share))),split_approved:Boolean(row.split_approved)})):[];
      const candidate={...current,...metadata};const check=validate(candidate,splits),status=check.missing.length||check.errors.length?'needs_metadata':'ready_for_mogul';
      const saved=await service.from('metadata_holding_queue').update({...metadata,status,missing_fields:check.missing,validation_errors:check.errors,ready_at:status==='ready_for_mogul'?new Date().toISOString():null,processing_error:null,updated_by:user.id,updated_at:new Date().toISOString()}).eq('id',id).select().single();
      if(saved.error)throw new Error(saved.error.message);
      const removed=await service.from('metadata_holding_queue_splits').delete().eq('queue_id',id);if(removed.error)throw new Error(removed.error.message);
      if(splits.length){const inserted=await service.from('metadata_holding_queue_splits').insert(splits);if(inserted.error)throw new Error(inserted.error.message);}
      await service.from('audit_log').insert({actor_id:user.id,action:'metadata_queue_saved',entity_type:'metadata_holding_queue',entity_id:id,after_data:{status,missing_fields:check.missing,validation_errors:check.errors,split_count:splits.length}});
      return json({queue:saved.data,validation:check});
    }
    if(action==='request_processing'){
      if(!isProcessor)return json({error:'Administrator or processing-agent access required'},403);
      const current=await owned(value(body.id)),splits=await service.from('metadata_holding_queue_splits').select('*').eq('queue_id',current.id).order('sort_order');
      if(splits.error)throw new Error(splits.error.message);const check=validate(current,splits.data||[]);
      if(check.missing.length||check.errors.length)return json({error:'Complete every required field before Mogul processing.',validation:check},409);
      const processor=body.processor==='admin'?'admin':'agent';
      const saved=await service.from('metadata_holding_queue').update({status:'processing',processor,processing_started_at:new Date().toISOString(),processing_requested_by:user.id,processing_error:null,updated_at:new Date().toISOString()}).eq('id',current.id).select().single();
      if(saved.error)throw new Error(saved.error.message);return json({queue:saved.data});
    }
    if(action==='record_result'){
      if(!isProcessor)return json({error:'Administrator or processing-agent access required'},403);
      const current=await owned(value(body.id)),status=value(body.status);
      if(!['submitted','completed','blocked'].includes(status))return json({error:'Choose submitted, completed, or blocked.'},400);
      const reference=value(body.mogulReference)||null,error=value(body.processingError)||null,now=new Date().toISOString();
      if(['submitted','completed'].includes(status)&&!reference)return json({error:'Enter the Mogul confirmation or registration reference.'},400);
      const saved=await service.from('metadata_holding_queue').update({status,mogul_reference:reference,processing_error:error,submitted_at:['submitted','completed'].includes(status)?now:null,completed_at:status==='completed'?now:null,updated_by:user.id,updated_at:now}).eq('id',current.id).select().single();
      if(saved.error)throw new Error(saved.error.message);return json({queue:saved.data});
    }
    return json({error:'Unsupported action'},400);
  }catch(error){return json({error:error instanceof Error?error.message:'Metadata queue request failed.'},400)}
});
