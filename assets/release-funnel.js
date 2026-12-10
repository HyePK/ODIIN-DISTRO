(function(){
'use strict';
const demoMode=false; // Public query parameters must never reveal a private dashboard.
const draft={step:1,audio:null,artwork:null,splitRows:[],customAgreement:null,fees:{distribution:10,publishing:10}};
const fieldNames={
 releaseTitle:'Release title',releaseIpi:'Artist IPI #',releaseArtist:'Recording artist name',releaseType:'Release type',releaseDate:'Release date',releaseAffiliate:'Affiliate',releaseOrigin:'Release status',releaseIsrc:'Existing ISRC',
 agreementLegalName:'Legal name',agreementStageName:'Artist / stage name',agreementBusinessName:'Business name',agreementEmail:'Email',agreementPhone:'Phone',agreementAddress:'Business / mailing address',agreementSignature:'Signature',agreementDate:'Agreement date'
};
const standardTerms=`
 <h4>1. Ownership of masters</h4><p>The artist retains one hundred percent ownership and control of the sound recording masters. Nothing in this agreement transfers copyright ownership to ODIIN.</p>
 <h4>2. Exclusive distribution and publishing administration license</h4><p>While the release remains active under this agreement, the artist grants On The Spot Entertainment Group, operating ODIIN DISTRO, an exclusive worldwide license to administer the approved compositions and to reproduce, encode, transmit, deliver, make available, promote, monetize, update and remove the approved release through authorized delivery, registration and royalty partners. The license is limited to the submitted release and the rights required to perform those services.</p>
 <h4>3. Fees and accounting</h4><p>ODIIN retains the locked distribution royalty administration percentage shown below from distribution Net Receipts and the locked publishing administration percentage shown below from publishing revenue ODIIN administers. Net Receipts are funds actually received and cleared after disclosed platform fees, taxes, refunds, chargebacks and approved processing costs. The remaining balance is payable to the artist or rightsholders according to verified splits.</p>
 <h4>4. Artist approvals and warranties</h4><p>The artist confirms control of every submitted right; accurate names, credits, IPI numbers, splits, identifiers and release dates; clearance of samples, artwork and collaborators; and absence of a conflicting agreement. Disputed or incomplete submissions may be held until resolved in writing.</p>
 <h4>5. ODIIN duties and provider review</h4><p>ODIIN will use commercially reasonable efforts to validate the submission, transmit accepted releases through approved partners, report known responses, import available statements and process authorized updates and takedowns. ODIIN does not guarantee provider acceptance, editorial placement, audience, revenue or uninterrupted availability.</p>
 <h4>6. Compliance</h4><p>The artist will not purchase, direct, encourage or conceal artificial streams, deceptive promotion, impersonation, infringement or metadata manipulation. ODIIN may suspend affected delivery and preserve records needed for a platform or lawful investigation.</p>
 <h4>7. Term and termination</h4><p>Either party may terminate on thirty days written notice, subject to partner processing times, accrued accounting duties, licenses already granted and required takedown procedures. A current artist-specific custom agreement uploaded by ODIIN administration supersedes conflicting standard terms.</p>
 <h4>8. Electronic signature</h4><p>The typed signature and date are intended as the artist’s electronic acceptance. The signed release information, split sheet, fee settings and agreement version are stored with the submission.</p>`;
const el=id=>document.getElementById(id);
const value=id=>(el(id)?.value||'').trim();
const cleanIsrc=v=>String(v||'').replace(/[-\s]/g,'').toUpperCase();
const today=()=>{const d=new Date(),off=d.getTimezoneOffset();return new Date(d.getTime()-off*60000).toISOString().slice(0,10)};
const getAudio=()=>draft.audio||el('releaseAudio')?.files?.[0]||null;
const getArtwork=()=>draft.artwork||el('releaseArtwork')?.files?.[0]||null;
const hasAudio=()=>demoMode||!!getAudio(),hasArtwork=()=>demoMode||!!getArtwork();
const destinationBox=document.createElement('div');destinationBox.className='field release-box';
destinationBox.innerHTML='<label for="submissionDestination">Where is this song going?</label><select id="submissionDestination"><option value="release">Release — distribution through Labelcaster</option><option value="playlist">Playlist — admin-reviewed ODIIN playlist</option></select><p id="submissionHelp">Releases require metadata, cover art and a confirmed signed agreement. Labelcaster supplies the UPC.</p>';
el('releaseStepTitle').after(destinationBox);
const isPlaylist=()=>value('submissionDestination')==='playlist';
let submitting=false;
el('releaseForm').append(el('uploadProgress'),el('releaseStatus'));
el('submissionDestination').onchange=()=>{el('submissionHelp').textContent=isPlaylist()?'Playlist only: audio, title and artist are required. Cover art is optional. Admin approval is required before playback.':'Release: metadata, audio, artwork and a signed agreement are checked automatically. No royalty or registration gates.';el('releaseArtwork').required=!isPlaylist();el('releaseDate').required=!isPlaylist();el('releaseType').required=!isPlaylist();el('releaseOrigin').required=!isPlaylist();el('releaseDetailsContinue').textContent=isPlaylist()?'Submit to Playlist Queue':'Continue to agreement';updateReleaseValidation()};

function showStep(step){
 draft.step=step;
 document.querySelectorAll('[data-release-step]').forEach(section=>section.classList.toggle('active',Number(section.dataset.releaseStep)===step));
 document.querySelectorAll('[data-flow-step]').forEach(item=>item.classList.toggle('active',Number(item.dataset.flowStep)<=step));
 if(step===3){el('splitAffiliate').textContent=value('releaseAffiliate')||'—';if(!el('splitRows').children.length)addSplitRow();updateSplits();}
 if(step===4)renderReview();
 el('upload')?.scrollIntoView({behavior:'smooth',block:'start'});
}
function releaseComplete(){
 if(isPlaylist())return !!(value('releaseTitle')&&value('releaseArtist')&&hasAudio());
 const base=value('releaseTitle')&&value('releaseArtist')&&value('releaseType')&&value('releaseDate')&&value('releaseOrigin')&&hasAudio()&&hasArtwork();
 const migration=value('releaseOrigin')==='MIGRATION';
 return !!base&&(!migration||/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc(value('releaseIsrc'))));
}
function updateReleaseValidation(){
 const migration=value('releaseOrigin')==='MIGRATION',isrc=el('releaseIsrc');
 isrc.disabled=!migration;if(!migration)isrc.value='';
 isrc.required=migration;el('isrcHelp').textContent=migration?'Use the existing 12-character ISRC. A migrated recording must keep its original code.':'ODIIN assigns an original release code after final submission.';
 el('releaseDetailsContinue').disabled=!releaseComplete();
}
function agreementComplete(){return ['agreementLegalName','agreementStageName','agreementEmail','agreementPhone','agreementAddress','agreementSignature','agreementDate'].every(id=>value(id))&&el('agreementAccept').checked&&value('agreementDate')<=today()}
function updateAgreementValidation(){el('agreementContinue').disabled=!agreementComplete()}
function splitValues(row){return {
 writer_name:row.querySelector('[data-split="writer_name"]').value.trim(),writer_ipi:row.querySelector('[data-split="writer_ipi"]').value.trim(),affiliation:row.querySelector('[data-split="affiliation"]').value,
 writer_share:Number(row.querySelector('[data-split="writer_share"]').value||0),publisher_name:row.querySelector('[data-split="publisher_name"]').value.trim(),publisher_ipi:row.querySelector('[data-split="publisher_ipi"]').value.trim(),publisher_share:Number(row.querySelector('[data-split="publisher_share"]').value||0)
 }}
function getSplits(){return [...el('splitRows').children].map(splitValues)}
function splitsComplete(rows=getSplits()){
 const writer=rows.reduce((n,r)=>n+r.writer_share,0),publisher=rows.reduce((n,r)=>n+r.publisher_share,0);
 return Math.abs(writer-100)<.001&&Math.abs(publisher-100)<.001&&rows.length>0&&rows.every(r=>r.writer_name&&r.writer_ipi&&['BMI','ASCAP','SESAC'].includes(r.affiliation)&&r.writer_share>0&&r.publisher_share>=0&&(!r.publisher_share||r.publisher_name));
}
function updateSplits(){
 const rows=getSplits(),writer=rows.reduce((n,r)=>n+r.writer_share,0),publisher=rows.reduce((n,r)=>n+r.publisher_share,0),valid=splitsComplete(rows);
 el('writerTotal').textContent=writer.toFixed(2)+'%';el('publisherTotal').textContent=publisher.toFixed(2)+'%';el('writerTotal').classList.toggle('complete',Math.abs(writer-100)<.001);el('publisherTotal').classList.toggle('complete',Math.abs(publisher-100)<.001);
 el('splitValidation').className='notice '+(valid?'good':'warn');el('splitValidation').textContent=valid?'Publishing splits saved for later registration.':'Optional publishing information. Incomplete entries are saved as a draft and do not block distribution.';el('splitContinue').disabled=false;
}
function addSplitRow(data={}){
 const tr=document.createElement('tr'),affiliate=data.affiliation||value('releaseAffiliate')||profile?.pro_name||'BMI';
 tr.innerHTML=`<td><input data-split="writer_name" aria-label="Writer legal name" value="${escapeHtml(data.writer_name||'')}"></td><td><input data-split="writer_ipi" aria-label="Writer IPI" value="${escapeHtml(data.writer_ipi||'')}"></td><td><select data-split="affiliation" aria-label="Writer PRO">${['BMI','ASCAP','SESAC'].map(p=>`<option ${affiliate===p?'selected':''}>${p}</option>`).join('')}</select></td><td><input data-split="writer_share" aria-label="Writer share" type="number" min="0" max="100" step="0.01" value="${Number(data.writer_share||0)}"></td><td><input data-split="publisher_name" aria-label="Publisher name" value="${escapeHtml(data.publisher_name||'')}"></td><td><input data-split="publisher_ipi" aria-label="Publisher IPI" value="${escapeHtml(data.publisher_ipi||'')}"></td><td><input data-split="publisher_share" aria-label="Publishing share" type="number" min="0" max="100" step="0.01" value="${Number(data.publisher_share||0)}"></td><td><button class="ghost" type="button" data-remove-split aria-label="Remove writer">Remove</button></td>`;
 tr.addEventListener('input',updateSplits);tr.querySelector('[data-remove-split]').onclick=()=>{if(el('splitRows').children.length>1){tr.remove();updateSplits()}};el('splitRows').append(tr);updateSplits();
}
function agreementClient(){return {legal_name:value('agreementLegalName'),stage_name:value('agreementStageName'),business_name:value('agreementBusinessName'),email:value('agreementEmail'),phone:value('agreementPhone'),address:value('agreementAddress'),publishing_draft:getSplits()}}
function setAgreementTerms(){
 el('agreementTerms').innerHTML=standardTerms;
 el('distributionFee').textContent=Number(draft.fees.distribution).toFixed(2).replace('.00','')+'%';el('publishingFee').textContent=Number(draft.fees.publishing).toFixed(2).replace('.00','')+'%';
 el('agreementKindBadge').textContent=draft.customAgreement?'CUSTOM AGREEMENT':'STANDARD';
 const notice=el('customAgreementNotice');notice.classList.toggle('hidden',!draft.customAgreement);
 if(draft.customAgreement)notice.innerHTML=`An artist-specific agreement uploaded by ODIIN administration controls if it conflicts with the standard terms. <a href="${escapeHtml(draft.customAgreement.url)}" target="_blank" rel="noopener">Open custom agreement</a>`;
}
async function loadAgreementOverride(){
 if(!session||demoMode){setAgreementTerms();return}
 const result=await client.from('artist_contract_overrides').select('*').eq('artist_id',session.user.id).eq('status','active').order('created_at',{ascending:false}).limit(1).maybeSingle();
 if(result.error||!result.data){draft.customAgreement=null;draft.fees={distribution:10,publishing:10};setAgreementTerms();return}
 const signed=await client.storage.from('artist-documents').createSignedUrl(result.data.object_path,3600);
 draft.customAgreement={...result.data,url:signed.data?.signedUrl||'#'};draft.fees={distribution:Number(result.data.distribution_fee_percent),publishing:Number(result.data.publishing_admin_fee_percent)};setAgreementTerms();
}
function item(label,text,field){return `<div class="review-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(text||'—')}</strong><button type="button" data-review-edit="${field}">Edit</button></div>`}
function renderReview(){
 const rows=getSplits();draft.splitRows=rows;
 el('releaseReview').innerHTML=`
 <article class="card review-section"><div class="head"><h3>Release details</h3></div><div class="review-grid">
 ${item('Release title',value('releaseTitle'),'releaseTitle')}${item('Artist IPI #',value('releaseIpi'),'releaseIpi')}${item('Recording artist',value('releaseArtist'),'releaseArtist')}${item('Release type',value('releaseType'),'releaseType')}${item('Release date',value('releaseDate'),'releaseDate')}${item('Master',getAudio()?.name||'FREAK demo master','releaseAudio')}${item('Cover art',getArtwork()?.name||'FREAK demo cover','releaseArtwork')}${item('Affiliate',value('releaseAffiliate'),'releaseAffiliate')}${item('Original / migration',value('releaseOrigin'),'releaseOrigin')}${item('ISRC',value('releaseOrigin')==='ORIGINAL'?'Assigned securely at upload':cleanIsrc(value('releaseIsrc')),'releaseIsrc')}
 </div></article>
 <article class="card review-section"><div class="head"><h3>${escapeHtml(draft.customAgreement?'Custom artist agreement':'Standard ODIIN agreement')}</h3></div><div class="review-grid">${Object.entries(agreementClient()).map(([key,v])=>item(key.replaceAll('_',' '),v,'agreement'+key.split('_').map(s=>s[0].toUpperCase()+s.slice(1)).join(''))).join('')}${item('Artist signature',value('agreementSignature'),'agreementSignature')}${item('Agreement date',value('agreementDate'),'agreementDate')}${item('Distribution fee',el('distributionFee').textContent,'locked-fee')}${item('Publishing administration',el('publishingFee').textContent,'locked-fee')}</div></article>
 <article class="card review-section"><div class="head"><h3>Split sheet · ${escapeHtml(value('releaseAffiliate'))}</h3><button class="ghost" type="button" data-review-edit-splits>Edit split sheet</button></div><div class="split-scroll"><table class="review-splits"><thead><tr><th>Writer</th><th>IPI</th><th>PRO</th><th>Writer %</th><th>Publisher</th><th>Publishing %</th><th></th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${escapeHtml(r.writer_name)}</td><td>${escapeHtml(r.writer_ipi)}</td><td>${escapeHtml(r.affiliation)}</td><td>${r.writer_share.toFixed(2)}%</td><td>${escapeHtml(r.publisher_name)}</td><td>${r.publisher_share.toFixed(2)}%</td><td><button class="ghost" type="button" data-review-edit-split="${i}">Edit</button></td></tr>`).join('')}</tbody></table></div></article>`;
 el('releaseReview').querySelectorAll('[data-review-edit]').forEach(b=>b.onclick=()=>openFieldEditor(b.dataset.reviewEdit));
 el('releaseReview').querySelector('[data-review-edit-splits]').onclick=()=>openSplitEditor();
 el('releaseReview').querySelectorAll('[data-review-edit-split]').forEach(b=>b.onclick=()=>openSplitEditor(Number(b.dataset.reviewEditSplit)));
}
function openFieldEditor(id){
 if(id==='locked-fee')return toast('Only ODIIN administration can change agreement fee percentages.',true);
 const original=el(id);if(!original)return;
 el('releaseEditTitle').textContent='Edit '+(fieldNames[id]||'release information');el('releaseEditFields').innerHTML='';el('releaseEditError').textContent='';
 const label=document.createElement('label');label.textContent=fieldNames[id]||id;const editor=original.cloneNode(true);editor.id='releaseEditValue';editor.removeAttribute('disabled');
 if(original.tagName==='SELECT')editor.value=original.value;
 if(original.type==='file')editor.required=true;else editor.value=original.value;
 label.append(editor);el('releaseEditFields').append(label);el('releaseEditDialog').dataset.field=id;el('releaseEditDialog').dataset.split='';el('releaseEditDialog').showModal();
}
function openSplitEditor(index){
 const current=Number.isInteger(index)?getSplits()[index]:null;el('releaseEditTitle').textContent=Number.isInteger(index)?'Edit split participant':'Edit split sheet';el('releaseEditError').textContent='';
 if(Number.isInteger(index)){
  el('releaseEditFields').innerHTML=['writer_name','writer_ipi','affiliation','writer_share','publisher_name','publisher_ipi','publisher_share'].map(k=>`<label>${k.replaceAll('_',' ')}<input data-dialog-split="${k}" ${k.includes('share')?'type="number" min="0" max="100" step="0.01"':''} value="${escapeHtml(current[k])}"></label>`).join('');el('releaseEditDialog').dataset.split=String(index);
 }else{
  el('releaseEditFields').innerHTML='<p>Use the Edit button beside a writer to change that participant. Add or remove writers from the split-sheet review tools below.</p><button class="ghost" id="dialogAddWriter" type="button">+ Add another writer</button>';el('releaseEditDialog').dataset.split='all';el('dialogAddWriter').onclick=()=>{addSplitRow();renderReview();el('releaseEditDialog').close()};
 }
 el('releaseEditDialog').dataset.field='';el('releaseEditDialog').showModal();
}
el('releaseEditForm').addEventListener('submit',event=>{
 event.preventDefault();if(event.submitter?.value==='cancel'){el('releaseEditDialog').close();return}
 const id=el('releaseEditDialog').dataset.field,index=el('releaseEditDialog').dataset.split;
 if(id){const editor=el('releaseEditValue');if(editor.type==='file'){if(!editor.files[0])return;id==='releaseAudio'?draft.audio=editor.files[0]:draft.artwork=editor.files[0]}else el(id).value=editor.value;updateReleaseValidation();updateAgreementValidation()}
 else if(index!==''&&index!=='all'){const row=el('splitRows').children[Number(index)];for(const input of el('releaseEditFields').querySelectorAll('[data-dialog-split]'))row.querySelector(`[data-split="${input.dataset.dialogSplit}"]`).value=input.value;updateSplits()}
 el('releaseEditDialog').close();renderReview();
});
function agreementHtml(agreement,release){
 const details=agreement.client_details||{},terms=agreement.terms_snapshot||{};
 return `<!doctype html><html><head><meta charset="utf-8"><title>ODIIN Agreement — ${escapeHtml(release.title)}</title><style>body{font:14px Arial;max-width:820px;margin:40px auto;line-height:1.6;color:#111}h1,h2{color:#102c55}.box{border:1px solid #bbb;padding:14px;margin:12px 0}dt{font-weight:bold}</style></head><body><h1>ODIIN Music Distribution and Publishing Administration Agreement</h1><p><strong>Release:</strong> ${escapeHtml(release.title)}<br><strong>Recording artist:</strong> ${escapeHtml(release.primary_artist)}<br><strong>Agreement version:</strong> ${escapeHtml(agreement.version)} · ${escapeHtml(agreement.template_kind)}</p><h2>Client information</h2><div class="box">${Object.entries(details).map(([k,v])=>`<p><strong>${escapeHtml(k.replaceAll('_',' '))}:</strong> ${escapeHtml(v)}</p>`).join('')}</div><h2>Terms snapshot</h2><div class="box">${Object.entries(terms).filter(([k])=>!k.includes('path')).map(([k,v])=>`<p><strong>${escapeHtml(k.replaceAll('_',' '))}:</strong> ${escapeHtml(v)}</p>`).join('')}</div><p><strong>Distribution fee:</strong> ${agreement.distribution_fee_percent}%<br><strong>Publishing administration fee:</strong> ${agreement.publishing_admin_fee_percent}%</p><h2>Electronic signature</h2><p>Signed by <strong>${escapeHtml(agreement.signature_name)}</strong> on <strong>${escapeHtml(agreement.signature_date)}</strong>.<br>Accepted and stored ${escapeHtml(new Date(agreement.accepted_at).toLocaleString())}.</p><p>ODIIN DISTRO<br>OPEN DISTRIBUTION INDEPENDENT INDUSTRY NETWORK</p></body></html>`;
}
window.downloadReleaseAgreement=async function(releaseId){
 try{const result=await window.releaseWorkflowApi('paperwork',{release_id:releaseId});if(!result.download_url)throw new Error('Confirm the signature in Fix Release to create the signed PDF.');const link=document.createElement('a');link.href=result.download_url;link.download='ODIIN-signed-release.pdf';link.click();}catch(error){toast(error.message,true)}
};
loadReleases=async function(){
 const {data,error}=await client.from('releases').select('id,title,release_type,primary_artist,release_date,status,is_sandbox,created_at,agreements(id,version,status,accepted_at,template_kind,client_details,terms_snapshot,signature_name,signature_date,distribution_fee_percent,publishing_admin_fee_percent,document_path)').eq('artist_id',session.user.id).order('created_at',{ascending:false});
 if(error)return toast('Catalog could not be loaded',true);releases=data||[];window.odiinAgreementReleases=releases;el('releaseCount').textContent=releases.filter(r=>!r.is_sandbox).length;
 el('catalogRows').innerHTML=releases.length?releases.map(r=>`<tr><td><strong>${escapeHtml(r.title)}</strong><br><span class="muted">${escapeHtml(r.primary_artist)}${r.is_sandbox?' · sandbox':''}</span></td><td>${escapeHtml(r.release_type)}</td><td>${escapeHtml(r.release_date||'Pending')}</td><td><span class="badge ${r.status==='review'?'pending':''}">${escapeHtml(r.status)}</span>${r.agreements?.length?`<br><button class="ghost" type="button" data-download-agreement="${r.id}">Download agreement</button>`:''}</td></tr>`).join(''):'<tr><td colspan="4" class="muted">No permanent releases have been saved yet.</td></tr>';
 el('catalogRows').querySelectorAll('[data-download-agreement]').forEach(b=>b.onclick=()=>downloadReleaseAgreement(b.dataset.downloadAgreement));
};
async function submitRelease(event){
 event.preventDefault();if(!releaseComplete()||(!isPlaylist()&&!agreementComplete()))return toast('Complete the required release metadata and confirm the agreement.',true);
 if(submitting)return;submitting=true;el('releaseDetailsContinue').disabled=true;
 const button=el('releaseSubmit'),progress=el('uploadProgress');button.disabled=true;
 if(demoMode){submitting=false;button.disabled=false;updateReleaseValidation();toast('Sandbox preview only: no submission or signature saved.');return}
 try{
  if(!session||!profile)throw new Error('Sign in and complete your artist profile first.');
  if(isPlaylist()){
   const audio=getAudio(),artwork=getArtwork(),am=mediaMime(audio,'audio'),im=artwork?mediaMime(artwork,'image'):null;
   if(!audio.size||audio.size>1073741824)throw new Error('Audio must be between 1 byte and 1 GB.');
   if(artwork&&(!artwork.size||artwork.size>20971520))throw new Error('Cover artwork must be 20 MB or smaller.');
   const signature=['playlist',session.user.id,audio.name,audio.size,audio.lastModified,artwork?.name,artwork?.size,artwork?.lastModified].join('|');
   if(!pendingRelease||pendingRelease.signature!==signature)pendingRelease={signature,id:newId(),recording_id:newId(),audioDone:false,artDone:false};
   const job=pendingRelease,base=`${session.user.id}/${job.id}`;job.audio_path=`${base}/audio/${safeFileName(audio.name)}`;job.artwork_path=artwork?`${base}/artwork/${safeFileName(artwork.name)}`:null;
   const files=[{file:audio,bucket:'release-audio',path:job.audio_path,mime:am,done:job.audioDone,complete:()=>job.audioDone=true}];
   if(artwork)files.push({file:artwork,bucket:'release-artwork',path:job.artwork_path,mime:im,done:job.artDone,complete:()=>job.artDone=true});
   progress.classList.remove('hidden');await uploadReleaseFiles({client,userId:session.user.id,supabaseUrl:SUPABASE_URL,files,onProgress:(sent,total)=>{el('releaseStatus').textContent='Uploading playlist submission: '+Math.floor(sent/total*100)+'%';progress.firstElementChild.style.width=Math.floor(sent/total*100)+'%'}});
   await window.releaseWorkflowApi('submit_playlist',{payload:{id:job.id,recording_id:job.recording_id,title:value('releaseTitle'),primary_artist:value('releaseArtist'),audio_path:job.audio_path,audio_mime:am,artwork_path:job.artwork_path,artwork_mime:im}});
   pendingRelease=null;toast('Song saved in the admin Playlist Queue.');await loadReleases();showPanel('catalog');return;
  }
  const audio=getAudio(),artwork=getArtwork();if(!audio||!artwork)throw new Error('Select both an audio master and cover artwork.');
  const am=mediaMime(audio,'audio'),im=mediaMime(artwork,'image');if(!audio.size||audio.size>1073741824)throw new Error('Audio must be between 1 byte and 1 GB.');if(!artwork.size||artwork.size>20971520)throw new Error('Cover artwork must be 20 MB or smaller.');
  const signature=[session.user.id,audio.name,audio.size,audio.lastModified,artwork.name,artwork.size,artwork.lastModified].join('|');if(!pendingRelease||pendingRelease.signature!==signature)pendingRelease={signature,id:newId(),recording_id:newId(),audioDone:false,artDone:false};const job=pendingRelease,base=`${session.user.id}/${job.id}`;
  job.audio_path=`${base}/audio/${safeFileName(audio.name)}`;job.artwork_path=`${base}/artwork/${safeFileName(artwork.name)}`;progress.classList.remove('hidden');el('releaseStatus').textContent='Starting resumable upload…';
  await uploadReleaseFiles({client,userId:session.user.id,supabaseUrl:SUPABASE_URL,files:[{file:audio,bucket:'release-audio',path:job.audio_path,mime:am,done:job.audioDone,complete:()=>job.audioDone=true},{file:artwork,bucket:'release-artwork',path:job.artwork_path,mime:im,done:job.artDone,complete:()=>job.artDone=true}],onProgress:(sent,total)=>{const percent=Math.floor(sent/total*100);progress.firstElementChild.style.width=percent+'%';progress.setAttribute('aria-valuenow',String(percent));el('releaseStatus').textContent=`Uploading music and artwork: ${percent}% · ${(sent/1048576).toFixed(1)} / ${(total/1048576).toFixed(1)} MB.`}});
  const payload={id:job.id,recording_id:job.recording_id,title:value('releaseTitle'),artist_ipi:value('releaseIpi'),primary_artist:value('releaseArtist'),release_type:value('releaseType'),release_date:value('releaseDate'),affiliate:value('releaseAffiliate'),submission_origin:value('releaseOrigin'),isrc:cleanIsrc(value('releaseIsrc')),audio_path:job.audio_path,artwork_path:job.artwork_path,audio_mime:am,artwork_mime:im,audio_size:audio.size,artwork_size:artwork.size,is_sandbox:false,radio:!!document.querySelector('[name="destinations"][value="OTS Global Radio"]:checked'),client_details:agreementClient(),signature_name:value('agreementSignature'),signature_date:value('agreementDate'),splits:splitsComplete()?getSplits():[]};
  el('releaseStatus').textContent='Assigning identifiers and saving the agreement, split sheet and release…';const result=await client.rpc('submit_artist_release_v2',{payload});if(result.error)throw result.error;
  const archived=await client.functions.invoke('release-workflow',{body:{action:'finalize',release_id:result.data.release_id||job.id,confirm_signature:true}});
  if(archived.error||archived.data?.error)throw new Error(archived.data?.error||'Release saved, but the signed PDF was not archived. Select Confirm again to retry safely.');
  await client.functions.invoke('release-workflow',{body:{action:'check_metadata',release_id:result.data.release_id||job.id}});
  pendingRelease=null;progress.firstElementChild.style.width='100%';el('releaseSuccess').classList.remove('hidden');el('releaseSuccess').innerHTML=`<div class="eyebrow">RELEASE SUBMITTED</div><h2>${escapeHtml(value('releaseTitle'))}</h2><p class="release-success-code">${escapeHtml(result.data.isrc)}</p><p>Your unique ISRC is saved. ODIIN administration must approve this release before its approval notice and provider funnel begin.</p>`;await client.rpc('doctor_odiin_scan_release',{target_release:result.data.release_id||job.id}).catch(()=>null);await loadReleases();el('releaseSuccess').scrollIntoView({behavior:'smooth'});toast('Release, agreement and split sheet saved securely.');
 }catch(error){el('releaseStatus').textContent=readableError(error,'Upload could not finish. Your selected files are kept for retry.');toast(el('releaseStatus').textContent,true)}finally{submitting=false;button.disabled=false;updateReleaseValidation();progress.classList.add('hidden')}
}
el('releaseForm').onsubmit=submitRelease;
['releaseTitle','releaseIpi','releaseArtist','releaseType','releaseDate','releaseAudio','releaseArtwork','releaseAffiliate','releaseOrigin','releaseIsrc'].forEach(id=>el(id).addEventListener('input',updateReleaseValidation));
['agreementLegalName','agreementStageName','agreementBusinessName','agreementEmail','agreementPhone','agreementAddress','agreementAccept','agreementSignature','agreementDate'].forEach(id=>el(id).addEventListener('input',updateAgreementValidation));
el('releaseDetailsContinue').onclick=()=>{if(!releaseComplete())return;if(isPlaylist())return submitRelease({preventDefault(){}});el('agreementStageName').value||=value('releaseArtist');el('agreementLegalName').value||=profile?.legal_name||'';el('agreementEmail').value||=session?.user?.email||'';el('agreementPhone').value||=profile?.phone||'';el('agreementDate').value||=today();updateAgreementValidation();showStep(2)};
el('agreementContinue').onclick=()=>{if(agreementComplete())showStep(3)};el('splitContinue').onclick=()=>showStep(4);document.querySelectorAll('[data-flow-back]').forEach(b=>b.onclick=()=>showStep(Number(b.dataset.flowBack)));el('addSplitWriter').onclick=()=>addSplitRow();
const baseShowPanel=showPanel;showPanel=function(id){const shown=baseShowPanel(id);if(id==='upload'&&shown!==false)loadAgreementOverride();return shown};
setAgreementTerms();el('agreementDate').max=today();
if(demoMode){
 setTimeout(()=>{showPage('dashboard');el('authGate').classList.add('hidden');el('dashboardApp').classList.remove('hidden');showPanel('upload');el('releaseDemoBanner').classList.remove('hidden');el('releaseTitle').value='FREAK';el('releaseIpi').value='01292626732';el('releaseArtist').value='Claymaker';el('releaseType').value='Single';el('releaseDate').value='2026-11-11';el('releaseAffiliate').value='BMI';el('releaseOrigin').value='ORIGINAL';el('demoAudioName').textContent='Using sandbox asset: freak-mix-final-adlibs-n-vocals.wav';el('demoArtworkName').textContent='Using sandbox artwork placeholder';el('agreementLegalName').value='Clayton McGee';el('agreementStageName').value='Claymaker';el('agreementBusinessName').value='On The Spot Entertainment Group';el('agreementEmail').value='ots.ent.g@gmail.com';el('agreementPhone').value='Sandbox demo';el('agreementAddress').value='Fort Lauderdale, Florida — sandbox demo';el('agreementSignature').value='Clayton McGee — SANDBOX DEMO';el('agreementDate').value=today();el('agreementAccept').checked=true;el('splitRows').innerHTML='';addSplitRow({writer_name:'Clayton McGee',writer_ipi:'01292626732',affiliation:'BMI',writer_share:100,publisher_name:'Clayton McGee — self-published',publisher_ipi:'01292626732',publisher_share:100});updateReleaseValidation();updateAgreementValidation();},900);
 }
})();
