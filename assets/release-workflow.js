(() => {
  const adminPage=Boolean(document.querySelector('.content .view')),safe=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  let snapshot=null,busy=false;
  async function api(action,more={}){
    const {data,error}=await client.functions.invoke('release-workflow',{body:{action,...more}});
    if(error||data?.error){let message=data?.error;if(!message&&error?.context?.json){try{message=(await error.context.json()).error}catch{}}throw new Error(message||error?.message||'Release workflow failed');}
    return data;
  }
  window.releaseWorkflowApi=api;
  const section=document.createElement('section');section.id='releaseCorrections';section.className=adminPage?'view':'panel';
  section.innerHTML='<div class="head"><div><h2>Fix Release</h2><p class="muted">Correct release metadata here. Registrations, royalty reporting and Mogul are not approval requirements. Labelcaster supplies UPCs after delivery; a pending UPC does not block approval.</p></div><button class="ghost" id="refreshReleaseCorrections">Refresh releases</button></div><div id="releaseCorrectionRows"></div>';
  const nav=document.querySelector(adminPage?'.nav':'#dashboardApp .side');
  if(!nav)return;
  const button=document.createElement('button');button.textContent='Fix Release';button.setAttribute(adminPage?'data-view':'data-panel','releaseCorrections');nav.append(button);
  const host=adminPage?document.querySelector('.content'):document.querySelector('#catalog')?.parentElement;host.append(section);
  button.onclick=()=>{adminPage?showView(section.id):showPanel(section.id);load()};
  document.getElementById('refreshReleaseCorrections').onclick=load;
  const dialog=document.createElement('dialog');dialog.id='releaseCorrectionDialog';dialog.style.cssText='width:min(900px,94vw);max-height:90vh;overflow:auto;background:#0b1525;color:white;border:1px solid #53627d;border-radius:16px;padding:24px';
  dialog.innerHTML='<form id="releaseCorrectionForm"><h2>Correct release metadata</h2><div id="releaseCorrectionFields"></div><p id="releaseCorrectionError" role="alert"></p><div class="actions"><button class="primary" type="submit">Save & check release</button><button class="ghost" type="button" id="closeReleaseCorrections">Close</button></div></form>';document.body.append(dialog);
  document.getElementById('closeReleaseCorrections').onclick=()=>dialog.close();
  let editing=null;
  function render(){
    const rows=snapshot.releases.filter(r=>['draft','review'].includes(r.status)&&!r.readiness.ready&&!snapshot.workflows?.some(w=>w.release_id===r.id&&w.destination==='playlist'));
    document.getElementById('releaseCorrectionRows').innerHTML=rows.map(r=>'<article class="card" style="margin-bottom:14px"><h3>'+safe(r.title||'Untitled release')+'</h3><p>'+safe(r.primary_artist)+' · '+r.readiness.percent+'% ready</p><ul>'+r.readiness.checks.filter(c=>!c.passed).map(c=>'<li>'+safe(c.label)+'</li>').join('')+'</ul><button class="primary" data-fix-release="'+safe(r.id)+'">Fill missing information</button><button class="ghost" data-check-release="'+safe(r.id)+'">Run metadata agent</button></article>').join('')||'<p>No releases need metadata corrections.</p>';
    section.querySelectorAll('[data-fix-release]').forEach(b=>b.onclick=()=>edit(b.dataset.fixRelease));
    section.querySelectorAll('[data-check-release]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const r=await api('check_metadata',{release_id:b.dataset.checkRelease});toast(r.ready?'Ready — moved to the admin approval box.':'Check complete. Correct the listed missing items.');await load();}catch(e){toast(e.message,true)}finally{b.disabled=false}});
    if(adminPage)renderContracts();
  }
  async function load(){
    if(!session?.user||busy)return;
    busy=true;try{snapshot=await api('list');render()}catch(e){toast(e.message,true)}finally{busy=false}
  }
  window.loadReleaseWorkflow=load;
  function field(name,label,value,type='text',readonly=false){return '<div class="field"><label>'+safe(label)+'<input name="'+safe(name)+'" type="'+type+'" value="'+safe(value)+'" '+(readonly?'readonly':'')+'></label></div>';}
  function edit(id){
    editing=snapshot.releases.find(r=>r.id===id);if(!editing)return;
    const fields=[['title','Release title'],['primary_artist','Artist name'],['release_type','Type (Single, EP or Album)'],['release_date','Release date','date'],['label_name','Label'],['master_rights_owner','Master owner']];
    const tracks=snapshot.tracks.filter(t=>t.release_id===id).map(t=>snapshot.recordings.find(r=>r.id===t.recording_id)).filter(Boolean);
    document.getElementById('releaseCorrectionFields').innerHTML=fields.map(([key,label,type])=>field(key,label,editing[key],type||'text')).join('')+field('upc','Assigned UPC (administration only)',editing.upc,'text',!adminPage)+tracks.map(t=>'<h3>Track · ISRC '+safe(t.isrc||'Agent will assign original-release code')+'</h3>'+field('trackTitle:'+t.id,'Song title',t.title)+field('trackArtist:'+t.id,'Recording artist',t.primary_artist)).join('')+'<p>Missing audio or artwork must be uploaded in the release form. A missing signed agreement must be confirmed by the artist; signing is never performed automatically.</p>';
    document.getElementById('releaseCorrectionError').textContent='';dialog.showModal();
    const agreement=snapshot.agreements.find(a=>a.release_id===id&&a.status==='accepted');
    const fieldsHost=document.getElementById('releaseCorrectionFields');
    if(!adminPage){
      fieldsHost.insertAdjacentHTML('beforeend','<h3>Missing or corrected media</h3><p>Select only files that need correction. Existing uploads are retained, never overwritten.</p>'+tracks.map(t=>'<label>Audio for '+safe(t.title)+'<input type="file" data-correct-master="'+safe(t.id)+'" accept=".wav,.flac,.mp3,.m4a,.mp4"></label>').join('')+'<label>Corrected cover artwork<input type="file" id="correctReleaseArtwork" accept="image/png,image/jpeg,image/webp"></label>');
    }
    if(!adminPage&&!agreement){
      const custom=snapshot.signing?.find(s=>s.artist_id===editing.artist_id);
      fieldsHost.insertAdjacentHTML('beforeend','<h3>Sign and confirm release agreement</h3><div style="max-height:240px;overflow:auto">'+window.ODIINAgreementTerms+'</div>'+(custom?'<p><a href="'+safe(custom.url)+'" target="_blank" rel="noopener">Read your controlling custom agreement</a></p>':'')+'<p>Distribution fee: '+safe(custom?.distribution_fee_percent??10)+'%. Publishing administration fee: '+safe(custom?.publishing_admin_fee_percent??10)+'%.</p>'+field('legal_name','Legal name',editing.master_rights_owner)+field('stage_name','Artist name',editing.primary_artist)+field('email','Email',session.user.email,'email')+field('phone','Phone','')+field('address','Mailing address','')+field('signature_name','Artist signature (full legal name)','')+field('signature_date','Signing date',new Date().toISOString().slice(0,10),'date')+'<label><input type="checkbox" id="confirmReleaseTerms"> I have read the applicable agreement and intentionally sign it electronically.</label><button class="primary" type="button" id="confirmExistingReleaseSignature">Confirm signing & save PDF</button>');
      document.getElementById('confirmExistingReleaseSignature').onclick=async event=>{
        if(!document.getElementById('confirmReleaseTerms').checked)return toast('Read and accept the agreement before confirming.',true);
        event.target.disabled=true;try{const form=Object.fromEntries(new FormData(document.getElementById('releaseCorrectionForm')));await api('sign_release',{release_id:id,confirm_signature:true,signature_name:form.signature_name,signature_date:form.signature_date,client_details:form});await api('check_metadata',{release_id:id});dialog.close();await load();toast('Signature confirmed. Signed PDF is recorded in Contracts.');}catch(e){document.getElementById('releaseCorrectionError').textContent=e.message}finally{event.target.disabled=false}
      };
    }else if(!adminPage&&agreement&&!agreement.document_path){
      fieldsHost.insertAdjacentHTML('beforeend','<p>Recorded signature: '+safe(agreement.signature_name)+' · '+safe(agreement.signature_date)+'</p><button type="button" class="primary" id="archiveOwnSignature">Confirm recorded signature & save PDF</button>');
      document.getElementById('archiveOwnSignature').onclick=async event=>{event.target.disabled=true;try{await api('finalize',{release_id:id,confirm_signature:true});await api('check_metadata',{release_id:id});dialog.close();await load();toast('Signed PDF saved.');}catch(e){toast(e.message,true)}finally{event.target.disabled=false}};
    }
  }
  document.getElementById('releaseCorrectionForm').onsubmit=async event=>{
    event.preventDefault();const control=event.submitter;control.disabled=true;
    try{
      const form=Object.fromEntries(new FormData(event.target)),tracks=snapshot.tracks.filter(t=>t.release_id===editing.id).map(t=>({id:t.recording_id,title:form['trackTitle:'+t.recording_id],primary_artist:form['trackArtist:'+t.recording_id]}));
      await api('save_metadata',{release_id:editing.id,values:form,tracks});
      if(!adminPage){
        const files=[...event.target.querySelectorAll('[data-correct-master]')].map(input=>({input,kind:'master',recording_id:input.dataset.correctMaster}));
        files.push({input:document.getElementById('correctReleaseArtwork'),kind:'artwork',recording_id:null});
        for(const item of files){
          const file=item.input?.files?.[0];if(!file)continue;
          const bucket=item.kind==='master'?'release-audio':'release-artwork',mime=mediaMime(file,item.kind==='master'?'audio':'image');
          if(!file.size||file.size>(item.kind==='master'?1073741824:20971520))throw new Error('File is empty or exceeds the supported upload size.');
          const path=session.user.id+'/'+editing.id+'/corrections/'+newId()+'-'+safeFileName(file.name);
          await uploadReleaseFiles({client,userId:session.user.id,supabaseUrl:SUPABASE_URL,files:[{file,bucket,path,mime,complete(){}}],onProgress:(sent,total)=>document.getElementById('releaseCorrectionError').textContent='Uploading correction: '+Math.floor(sent/total*100)+'%'});
          await api('attach_correction',{release_id:editing.id,recording_id:item.recording_id,kind:item.kind,path});
        }
      }
      const result=await api('check_metadata',{release_id:editing.id});
      dialog.close();toast(result.ready?'Ready — sent to the admin approval box.':'Corrections saved. The remaining items are listed in Fix Release.');
      await load();if(adminPage)await window.loadReleaseAgents?.();
    }catch(e){document.getElementById('releaseCorrectionError').textContent=e.message}finally{control.disabled=false}
  };
  let contracts;
  if(adminPage){
    const tab=document.createElement('button');tab.dataset.view='releaseContracts';tab.textContent='Contracts';nav.append(tab);
    contracts=document.createElement('section');contracts.id='releaseContracts';contracts.className='view';
    contracts.innerHTML='<div class="head"><div><h2>Contracts</h2><p class="muted">Select an artist and release to open the signed PDF and the submitted paperwork. Previously recorded signatures can be archived without inventing a new signature.</p></div><button class="ghost" id="refreshReleaseContracts">Refresh contracts</button></div><div id="releaseContractRows"></div>';
    host.append(contracts);tab.onclick=()=>{showView('releaseContracts');load()};document.getElementById('refreshReleaseContracts').onclick=load;
  }
  function renderContracts(){
    const groups=new Map();
    for(const release of snapshot.releases){if(!groups.has(release.artist_id))groups.set(release.artist_id,[]);groups.get(release.artist_id).push(release);}
    document.getElementById('releaseContractRows').innerHTML=[...groups.values()].map(rows=>'<details class="card" style="margin-bottom:14px"><summary><strong>'+safe(rows[0].primary_artist||'Artist')+'</strong> · '+rows.length+' release(s)</summary>'+rows.map(r=>'<article style="margin:18px 0"><h3>'+safe(r.title)+'</h3><button class="ghost" data-paperwork="'+safe(r.id)+'">Open all release paperwork</button><div data-paperwork-target="'+safe(r.id)+'"></div></article>').join('')+'</details>').join('')||'<p>No release contracts.</p>';
    contracts.querySelectorAll('[data-paperwork]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;const id=b.dataset.paperwork;
      try{
        let packet=await api('paperwork',{release_id:id});
        const target=contracts.querySelector('[data-paperwork-target="'+id+'"]');
        target.innerHTML=(packet.download_url?'<p><a class="primary" target="_blank" rel="noopener" href="'+safe(packet.download_url)+'">Open signed PDF</a></p>':'<p>No signed PDF archived yet.</p><button class="ghost" data-archive-contract>Archive recorded signature as PDF</button>')+(packet.custom_url?'<p><a target="_blank" rel="noopener" href="'+safe(packet.custom_url)+'">Open custom agreement</a></p>':'')+'<details><summary>Artist form, agreement, metadata and split sheet</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+safe(JSON.stringify(packet,null,2))+'</pre></details>';
        target.querySelector('[data-archive-contract]')?.addEventListener('click',async event=>{event.target.disabled=true;try{await api('archive_contract',{release_id:id});toast('Stored acceptance archived as PDF.');await load();}catch(e){toast(e.message,true);event.target.disabled=false}});
      }catch(e){toast(e.message,true)}finally{b.disabled=false}
    });
  }
  if(!adminPage){const previousLoad=loadReleases;loadReleases=async function(){await previousLoad();await load()};}
  if(adminPage){const previousAll=loadAll;loadAll=async function(){await previousAll();await load()};}
  setInterval(()=>{if(document.visibilityState==='visible'&&(section.classList.contains('active')||contracts?.classList.contains('active')))void load()},15000);
})();
