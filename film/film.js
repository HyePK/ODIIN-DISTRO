const client=window.supabase.createClient('https://fsrqudfcobgcdygjxuhs.supabase.co','sb_publishable_xydrKYLhk-zaIOhNsIP8Qw_ceKODzhQ');
const $=id=>document.getElementById(id);
const html=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let user=null;
const list=value=>value.split(',').map(x=>x.trim()).filter(Boolean);
const showError=(id,error)=>{$(id).textContent=error?.message||String(error);$(id).className='error'};
async function refresh(){
 const {data:{user:current}}=await client.auth.getUser();user=current;
 $('authCard').hidden=!!user;$('workspace').hidden=!user;if(!user)return;
 $('identity').textContent=user.email;
 const result=await client.from('av_titles').select('*,av_assets(id,kind,qc_status),av_delivery(status,external_id),av_agreements(status,template_version)').order('created_at',{ascending:false});
 if(result.error)return showError('titles',result.error);
 $('titles').innerHTML=result.data.length?result.data.filter(t=>t.creator_id===user.id).map(renderTitle).join(''):'<p class="muted">No titles yet.</p>';
 const usage=await client.rpc('av_creator_usage_report');
 $('usage').textContent=usage.error?'Usage report is unavailable until the audiovisual schema is installed.':usage.data?.length?usage.data.map(r=>`${result.data.find(t=>t.id===r.title_id)?.title||'Title'}: ${r.qualified_views} qualified views · $${(Number(r.gross_reported_cents)/100).toFixed(2)} gross reported · $${(Number(r.creator_reported_cents)/100).toFixed(2)} creator reported`).join('\n'):'No reported views.';
 const admin=user.app_metadata?.role==='admin';$('adminSection').hidden=!admin;
 if(admin){$('adminTitles').innerHTML=result.data.filter(t=>t.status!=='draft').map(t=>`<article><strong>${html(t.title)}</strong> · ${html(t.status)} · ${html(t.creator_id)}<p>${html(t.review_note)}</p>${(t.av_assets||[]).map(a=>`<p>${html(a.kind)} · ${html(a.qc_status)} <button data-qc="${html(t.id)}" data-asset="${html(a.id)}" data-status="passed">Pass QC</button> <button data-qc="${html(t.id)}" data-asset="${html(a.id)}" data-status="failed">Fail QC</button></p>`).join('')}<button data-review="${html(t.id)}" data-status="rights_review">Hold for rights review</button> <button data-review="${html(t.id)}" data-status="technical_review">Hold for QC</button> <button data-review="${html(t.id)}" data-status="rejected">Reject</button> <button data-review="${html(t.id)}" data-status="approved">Approve if signed</button> <button data-review="${html(t.id)}" data-status="takedown_requested">Request takedown</button> <button data-dispatch="${html(t.id)}" data-action="deliver">Deliver to Streaming</button> <button data-dispatch="${html(t.id)}" data-action="takedown">Enforce takedown</button></article>`).join('')||'<p>No submitted titles.</p>';document.querySelectorAll('[data-review],[data-qc],[data-dispatch]').forEach(b=>b.onclick=async()=>{const action=b.dataset.qc?'qc':b.dataset.dispatch?b.dataset.action:'review';const body={action,titleId:b.dataset.qc||b.dataset.review||b.dataset.dispatch,status:b.dataset.status,assetId:b.dataset.asset,note:action==='review'?'Administrator review required':''};const {data,error}=await client.functions.invoke('av-admin',{body});if(error||data?.error)alert(data?.error||error.message);else refresh()})}
 document.querySelectorAll('[data-upload]').forEach(input=>input.onchange=()=>upload(input));
 document.querySelectorAll('[data-submit]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await client.from('av_titles').update({status:'submitted'}).eq('id',button.dataset.submit);if(result.error)alert(result.error.message);await refresh()});
}
function renderTitle(t){
 const kinds=['master','artwork','metadata','chain_of_title','music_clearance','caption','trailer'];
 const files=(t.av_assets||[]).map(a=>`${html(a.kind)} (${html(a.qc_status)})`).join(', ')||'No files uploaded';
 return `<article><h3>${html(t.title)}</h3><p>${html(t.title_type)} · <span class="status">${html(t.status)}</span></p><p class="muted">Files: ${files}<br>Agreement: ${html(t.av_agreements?.[0]?.status||'Awaiting approved template')} · Streaming: ${html(t.av_delivery?.[0]?.status||'Not delivered')}</p>${t.status==='draft'?`<div class="actions"><label>Private asset <select id="kind-${html(t.id)}">${kinds.map(k=>`<option>${k}</option>`).join('')}</select><input type="file" data-upload="${html(t.id)}" accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp,application/pdf,text/vtt,application/json"></label><button type="button" data-submit="${html(t.id)}">Submit for review</button></div>`:''}</article>`;
}
async function upload(input){
 const file=input.files?.[0],titleId=input.dataset.upload,kind=$(`kind-${titleId}`).value;if(!file)return;
 if(file.size>2147483648||file.size<1)return alert('Choose a file under 2 GB.');
 const path=`${user.id}/${titleId}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
 input.disabled=true;
 try{
  await window.uploadReleaseFiles({client,userId:user.id,supabaseUrl:'https://fsrqudfcobgcdygjxuhs.supabase.co',files:[{file,bucket:'av-private',path,mime:file.type,complete:()=>{}}],onProgress:(sent,total)=>{$('uploadProgress').textContent=`Uploading ${Math.round(sent/total*100)}%`}});
  const saved=await client.from('av_assets').insert({title_id:titleId,creator_id:user.id,kind,object_path:path,mime_type:file.type,byte_size:file.size});if(saved.error){await client.storage.from('av-private').remove([path]);throw saved.error}
  $('uploadProgress').textContent='Private file stored. Awaiting QC.';await refresh();
 }catch(error){alert(error.message||'Upload failed')}finally{input.disabled=false}
}
$('authForm').onsubmit=async event=>{event.preventDefault();const action=event.submitter?.value;const email=$('email').value.trim(),password=$('password').value;const result=action==='up'?await client.auth.signUp({email,password}):await client.auth.signInWithPassword({email,password});if(result.error)showError('authMessage',result.error);else{$('authMessage').textContent=action==='up'?'Check your email to confirm your account.':'';refresh()}};
$('signOut').onclick=async()=>{await client.auth.signOut();refresh()};
$('titleForm').onsubmit=async event=>{event.preventDefault();const form=new FormData(event.target),territories=list(String(form.get('territories')||'')).map(x=>x.toUpperCase());
 if(!territories.every(x=>/^[A-Z]{2}$/.test(x)))return showError('saveMessage','Use two-letter territory codes separated by commas.');
 const value={creator_id:user.id,title:String(form.get('title')).trim(),title_type:form.get('title_type'),synopsis:String(form.get('synopsis')||''),languages:list(String(form.get('languages')||'')),territories,licensing_models:[form.get('licensing_models')],exclusivity:form.get('exclusivity'),term_start:form.get('term_start'),term_end:form.get('term_end'),rights_claim:{notes:String(form.get('rights_notes')||''),disputed:form.has('disputed')}};
 const result=await client.from('av_titles').insert(value);if(result.error)showError('saveMessage',result.error);else{event.target.reset();$('saveMessage').textContent='Draft saved. Upload the master and chain of title, then submit for review.';refresh()}};
client.auth.onAuthStateChange(()=>setTimeout(refresh,0));refresh();
