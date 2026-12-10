import {createClient} from 'npm:@supabase/supabase-js@2.116.0';
import '../../../assets/release-readiness.js';
import '../../../assets/release-agreement-terms.js';
import {paperworkPdf} from './pdf.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json'};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{headers,status});
const check=(r:any)=>{if(r.error)throw new Error(r.error.message);return r.data;};
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  const auth=await db.auth.getUser((req.headers.get('authorization')||'').replace(/^Bearer\s+/i,''));
  const user=auth.data.user;if(auth.error||!user)return reply({error:'Sign in required'},401);
  const isAdmin=user.app_metadata?.role==='admin',body=await req.json();
  if(body.action==='submit_playlist')return reply(check(await db.rpc('odiin_submit_playlist',{payload:body.payload,p_artist:user.id})));
  if(body.action==='attach_correction')return reply({saved:check(await db.rpc('odiin_attach_correction',{p_artist:user.id,p_release:body.release_id,p_recording:body.recording_id||null,p_kind:body.kind,p_path:body.path}))===null});
  if(['approve_playlist','remove_playlist','authorize','record_delivery'].includes(body.action)){
    if(!isAdmin)return reply({error:'Administrator required'},403);
    return reply({status:check(await db.rpc('odiin_pipeline_action',{p_release:body.release_id,p_action:body.action,p_admin:user.id,p_reference:body.reference||null}))});
  }
  if(!['list','save_metadata','finalize','paperwork','archive_contract','check_metadata','sign_release'].includes(body.action))return reply({error:'Invalid workflow action'},400);
  let releasesQuery=db.from('releases').select('*').eq('is_sandbox',false).order('created_at',{ascending:false});
  if(!isAdmin)releasesQuery=releasesQuery.eq('artist_id',user.id);
  const releases=check(await releasesQuery)||[];
  const release=releases.find((r:any)=>r.id===body.release_id);
  const ids=releases.map((r:any)=>r.id);
  const [assets,tracks,agreements]=await Promise.all(['assets','release_tracks','agreements'].map(async table=>ids.length?check(await db.from(table).select('*').in('release_id',ids)):[]));
  const recordingIds=tracks.map((t:any)=>t.recording_id);
  let recordings=recordingIds.length?check(await db.from('recordings').select('*').in('id',recordingIds)):[];
  const workIds=recordings.map((r:any)=>r.musical_work_id).filter(Boolean);
  const splits=workIds.length?check(await db.from('rights_splits').select('*,rightsholders(*)').in('musical_work_id',workIds)):[];
  const data={assets,tracks,recordings,agreements,splits};
  const assess=(r:any)=>(globalThis as any).ODIINReleaseReadiness(r,data);
  if(body.action==='list'){
    const artistIds=[...new Set(releases.map((r:any)=>r.artist_id))];
    const overrides=artistIds.length?check(await db.from('artist_contract_overrides').select('*').in('artist_id',artistIds).eq('status','active').order('created_at',{ascending:false})):[];
    const signing=await Promise.all(overrides.map(async (o:any)=>({artist_id:o.artist_id,distribution_fee_percent:o.distribution_fee_percent,publishing_admin_fee_percent:o.publishing_admin_fee_percent,url:check(await db.storage.from('artist-documents').createSignedUrl(o.object_path,900)).signedUrl})));
    const workflows=ids.length?check(await db.from('odiin_submission_workflow').select('*').in('release_id',ids)):[];
    const events=ids.length?check(await db.from('odiin_workflow_events').select('*').in('release_id',ids).order('created_at',{ascending:false}).limit(100)):[];
    const jobs=ids.length?check(await db.from('distribution_jobs').select('*').in('release_id',ids)):[];
    return reply({releases:releases.map((r:any)=>{const readiness=assess(r),w=workflows.find((w:any)=>w.release_id===r.id);if(w?.destination==='release'&&w.missing_items.length&&readiness.ready){readiness.checks.push({label:w.missing_items.join('; '),passed:false});readiness.ready=false;readiness.percent=Math.floor(100*(readiness.checks.length-1)/readiness.checks.length)}return {...r,readiness};}),...data,signing,workflows,events,jobs});
  }
  if(!release)return reply({error:'Release not found or not authorized'},404);
  if(body.action==='check_metadata'){
    if(['draft','review'].includes(release.status))check(await db.rpc('allocate_original_release_isrc',{target_release:release.id}));
    const refreshed=recordingIds.length?check(await db.from('recordings').select('*').in('id',recordingIds)):[];
    const readiness=(globalThis as any).ODIINReleaseReadiness(release,{...data,recordings:refreshed});
    if(readiness.ready&&release.status==='draft')check(await db.from('releases').update({status:'review',updated_at:new Date().toISOString()}).eq('id',release.id).eq('status','draft'));
    return reply({ready:readiness.ready,readiness});
  }
  if(body.action==='save_metadata'){
    if(!['draft','review'].includes(release.status))return reply({error:'Approved releases cannot be changed in Fix Release'},409);
    const values=body.values||{};
    const keys=['title','primary_artist','release_type','release_date','label_name','master_rights_owner'];
    const patch:any={};
    for(const key of keys)if(key in values)patch[key]=String(values[key]||'').trim().slice(0,500)||null;
    if(patch.release_type&&!['Single','EP','Album'].includes(patch.release_type))return reply({error:'Choose Single, EP or Album'},400);
    // Codes must be legitimate provider/registrant supplied identifiers, never random generated barcodes.
    if(isAdmin&&values.upc){
      const upc=String(values.upc).replace(/\s/g,'');
      if(!/^\d{12,13}$/.test(upc))return reply({error:'Enter an authorized 12 or 13 digit UPC/EAN'},400);
      const digits=upc.split('').map(Number),last=digits.pop()!;
      if((10-digits.reverse().reduce((n:number,d:number,i:number)=>n+d*(i%2===0?3:1),0)%10)%10!==last)return reply({error:'UPC check digit is invalid'},400);
      const duplicate=check(await db.from('releases').select('id').eq('upc',upc).neq('id',release.id));
      if(duplicate?.length)return reply({error:'This UPC belongs to another release'},409);
      patch.upc=upc;
    }
    check(await db.from('releases').update({...patch,updated_at:new Date().toISOString()}).eq('id',release.id).in('status',['draft','review']));
    // Track titles and credits are release metadata, not registrations.
    for(const change of body.tracks||[]){
      if(!recordings.some((r:any)=>r.id===change.id&&tracks.some((t:any)=>t.release_id===release.id&&t.recording_id===r.id)))return reply({error:'Track is not part of this release'},403);
      const fields:any={};for(const key of ['title','primary_artist','genre','language'])if(key in change)fields[key]=String(change[key]||'').trim().slice(0,200);
      check(await db.from('recordings').update(fields).eq('id',change.id));
    }
    return reply({saved:true,next:'The agent recomputes readiness immediately. Missing identifiers remain visible; registrations and royalties are not approval gates.'});
  }
  let agreement=agreements.find((a:any)=>a.release_id===release.id&&a.status==='accepted');
  if(body.action==='sign_release'){
    if(user.id!==release.artist_id||body.confirm_signature!==true||!['draft','review'].includes(release.status))return reply({error:'Only the artist can confirm this signature before approval'},403);
    if(!agreement){
      const details=body.client_details||{},signature=String(body.signature_name||'').trim(),signedOn=String(body.signature_date||'');
      if(!signature||signature.length>200||!/^\d{4}-\d{2}-\d{2}$/.test(signedOn)||!Number.isFinite(Date.parse(signedOn))||signedOn>new Date().toISOString().slice(0,10))return reply({error:'Enter a signature and valid signing date'},400);
      for(const key of ['legal_name','stage_name','email','phone','address'])if(!String(details[key]||'').trim())return reply({error:'Complete '+key.replaceAll('_',' ')},400);
      const clientDetails:any={};for(const key of ['legal_name','stage_name','business_name','email','phone','address'])clientDetails[key]=String(details[key]||'').trim().slice(0,1000);
      const override=check(await db.from('artist_contract_overrides').select('*').eq('artist_id',user.id).eq('status','active').order('created_at',{ascending:false}).limit(1));
      const custom=override?.[0];
      const terms={agreement_title:'ODIIN Music Distribution and Publishing Administration Agreement',confirmed_terms_html:(globalThis as any).ODIINAgreementTerms,custom_override_controls:Boolean(custom),custom_document_path:custom?.object_path||null};
      agreement=check(await db.from('agreements').insert({artist_id:user.id,release_id:release.id,agreement_type:'music_distribution_and_publishing',version:'2026-10-10',status:'accepted',accepted_at:new Date().toISOString(),template_kind:custom?'custom':'standard',client_details:clientDetails,terms_snapshot:terms,signature_name:signature,signature_date:signedOn,distribution_fee_percent:custom?.distribution_fee_percent??10,publishing_admin_fee_percent:custom?.publishing_admin_fee_percent??10,custom_override_id:custom?.id||null}).select().single());
      agreements.push(agreement);
    }
    body.action='finalize';
  }
  if(!agreement)return reply({error:'A signed agreement is required'},409);
  if(body.action==='finalize'||body.action==='archive_contract'){
    if(body.action==='finalize'&&(body.confirm_signature!==true||user.id!==release.artist_id))return reply({error:'The artist must explicitly confirm the signature'},403);
    if(body.action==='archive_contract'&&!isAdmin)return reply({error:'Administrator access required'},403);
    if(!agreement.signature_name||!agreement.signature_date||!agreement.accepted_at)return reply({error:'The stored signature is incomplete'},409);
    if(['draft','review'].includes(release.status))check(await db.rpc('allocate_original_release_isrc',{target_release:release.id}));
    const path=release.artist_id+'/releases/'+release.id+'/signed-'+agreement.id+'.pdf';
    recordings=recordingIds.length?check(await db.from('recordings').select('*').in('id',recordingIds)):[];
    if(agreement.document_path!==path){
      const packet={archived_at:new Date().toISOString(),acceptance_source:body.action==='finalize'?'Artist confirmed signature and submitted release':'Archive of previously recorded artist acceptance',agreement,release,tracks:recordings.filter((r:any)=>tracks.some((t:any)=>t.release_id===release.id&&t.recording_id===r.id)),splits:splits.filter((s:any)=>recordings.some((r:any)=>r.musical_work_id===s.musical_work_id&&tracks.some((t:any)=>t.release_id===release.id&&t.recording_id===r.id))),assets:assets.filter((a:any)=>a.release_id===release.id)};
      const pdf=await paperworkPdf(packet);
      const uploaded=await db.storage.from('artist-documents').upload(path,pdf,{contentType:'application/pdf',upsert:false});
      if(uploaded.error&&!/already exists|duplicate/i.test(uploaded.error.message))throw uploaded.error;
      check(await db.from('agreements').update({document_path:path}).eq('id',agreement.id));
      agreement.document_path=path;
    }
    return reply({saved:true,agreement_id:agreement.id,readiness:assess(release)});
  }
  const document=agreement.document_path?check(await db.storage.from('artist-documents').createSignedUrl(agreement.document_path,900,{download:true})):null;
  const custom=agreement.terms_snapshot?.custom_document_path;
  const customUrl=custom?check(await db.storage.from('artist-documents').createSignedUrl(custom,900,{download:true})).signedUrl:null;
  return reply({release,agreement,tracks:recordings.filter((r:any)=>tracks.some((t:any)=>t.release_id===release.id&&t.recording_id===r.id)),splits:splits.filter((s:any)=>recordings.some((r:any)=>r.musical_work_id===s.musical_work_id&&tracks.some((t:any)=>t.release_id===release.id&&t.recording_id===r.id))),download_url:document?.signedUrl,custom_url:customUrl});
 }catch(error){return reply({error:error instanceof Error?error.message:'Release workflow failed'},400);}
});
