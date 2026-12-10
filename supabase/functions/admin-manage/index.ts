import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json'};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const check=(r:any)=>{if(r.error)throw new Error(r.error.message);return r.data;};
const pick=(body:any,keys:string[])=>Object.fromEntries(keys.filter(k=>k in body).map(k=>[k,body[k]]));
const profileKeys=['artist_name','legal_name','phone','territory','pro_name','ipi_cae','bio','genres','city','state_region','booking_email','website_url','social_links','is_published'];
const html=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]!));
const base64=(value:string)=>{const bytes=new TextEncoder().encode(value);let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary)};
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  const token=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'');
  if(!token)return reply({error:'Sign in as an administrator'},401);
  const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await admin.auth.getUser(token);const actor=auth.data.user;
  if(auth.error||!actor)return reply({error:'Your session expired. Sign in again.'},401);
  if(actor.app_metadata?.role!=='admin')return reply({error:'Administrator access required'},403);
  const b=await req.json(),action=String(b.action||'');
  const audit=async(type:string,id:string,data:any)=>check(await admin.from('audit_log').insert({actor_id:actor.id,action:type,entity_type:'admin',entity_id:id,after_data:data}));
  const cleanup=async()=>{
   const rows=check(await admin.from('admin_file_deletions').select('*').eq('status','purge_requested').not('retain_until','is',null).lte('retain_until',new Date().toISOString()).limit(1000))||[];let pending=0;
   for(const row of rows){const r=await admin.storage.from(row.bucket_id).remove([row.object_path]);if(r.error){pending++;continue;}check(await admin.from('admin_file_deletions').delete().eq('id',row.id));}
   const count=await admin.from('admin_file_deletions').select('id',{head:true,count:'exact'}).eq('status','purge_requested');check(count);return count.count||pending;
  };
  if(action==='accounts'){
   let users:any[]=[];for(let page=1;;page++){
    const r=check(await admin.auth.admin.listUsers({page,perPage:100}));users.push(...r.users);if(r.users.length<100)break;
   }
   const profiles:any[]=[];for(let i=0;i<users.length;i+=100){const ids=users.slice(i,i+100).map(u=>u.id);profiles.push(...(check(await admin.from('artist_profiles').select('*').in('id',ids))||[]));}
   return reply({users:users.map(u=>({id:u.id,email:u.email,role:u.app_metadata?.role||'artist',last_sign_in_at:u.last_sign_in_at,email_confirmed_at:u.email_confirmed_at,profile:profiles.find(p=>p.id===u.id)||null}))});
  }
  if(action==='catalog'){
   const tables=['releases','recordings','assets','agreements','artist_contract_overrides','release_approval_notifications','epks','epk_drafts','artist_chat_messages','global_playlists','global_playlist_tracks','content_archive'];const result:any={};
   for(const table of tables){result[table]=[];for(let offset=0;;offset+=500){let q=admin.from(table).select('*').order(table==='epk_drafts'?'artist_id':'id').range(offset,offset+499);if(table==='recordings')q=q.is('archived_at',null);const rows=check(await q)||[];result[table].push(...rows);if(rows.length<500)break;}}
   return reply(result);
  }
  if(action==='cleanup')return reply({pending:await cleanup()});
  if(action==='playlist_create'){
   const name=String(b.name||'').trim();if(!name||name.length>120)throw new Error('Enter a playlist name (maximum 120 characters).');
   const data=check(await admin.from('global_playlists').insert({name,is_public:false,created_by:actor.id}).select().single());await audit(action,data.id,{name});return reply(data);
  }
  if(!uuid(b.id))return reply({error:'Choose a valid account or item'},400);
  const id=b.id;
  if(action==='profile_save'||action==='tier_save'){
   const target=check(await admin.auth.admin.getUserById(id)).user;
   if(target.app_metadata?.role==='admin'&&action==='tier_save')throw new Error('Administrator access cannot be changed here.');
   let patch:any;
   if(action==='profile_save'){
    patch=pick(b.values||{},profileKeys);
    if(!String(patch.artist_name||'').trim()||String(patch.artist_name).length>120)throw new Error('Artist name is required (maximum 120 characters).');
    if(patch.website_url&&!/^https?:\/\//i.test(patch.website_url))throw new Error('Website must start with https:// or http://');
   }else{
    if(!['free','studio','radio','pro'].includes(b.tier)||!['active','pending','suspended','banned'].includes(b.status))throw new Error('Choose a valid tier and account status.');
    const expiresAt=b.expiresAt?new Date(String(b.expiresAt)):null;
    if(expiresAt&&Number.isNaN(expiresAt.getTime()))throw new Error('Choose a valid benefit expiration date.');
    patch={tier:b.tier,account_status:b.status,subscription_status:b.tier==='free'?'inactive':'active',subscription_price_cents:({free:0,studio:1399,radio:1999,pro:3499} as any)[b.tier],subscription_current_period_end:expiresAt?.toISOString()||null,entitlement_source:'admin',entitlement_updated_by:actor.id};
   }
   const existing=check(await admin.from('artist_profiles').select('id').eq('id',id).maybeSingle());
   const result=existing?await admin.from('artist_profiles').update({...patch,updated_at:new Date().toISOString()}).eq('id',id).select().single():await admin.from('artist_profiles').insert({id,artist_name:target.user_metadata?.artist_name||'Artist',...patch}).select().single();
   const saved=check(result);
   if(action==='tier_save'){
    check(await admin.from('artist_subscriptions').upsert({artist_id:id,tier:b.tier,price_cents:patch.subscription_price_cents,status:b.tier==='free'?'canceled':'active',provider:'admin',current_period_start:new Date().toISOString(),current_period_end:patch.subscription_current_period_end,updated_at:new Date().toISOString()},{onConflict:'artist_id'}));
    if(b.status==='suspended'||b.status==='banned')check(await admin.auth.admin.updateUserById(id,{ban_duration:'876000h'}));
    else check(await admin.auth.admin.updateUserById(id,{ban_duration:'none'}));
   }
   await audit(action,id,patch);return reply(saved);
  }
  if(action==='delete_account'){
   const target=check(await admin.auth.admin.getUserById(id)).user;
   if(id===actor.id||target.app_metadata?.role==='admin')throw new Error('Administrator accounts cannot be deleted here.');
   if(b.confirm!==target.email)throw new Error('Enter the account email to confirm deletion.');
   check(await admin.rpc('admin_catalog_action',{actor:actor.id,operation:'prepare_account_delete',target:id,payload:{}}));
   check(await admin.auth.admin.updateUserById(id,{ban_duration:'876000h'}));
   check(await admin.auth.admin.deleteUser(id));await audit(action,id,{deleted:true,content_archived:true});return reply({ok:true,archived:true});
  }
  if(action==='account_delete_status'){
   const target=check(await admin.auth.admin.getUserById(id)).user;
   if(id===actor.id||target.app_metadata?.role==='admin')return reply({can_delete:false,can_close:false,blockers:['Administrator accounts cannot be deleted here.']});
   const checks=await Promise.all([
    admin.from('ledger_entries').select('id',{head:true,count:'exact'}).eq('artist_id',id),
    admin.from('payout_requests').select('id',{head:true,count:'exact'}).eq('artist_id',id),
    admin.from('payouts').select('id',{head:true,count:'exact'}).eq('artist_id',id),
    admin.from('royalty_statements').select('id',{head:true,count:'exact'}).eq('artist_id',id),
    admin.from('external_statements').select('id',{head:true,count:'exact'}).eq('artist_id',id),
    admin.from('registration_cases').select('id',{head:true,count:'exact'}).eq('created_by',id),
    admin.from('recovery_cases').select('id',{head:true,count:'exact'}).eq('created_by',id),
    admin.from('royalty_searches').select('id',{head:true,count:'exact'}).eq('created_by',id),
    admin.from('integration_jobs').select('id',{head:true,count:'exact'}).eq('requested_by',id)
   ]);
   checks.forEach(check);
   const labels=['ledger entries','payout requests','payouts','royalty statements','external statements','registration cases created by this account','recovery cases created by this account','royalty searches created by this account','integration jobs requested by this account'];
   const blockers=checks.map((result,index)=>({label:labels[index],count:result.count||0})).filter(item=>item.count>0);
   return reply({can_delete:blockers.length===0,can_close:true,email:target.email,blockers});
  }
  if(action==='close_account'){
   const target=check(await admin.auth.admin.getUserById(id)).user;
   if(id===actor.id||target.app_metadata?.role==='admin')throw new Error('Administrator accounts cannot be closed here.');
   if(b.confirm!==target.email)throw new Error('Enter the account email to confirm closure.');
   check(await admin.from('artist_profiles').update({account_status:'banned',is_published:false,updated_at:new Date().toISOString()}).eq('id',id));
   check(await admin.auth.admin.updateUserById(id,{ban_duration:'876000h',app_metadata:{...(target.app_metadata||{}),account_closed:true}}));
   await audit(action,id,{closed:true,financial_and_registration_history_retained:true});
   return reply({ok:true,closed:true});
  }
  if(action==='contract_override'){
   const path=String(b.values?.object_path||''),name=String(b.values?.original_name||'').trim();
   const distributionFee=Number(b.values?.distribution_fee_percent),publishingFee=Number(b.values?.publishing_admin_fee_percent);
   if(!path.startsWith(id+'/contracts/')||path.includes('..')||!name)throw new Error('Upload a valid artist agreement document.');
   if(!Number.isFinite(distributionFee)||distributionFee<0||distributionFee>100||!Number.isFinite(publishingFee)||publishingFee<0||publishingFee>100)throw new Error('Fee percentages must be between 0 and 100.');
   check(await admin.from('artist_profiles').select('id').eq('id',id).single());
   check(await admin.from('artist_contract_overrides').update({status:'superseded',updated_at:new Date().toISOString()}).eq('artist_id',id).eq('status','active'));
   const saved=check(await admin.from('artist_contract_overrides').insert({artist_id:id,status:'active',object_path:path,original_name:name,distribution_fee_percent:distributionFee,publishing_admin_fee_percent:publishingFee,terms_notes:String(b.values?.terms_notes||'').trim()||null,uploaded_by:actor.id}).select().single());
   await audit(action,id,{contract_id:saved.id,original_name:name,distribution_fee_percent:distributionFee,publishing_admin_fee_percent:publishingFee});return reply(saved);
  }
  if(action==='release_approve'){
   const release=check(await admin.from('releases').select('*').eq('id',id).single());
   if(release.is_sandbox)throw new Error('Sandbox releases cannot be approved for production delivery.');
   if(release.status==='approved')return reply({ok:true,email_status:'already_approved'});
   if(release.status!=='review')throw new Error('Only a release in review can be approved.');
   const track=check(await admin.from('release_tracks').select('recordings(id,isrc,musical_work_id)').eq('release_id',id).limit(1).single());const recording=track.recordings;
   if(!recording?.isrc)throw new Error('The release must have an ISRC before approval.');
   const agreement=check(await admin.from('agreements').select('*').eq('release_id',id).eq('status','accepted').maybeSingle());if(!agreement)throw new Error('A signed release agreement is required before approval.');
   const splits=check(await admin.from('rights_splits').select('right_type,share_basis_points').eq('musical_work_id',recording.musical_work_id));
   const writerTotal=(splits||[]).filter((s:any)=>s.right_type==='writer').reduce((n:number,s:any)=>n+Number(s.share_basis_points),0),publisherTotal=(splits||[]).filter((s:any)=>s.right_type==='publisher').reduce((n:number,s:any)=>n+Number(s.share_basis_points),0);
   if(writerTotal!==10000||publisherTotal!==10000)throw new Error('Writer and publishing splits must each total 100% before approval.');
   const target=check(await admin.auth.admin.getUserById(release.artist_id)).user;if(!target.email)throw new Error('The artist account has no approval email address.');
   check(await admin.from('releases').update({status:'approved',updated_at:new Date().toISOString()}).eq('id',id));
   check(await admin.from('distribution_jobs').update({status:'queued',error_message:null,updated_at:new Date().toISOString()}).eq('release_id',id).in('destination',['Mogul registration','Labelcaster']));
   const requiredRegistrations=[
    {agency:'Mogul',registration_type:'distribution'},
    {agency:release.affiliate||'PRO',registration_type:'performance'},
    {agency:'The MLC',registration_type:'mechanical'},
    {agency:'SoundExchange',registration_type:'sound_recording'}
   ];
   for(const item of requiredRegistrations){
    const existingCase=check(await admin.from('registration_cases').select('id').eq('artist_id',release.artist_id).eq('recording_id',recording.id).eq('agency',item.agency).maybeSingle());
    if(!existingCase)check(await admin.from('registration_cases').insert({artist_id:release.artist_id,recording_id:recording.id,musical_work_id:recording.musical_work_id,agency:item.agency,registration_type:item.registration_type,status:'ready',submission_payload:{release_id:id,isrc:recording.isrc},created_by:actor.id}));
   }
   const releaseDate=new Date(release.release_date+'T12:00:00Z').toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
   const publicSite=(Deno.env.get('ODIIN_PUBLIC_SITE_URL')||'').replace(/\/+$/,'');
   const siteLine=publicSite||'ODIIN DISTRO artist portal';
   const message=`Congratulations! Your release ${release.title} has been APPROVED to be released on ODIIN DISTRO on ${releaseDate}. Your ISRC CODE is ${recording.isrc}. Save this information for your records. Attached is a copy of your agreement. A copy will also be available for download in your artist profile. Your release will be worldwide, your publishing handled automatically and you retain all the rights to your masters as an independent artist! Your permission gives us the ability to get behind your music and help you grow! Thank you for entrusting your music to ODIIN DISTRIBUTION!\n\nAny questions or comments, reach out to the admin through the chat box or reply to this email.\n\nODIIN DISTRO\n${siteLine}\nOPEN DISTRIBUTION INDEPENDENT INDUSTRY NETWORK`;
   const subject=`ODIIN DISTRO approval — ${release.title}`;
   const existing=check(await admin.from('release_approval_notifications').select('id').eq('release_id',id).maybeSingle());
   const notification=existing?check(await admin.from('release_approval_notifications').update({recipient_email:target.email,subject,message_body:message,agreement_id:agreement.id,status:'queued',error_message:null}).eq('id',existing.id).select().single()):check(await admin.from('release_approval_notifications').insert({release_id:id,artist_id:release.artist_id,recipient_email:target.email,subject,message_body:message,agreement_id:agreement.id,status:'queued'}).select().single());
   const agreementDocument=`<!doctype html><html><head><meta charset="utf-8"><title>ODIIN Agreement — ${html(release.title)}</title></head><body><h1>ODIIN Music Distribution and Publishing Administration Agreement</h1><p><strong>Release:</strong> ${html(release.title)}<br><strong>Artist:</strong> ${html(release.primary_artist)}<br><strong>ISRC:</strong> ${html(recording.isrc)}</p><h2>Client</h2><pre>${html(JSON.stringify(agreement.client_details,null,2))}</pre><h2>Terms snapshot</h2><pre>${html(JSON.stringify(agreement.terms_snapshot,null,2))}</pre><p><strong>Distribution fee:</strong> ${agreement.distribution_fee_percent}%<br><strong>Publishing administration fee:</strong> ${agreement.publishing_admin_fee_percent}%</p><p>Electronically signed by <strong>${html(agreement.signature_name)}</strong> on ${html(agreement.signature_date)}.</p><p>ODIIN DISTRO · OPEN DISTRIBUTION INDEPENDENT INDUSTRY NETWORK</p></body></html>`;
   let emailStatus='pending_configuration';const apiKey=Deno.env.get('RESEND_API_KEY'),from=Deno.env.get('ODIIN_APPROVAL_FROM');
   if(apiKey&&from){
    const logo=publicSite?`<img src="${html(publicSite)}/assets/odiin-distro-logo.png" alt="ODIIN DISTRO" style="max-width:180px">`:'';
    const send=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from,to:[target.email],subject,text:message,html:`<div style="font-family:Arial;line-height:1.6;max-width:680px">${logo}<p>${message.split('\n').map(html).join('<br>')}</p></div>`,attachments:[{filename:`${release.title.replace(/[^a-z0-9_-]+/gi,'-')}-ODIIN-agreement.html`,content:base64(agreementDocument)}]})});
    const response=await send.json().catch(()=>({}));emailStatus=send.ok?'sent':'failed';check(await admin.from('release_approval_notifications').update({status:emailStatus,provider_message_id:response.id||null,error_message:send.ok?null:(response.message||`Email provider returned ${send.status}`),sent_at:send.ok?new Date().toISOString():null}).eq('id',notification.id));
   }else check(await admin.from('release_approval_notifications').update({status:'pending_configuration',error_message:'Configure RESEND_API_KEY and ODIIN_APPROVAL_FROM to send approval email.'}).eq('id',notification.id));
   await audit(action,id,{status:'approved',isrc:recording.isrc,email_status:emailStatus});return reply({ok:true,isrc:recording.isrc,email_status:emailStatus});
  }
  if(action==='release_deny'){
   const reason=String(b.reason||'').trim();if(!reason)throw new Error('A denial reason is required.');
   const release=check(await admin.from('releases').select('id,artist_id,status,title').eq('id',id).single());
   if(!['review','approved'].includes(release.status))throw new Error('Only a release in review or an approved release can be denied.');
   check(await admin.from('releases').update({status:'rejected',updated_at:new Date().toISOString()}).eq('id',id));
   check(await admin.from('distribution_jobs').update({status:'blocked',error_message:`Administrator denied release: ${reason}`,updated_at:new Date().toISOString()}).eq('release_id',id));
   check(await admin.from('registration_cases').update({status:'withdrawn',notes:`Release denied by ODIIN administrator: ${reason}`,updated_at:new Date().toISOString()}).eq('artist_id',release.artist_id).contains('submission_payload',{release_id:id}));
   await audit(action,id,{status:'rejected',reason,title:release.title});return reply({ok:true,status:'rejected'});
  }
  if(action==='release_clear'){
   const release=check(await admin.from('releases').select('*').eq('id',id).single());
   if(release.status!=='approved')throw new Error('The release must be approved before final clearance.');
   const jobs=check(await admin.from('distribution_jobs').select('destination,status,provider_reference,error_message').eq('release_id',id));
   const mogul=jobs.find((job:any)=>String(job.destination).toLowerCase().includes('mogul'));
   const labelcaster=jobs.find((job:any)=>String(job.destination).toLowerCase().includes('labelcaster'));
   const completed=['accepted','delivered','complete','live','registered'];
   if(!mogul?.provider_reference||!completed.includes(mogul.status))throw new Error('Attach the verified Mogul artist, ISRC and IPI match before clearing this release.');
   if(!labelcaster?.provider_reference||!completed.includes(labelcaster.status))throw new Error('Attach Labelcaster receipt and approval before clearing this release.');
   check(await admin.from('releases').update({status:'delivered',updated_at:new Date().toISOString()}).eq('id',id));
   const target=check(await admin.auth.admin.getUserById(release.artist_id)).user;
   const releaseDate=new Date(release.release_date+'T12:00:00Z').toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
   const subject=`ODIIN DISTRO release cleared — ${release.title}`;
   const message=`Your release ${release.title} has completed ODIIN administrator review. Mogul data has been matched by artist, ISRC and IPI, and Labelcaster receipt and approval have been attached. The release is ready for distribution on the assigned release date, ${releaseDate}. Mogul reference: ${mogul.provider_reference}. Labelcaster reference: ${labelcaster.provider_reference}.`;
   const existing=check(await admin.from('release_approval_notifications').select('id').eq('release_id',id).maybeSingle());
   const saved=existing?check(await admin.from('release_approval_notifications').update({recipient_email:target.email,subject,message_body:message,status:'queued',error_message:null,sent_at:null}).eq('id',existing.id).select().single()):check(await admin.from('release_approval_notifications').insert({release_id:id,artist_id:release.artist_id,recipient_email:target.email,subject,message_body:message,status:'queued'}).select().single());
   let notificationStatus='pending_configuration';const apiKey=Deno.env.get('RESEND_API_KEY'),from=Deno.env.get('ODIIN_APPROVAL_FROM');
   if(apiKey&&from){
    const send=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from,to:[target.email],subject,text:message})});
    const response=await send.json().catch(()=>({}));notificationStatus=send.ok?'sent':'failed';check(await admin.from('release_approval_notifications').update({status:notificationStatus,provider_message_id:response.id||null,error_message:send.ok?null:(response.message||`Email provider returned ${send.status}`),sent_at:send.ok?new Date().toISOString():null}).eq('id',saved.id));
   }else check(await admin.from('release_approval_notifications').update({status:'pending_configuration',error_message:'The in-app release update is active. Configure email delivery to send the same notice by email.'}).eq('id',saved.id));
   await audit(action,id,{status:'delivered',release_date:release.release_date,mogul_reference:mogul.provider_reference,labelcaster_reference:labelcaster.provider_reference,notification_status:notificationStatus});
   return reply({ok:true,status:'delivered',notification_status:notificationStatus});
  }
  if(action==='release_delete_permanent'){
   const release=check(await admin.from('releases').select('id,title,artist_id').eq('id',id).single());
   const expected=`PERMANENTLY DELETE ${release.title}`;
   if(b.confirm!==expected)throw new Error(`Type ${expected} to confirm permanent deletion.`);
   const [assets,agreements]=await Promise.all([
    admin.from('assets').select('bucket_id,object_path').eq('release_id',id),
    admin.from('agreements').select('document_path').eq('release_id',id)
   ]);
   const releaseAssets=check(assets)||[],releaseAgreements=check(agreements)||[];
   const files=new Map<string,Set<string>>();
   for(const file of releaseAssets){if(!file.bucket_id||!file.object_path)continue;if(!files.has(file.bucket_id))files.set(file.bucket_id,new Set());files.get(file.bucket_id)!.add(file.object_path)}
   for(const agreement of releaseAgreements){const path=String(agreement.document_path||'');if(!path||path.includes('://')||path.includes('..'))continue;if(!files.has('artist-documents'))files.set('artist-documents',new Set());files.get('artist-documents')!.add(path)}
   for(const [bucket,paths] of files){const removed=await admin.storage.from(bucket).remove([...paths]);if(removed.error)throw new Error(`The release was not deleted because ${bucket} storage could not be cleared: ${removed.error.message}`)}
   check(await admin.from('releases').delete().eq('id',id).select('id').single());
   await audit(action,id,{title:release.title,artist_id:release.artist_id,files_removed:[...files.values()].reduce((n,paths)=>n+paths.size,0),royalty_records_retained:true});
   return reply({ok:true,permanently_deleted:true});
  }
  if(action==='delete_asset'){
   if(b.confirm!=='DELETE')throw new Error('Type DELETE to confirm.');
   const asset=check(await admin.from('assets').select('*').eq('id',id).single());
   check(await admin.from('admin_file_deletions').upsert({bucket_id:asset.bucket_id,object_path:asset.object_path,status:'archived',retain_until:null},{onConflict:'bucket_id,object_path'}));
   if(asset.bucket_id==='release-audio')check(await admin.from('recordings').update({master_path:null}).eq('id',asset.recording_id));
   if(asset.bucket_id==='release-artwork')check(await admin.from('releases').update({artwork_path:null}).eq('id',asset.release_id).eq('artwork_path',asset.object_path));
   check(await admin.from('assets').delete().eq('id',id).select('id').single());
   await audit(action,id,{bucket:asset.bucket_id,path:asset.object_path,playlist_membership_retained:true});
   return reply({ok:true,archived:true,playlist_membership_retained:true});
  }
  if(action==='recording_fix'){
   const values=b.values||{};
   if(!uuid(values.owner_artist_id))throw new Error('Choose the artist who owns this song.');
   if(!String(values.title||'').trim()||!String(values.primary_artist||'').trim())throw new Error('Song title and recording artist are required.');
   check(await admin.from('artist_profiles').select('id').eq('id',values.owner_artist_id).single());
   const patch={owner_artist_id:values.owner_artist_id,title:String(values.title).trim(),primary_artist:String(values.primary_artist).trim(),isrc:String(values.isrc||'').trim().toUpperCase().replace(/[\s-]/g,'')||null,genre:String(values.genre||'').trim()||null,language:String(values.language||'').trim()||null,explicit:Boolean(values.explicit)};
   const saved=check(await admin.from('recordings').update(patch).eq('id',id).select().single());
   check(await admin.from('global_playlist_tracks').update({artist_id:patch.owner_artist_id}).eq('recording_id',id));
   check(await admin.from('registration_cases').update({artist_id:patch.owner_artist_id,updated_at:new Date().toISOString()}).eq('recording_id',id));
   await audit(action,id,patch);return reply(saved);
  }
  if(action==='registration_fix'){
   const values=b.values||{};
   if(!uuid(values.artist_id))throw new Error('Choose an artist.');
   if(values.recording_id&&!uuid(values.recording_id))throw new Error('Choose a valid song.');
   if(!String(values.agency||'').trim())throw new Error('Agency or platform is required.');
   const recording=values.recording_id?check(await admin.from('recordings').select('id,musical_work_id').eq('id',values.recording_id).single()):null;
   const patch={artist_id:values.artist_id,recording_id:values.recording_id||null,musical_work_id:recording?.musical_work_id||null,agency:String(values.agency).trim(),registration_type:String(values.registration_type||'distribution'),status:String(values.status||'information_needed'),external_reference:String(values.external_reference||'').trim()||null,missing_fields:Array.isArray(values.missing_fields)?values.missing_fields:[],notes:String(values.notes||'').trim()||null,updated_at:new Date().toISOString()};
   const saved=check(await admin.from('registration_cases').update(patch).eq('id',id).select().single());
   await audit(action,id,patch);return reply(saved);
  }
  if(action==='archive_restore_playlist_track'){
   const archived=check(await admin.from('content_archive').select('*').eq('id',id).eq('content_type','global_playlist_tracks').single());
   const row=archived.record_snapshot||{};
   if(!uuid(row.playlist_id)||!uuid(row.recording_id)||!uuid(row.artist_id))throw new Error('This archived playlist record is incomplete.');
   check(await admin.from('global_playlists').select('id').eq('id',row.playlist_id).single());
   check(await admin.from('recordings').select('id').eq('id',row.recording_id).single());
   const saved=check(await admin.from('global_playlist_tracks').upsert({id:row.id,playlist_id:row.playlist_id,recording_id:row.recording_id,artist_id:row.artist_id,position:Number(row.position)||0,added_by:row.added_by||null,created_at:row.created_at||new Date().toISOString(),play_count:Number(row.play_count)||0,artwork_bucket:row.artwork_bucket||null,artwork_path:row.artwork_path||null,is_recommended:row.is_recommended!==false,vote_fye_count:Number(row.vote_fye_count)||0,vote_aiight_count:Number(row.vote_aiight_count)||0,vote_aint_it_count:Number(row.vote_aint_it_count)||0,vote_score:Number(row.vote_score)||0,ranked_position:row.ranked_position??null,ranked_at:row.ranked_at||null},{onConflict:'playlist_id,recording_id'}).select().single());
   check(await admin.from('content_archive').update({status:'restored',restored_at:new Date().toISOString()}).eq('id',id));
   await audit(action,saved.id,{archive_id:id,playlist_id:saved.playlist_id,recording_id:saved.recording_id,play_count:saved.play_count});return reply(saved);
  }
  if(['add_release','replace_asset','delete_release','delete_recording','delete_epk','delete_chat','playlist_order'].includes(action)){
   if(action.startsWith('delete_')&&b.confirm!=='DELETE')throw new Error('Type DELETE to confirm.');
   check(await admin.rpc('admin_catalog_action',{actor:actor.id,operation:action,target:id,payload:b.values||{}}));
   return reply({ok:true,pending:await cleanup()});
  }
  if(action==='playlist_delete'){
   if(b.confirm!=='DELETE')throw new Error('Type DELETE to confirm.');
   const data=check(await admin.from('global_playlists').delete().eq('id',id).select().single());await audit(action,id,{name:data.name});return reply({ok:true});
  }
  if(action==='playlist_save'){
   if(!String(b.values?.name||'').trim())throw new Error('Playlist name is required.');
   const data=check(await admin.from('global_playlists').update(pick(b.values,['name','is_public'])).eq('id',id).select().single());await audit(action,id,b.values);return reply(data);
  }
  if(action==='playlist_remove'){
   check(await admin.from('global_playlist_tracks').delete().eq('id',id).select().single());await audit(action,id,{removed:true});return reply({ok:true});
  }
  if(action==='playlist_artwork_attach'){
   const path=String(b.path||'');
   if(!path.startsWith(id+'/')||path.includes('..')||!/^[-a-zA-Z0-9_/.]+$/.test(path))throw new Error('Invalid playlist artwork path.');
   const previous=check(await admin.from('global_playlist_tracks').select('artwork_bucket,artwork_path').eq('id',id).single());
   check(await admin.from('global_playlist_tracks').update({artwork_bucket:'playlist-artwork',artwork_path:path}).eq('id',id).select('id').single());
   if(previous.artwork_bucket==='playlist-artwork'&&previous.artwork_path&&previous.artwork_path!==path){
    const archived=check(await admin.from('content_archive').insert({content_type:'playlist_artwork',owner_artist_id:null,deleted_by:actor.id,delete_operation:'replace_playlist_artwork',record_snapshot:{playlist_track_id:id,artwork_bucket:previous.artwork_bucket,artwork_path:previous.artwork_path},file_manifest:[{bucket:previous.artwork_bucket,path:previous.artwork_path}]}).select('id').single());
    check(await admin.from('admin_file_deletions').upsert({bucket_id:previous.artwork_bucket,object_path:previous.artwork_path,archive_id:archived.id,status:'archived',retain_until:null},{onConflict:'bucket_id,object_path'}));
   }
   await audit(action,id,{artwork_path:path});return reply({ok:true});
  }
  if(action==='playlist_add'){
   if(!uuid(b.recordingId))throw new Error('Choose a recording.');
   const recording=check(await admin.from('recordings').select('id,owner_artist_id,master_path').eq('id',b.recordingId).is('archived_at',null).single());
   if(!recording.master_path)throw new Error('Upload an audio master before adding this song.');
   const last=check(await admin.from('global_playlist_tracks').select('position').eq('playlist_id',id).order('position',{ascending:false}).limit(1));
   const data=check(await admin.from('global_playlist_tracks').insert({playlist_id:id,recording_id:recording.id,artist_id:recording.owner_artist_id,position:(last?.[0]?.position??-1)+1,added_by:actor.id}).select().single());await audit(action,id,{recording_id:recording.id});return reply(data);
  }
  if(action==='content_save'){
   const configs:any={releases:['title','primary_artist','release_type','release_date','upc','label_name'],recordings:['title','primary_artist','isrc','genre','language','explicit'],artist_chat_messages:['body'],epk_drafts:['content']};
   const keys=configs[b.table];if(!keys)throw new Error('Unsupported content section.');const patch=pick(b.values||{},keys);
   if('title' in patch&&!String(patch.title).trim())throw new Error('Title is required.');
   const data=b.table==='epk_drafts'?check(await admin.from(b.table).upsert({artist_id:id,...patch,updated_at:new Date().toISOString()}).select().single()):check(await admin.from(b.table).update(patch).eq('id',id).select().single());
   await audit(action,id,{table:b.table,...patch});return reply(data);
  }
  if(action==='file_read'){
   const asset=check(await admin.from('assets').select('*').eq('id',id).single());return reply(check(await admin.storage.from(asset.bucket_id).createSignedUrl(asset.object_path,300)));
  }
  if(action==='media_list'){
   const files:any[]=[];
   async function walk(bucket:string,path:string){for(let offset=0;;offset+=100){const rows=check(await admin.storage.from(bucket).list(path,{limit:100,offset,sortBy:{column:'name',order:'asc'}}))||[];for(const row of rows){const name=path+'/'+row.name;if(row.id)files.push({id:row.id,bucket,path:name,size:row.metadata?.size,mime:row.metadata?.mimetype});else await walk(bucket,name);}if(rows.length<100)break;}}
   for(const bucket of ['release-audio','release-artwork','artist-media','artist-documents','epk-files','artist-chat'])await walk(bucket,id);
   return reply({files});
  }
  if(['media_read','media_upload','media_delete','media_delete_permanent'].includes(action)){
   const buckets=['release-audio','release-artwork','artist-media','artist-documents','epk-files','artist-chat'];
   if(!buckets.includes(b.bucket)||typeof b.path!=='string'||!b.path.startsWith(id+'/')||b.path.includes('..'))throw new Error('Invalid artist file path.');
   if(action==='media_read')return reply(check(await admin.storage.from(b.bucket).createSignedUrl(b.path,300)));
   if(action==='media_upload'){
    check(await admin.from('artist_profiles').select('id').eq('id',id).single());
    return reply(check(await admin.storage.from(b.bucket).createSignedUploadUrl(b.path,{upsert:true})));
   }
   const permanent=action==='media_delete_permanent';
   if(b.confirm!==(permanent?'PERMANENTLY DELETE':'DELETE'))throw new Error(`Type ${permanent?'PERMANENTLY DELETE':'DELETE'} to confirm.`);
   const archived=check(await admin.from('content_archive').insert({content_type:'storage_object',owner_artist_id:id,deleted_by:actor.id,delete_operation:'media_delete',record_snapshot:{bucket_id:b.bucket,object_path:b.path},file_manifest:[{bucket:b.bucket,path:b.path}]}).select('id').single());
   check(await admin.from('admin_file_deletions').upsert({bucket_id:b.bucket,object_path:b.path,archive_id:archived.id,status:'archived',retain_until:null},{onConflict:'bucket_id,object_path'}));
   const linked=check(await admin.from('assets').select('id').eq('bucket_id',b.bucket).eq('object_path',b.path));
   for(const linkedAsset of linked||[]){
    const asset=check(await admin.from('assets').select('*').eq('id',linkedAsset.id).single());
    if(asset.bucket_id==='release-audio')check(await admin.from('recordings').update({master_path:null}).eq('id',asset.recording_id));
    if(asset.bucket_id==='release-artwork')check(await admin.from('releases').update({artwork_path:null}).eq('id',asset.release_id).eq('artwork_path',asset.object_path));
    check(await admin.from('assets').delete().eq('id',linkedAsset.id));
   }
   // Remove live references. The object itself stays retained in the deletion archive.
   if(b.bucket==='artist-media'){
    for(const col of ['avatar_path','banner_path'])check(await admin.from('artist_profiles').update({[col]:null}).eq('id',id).eq(col,b.path));
   }
   if(b.bucket==='epk-files')check(await admin.from('epks').delete().eq('artist_id',id).eq('object_path',b.path));
   if(b.bucket==='artist-chat')check(await admin.from('artist_chat_messages').update({attachment_path:null,attachment_bucket:null,attachment_name:null,attachment_mime:null,attachment_size:null}).eq('artist_id',id).eq('attachment_path',b.path));
   if(permanent){const removed=await admin.storage.from(b.bucket).remove([b.path]);if(removed.error)throw new Error(`The database record was removed, but storage deletion failed: ${removed.error.message}`);check(await admin.from('admin_file_deletions').delete().eq('bucket_id',b.bucket).eq('object_path',b.path));check(await admin.from('content_archive').update({status:'purged',purged_at:new Date().toISOString()}).eq('id',archived.id));}
   await audit(action,id,{bucket:b.bucket,path:b.path,archive_id:archived.id,permanent,playlist_membership_retained:true});return reply({ok:true,archived:!permanent,permanently_deleted:permanent,playlist_membership_retained:true});
  }
  if(action==='media_attach'){
   if(!['avatar_path','banner_path'].includes(b.field)||!String(b.path).startsWith(id+'/'))throw new Error('Invalid profile image.');
   check(await admin.from('artist_profiles').update({[b.field]:b.path}).eq('id',id));await audit(action,id,{field:b.field,path:b.path});return reply({ok:true});
  }
  return reply({error:'Unknown administration action'},400);
 }catch(error){return reply({error:error instanceof Error?error.message:'Administration request failed'},400);}
});
