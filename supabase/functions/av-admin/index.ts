import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const reply=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const check=(r:any)=>{if(r.error)throw r.error;return r.data};
async function hmac(secret:string,stamp:string,body:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${stamp}.${body}`)))].map(n=>n.toString(16).padStart(2,'0')).join('')}
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response('',{headers});
 if(request.method!=='POST')return reply({error:'POST required'},405);
 try{
  const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const token=request.headers.get('authorization')?.replace(/^Bearer\s+/i,'')||'';
  const actor=check(await db.auth.getUser(token)).user;
  if(!actor||actor.app_metadata?.role!=='admin')return reply({error:'Administrator required'},403);
  const b=await request.json();if(!uuid(b.titleId))return reply({error:'Invalid title'},400);
  const title=check(await db.from('av_titles').select('*').eq('id',b.titleId).single());
  const audit=async(action:string,data:unknown)=>{check(await db.from('audit_log').insert({actor_id:actor.id,action,entity_type:'av_title',entity_id:title.id,after_data:data}))};
  if(b.action==='qc'){
   if(!uuid(b.assetId)||!['passed','failed'].includes(b.status))return reply({error:'Invalid QC decision'},400);
   const asset=check(await db.from('av_assets').update({qc_status:b.status,qc_note:String(b.note||'').slice(0,1000)}).eq('id',b.assetId).eq('title_id',title.id).select().single());
   await audit('av_qc',{asset_id:asset.id,status:b.status});return reply({ok:true});
  }
  if(b.action==='review'){
   if(!['rights_review','technical_review','rejected','approved','takedown_requested'].includes(b.status))return reply({error:'Invalid review status'},400);
   const saved=check(await db.from('av_titles').update({status:b.status,review_note:String(b.note||'').slice(0,2000)}).eq('id',title.id).select().single());
   await audit('av_review',{status:saved.status});
   if(saved.status!=='takedown_requested')return reply({ok:true});
   // A review hold immediately sends the receiving app a revocation.
   title.status='takedown_requested';b.action='takedown';
  }
  if(!['deliver','takedown'].includes(b.action))return reply({error:'Invalid action'},400);
  if(b.action==='deliver'&&title.status!=='approved')return reply({error:'Signed agreement, rights and QC approval required'},409);
  if(b.action==='takedown'&&!['takedown_requested','taken_down'].includes(title.status))return reply({error:'Request a takedown first'},409);
  const target=Deno.env.get('ODIIN_STREAMING_AV_RECEIVER_URL')||'https://odiinstreaming.com/api/internal/distro-av';
  const secret=Deno.env.get('ODIIN_AV_SYNC_SECRET')||check(await db.rpc('av_internal_sync_secret'))||'';
  if(!/^https:\/\//.test(target)||!secret)return reply({error:'Internal delivery is not configured'},503);
  let mediaUrl='',mimeType='',byteSize=0;
  if(b.action==='deliver'){
   const agreement=check(await db.from('av_agreements').select('id').eq('title_id',title.id).eq('status','signed').limit(1));
   const assets=check(await db.from('av_assets').select('*').eq('title_id',title.id));
   const master=assets.find((a:any)=>a.kind==='master'&&a.qc_status==='passed');
   if(!agreement.length||!master||!assets.some((a:any)=>a.kind==='chain_of_title'&&a.qc_status==='passed'))return reply({error:'Agreement or QC is incomplete'},409);
   const signed=check(await db.storage.from('av-private').createSignedUrl(master.object_path,300));
   mediaUrl=signed.signedUrl;mimeType=master.mime_type;byteSize=Number(master.byte_size);
  }
  const user=check(await db.auth.admin.getUserById(title.creator_id)).user;
  if(!user?.email)return reply({error:'Creator identity unavailable'},409);
  const payload=JSON.stringify({action:b.action,titleId:title.id,creatorId:title.creator_id,creatorEmail:user.email,title:title.title,titleType:title.title_type,synopsis:title.synopsis,rightsStart:title.term_start,rightsEnd:title.term_end,territories:title.territories,mediaUrl,mimeType,byteSize});
  const stamp=String(Date.now());
  const response=await fetch(target,{method:'POST',headers:{'content-type':'application/json','x-odiin-timestamp':stamp,'x-odiin-signature':await hmac(secret,stamp,payload)},body:payload});
  const result=await response.json();
  if(!response.ok||!result.ok){await audit('av_delivery_failed',{action:b.action,error:result.error||response.status});return reply({error:result.error||'Streaming rejected delivery'},502)}
  check(await db.from('av_delivery').upsert({title_id:title.id,destination:'odiin-streaming',status:b.action==='deliver'?'live':'taken_down',external_id:result.eventId,attempt_count:1,error_message:'',updated_at:new Date().toISOString()},{onConflict:'title_id,destination'}));
  if(b.action==='takedown')check(await db.from('av_titles').update({status:'taken_down'}).eq('id',title.id));
  await audit('av_'+b.action,{external_id:result.eventId});return reply({ok:true,eventId:result.eventId});
 }catch(error){console.error(error);return reply({error:error instanceof Error?error.message:'Audiovisual action failed'},500)}
});
