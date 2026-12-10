(() => {
  const terminal = new Set(['accepted','delivered','complete','live','registered','passed','production_ready']);
  const agentFallback = [
    ['intake',1,'Release Intake Agent','Checks every release submission and required file.'],
    ['quality',2,'Audio & Artwork Agent','Checks master and cover-file readiness.'],
    ['metadata',3,'Metadata & Identifier Agent','Checks credits, UPC, ISRC and migration identifiers.'],
    ['rights',4,'Rights & Splits Agent','Checks ownership, PRO/IPI data and 100% splits.'],
    ['agreements',5,'Agreement Agent','Tracks the required contract and signatures.'],
    ['approval',6,'Admin Approval Agent','Prepares the final packet for administrator approval.'],
    ['labelcaster',7,'Labelcaster Delivery Agent','Tracks package delivery and provider acknowledgement.'],
    ['stores',8,'DSP Store Monitoring Agent','Tracks store acceptance, corrections and live status.'],
    ['mogul',9,'Mogul Rights Agent','Matches catalog, registrations and recovery data.'],
    ['royalties',10,'Royalty Reconciliation Agent','Blocks duplicates and prepares cleared balances.']
  ].map(([agent_key,position,name,purpose])=>({agent_key,position,name,purpose,automation_scope:[],admin_decisions:[]}));
  let data={agents:agentFallback,releases:[],recordings:[],tracks:[],assets:[],agreements:[],splits:[],jobs:[],checks:[],registrations:[],statements:[],lines:[]};

  const byRelease=(rows,id)=>rows.filter(row=>row.release_id===id);
  const recordingsFor=release=>byRelease(data.tracks,release.id).map(link=>data.recordings.find(row=>row.id===link.recording_id)).filter(Boolean);
  const assetReady=(release,type)=>byRelease(data.assets,release.id).some(row=>type.includes(row.asset_type)&&row.object_path&&Number(row.size_bytes||0)>0);
  const jobFor=(release,provider)=>byRelease(data.jobs,release.id).find(row=>String(row.destination||'').toLowerCase().includes(provider));
  const done=(label,evidence='')=>({done:true,label,evidence});
  const pending=(label,action='')=>({done:false,label,action});
  const releaseArtist=release=>artists.find(a=>a.id===release.artist_id)?.artist_name||release.primary_artist||'Artist';
  const releaseLines=release=>data.lines.filter(line=>line.release_id===release.id||recordingsFor(release).some(r=>r.id===line.recording_id));
  async function prepareLabelcasterPackage(release){
    const assets=byRelease(data.assets,release.id),agreement=data.agreements.find(row=>row.release_id===release.id),tracks=recordingsFor(release);
    if(!tracks.length||!tracks.every(track=>track.isrc))throw new Error('Every track needs an ISRC before the Labelcaster form package can be prepared.');
    if(!assets.some(asset=>asset.asset_type==='master'&&asset.object_path&&Number(asset.size_bytes)>0))throw new Error('The Labelcaster package needs a nonempty audio master.');
    if(!assets.some(asset=>asset.asset_type==='artwork'&&asset.object_path&&Number(asset.size_bytes)>0))throw new Error('The Labelcaster package needs cover artwork.');
    if(!agreement||agreement.status!=='accepted')throw new Error('The Labelcaster package needs the accepted release agreement.');
    const job=jobFor(release,'labelcaster');if(!job)throw new Error('The Labelcaster delivery job is missing.');
    const result=await client.from('distribution_jobs').update({status:'ready',error_message:'Labelcaster form package prepared by the ODIIN agent. Ready for authorized account entry and receipt capture.',updated_at:new Date().toISOString()}).eq('id',job.id);if(result.error)throw result.error;
    return {status:'ready'};
  }

  function state(release,key){
    const prereleaseGroups={intake:[0,1,2,3],metadata:[4,5,6,7,8],approval:[0,1,2,3,4,5,6,7,8]};
    if(window.ODIINReleaseReadiness && prereleaseGroups[key]){
      const report=window.ODIINReleaseReadiness(release,data);
      const items=prereleaseGroups[key].map(index=>{const check=report.checks[index];return {label:check.label,done:check.passed,action:check.passed?'':'Correct this item before approval.'}});
      const complete=items.filter(item=>item.done).length;
      return {items,percent:Math.floor(complete/items.length*100),status:complete===items.length?'complete':complete?'in_progress':'pending'};
    }
    const tracks=recordingsFor(release),assets=byRelease(data.assets,release.id),agreement=data.agreements.find(a=>a.release_id===release.id),label=jobFor(release,'labelcaster'),mogul=jobFor(release,'mogul'),regs=data.registrations.filter(r=>r.artist_id===release.artist_id&&(r.submission_payload?.release_id===release.id||tracks.some(t=>t.id===r.recording_id))),lines=releaseLines(release),items=[];
    if(key==='intake'){
      items.push(release.title&&release.primary_artist&&release.release_type&&release.release_date?done('Core release information',`${release.release_type} · ${release.release_date}`):pending('Core release information','Complete title, artist, type and release date.'));
      items.push(tracks.length?done('Track list',`${tracks.length} track${tracks.length===1?'':'s'}`):pending('Track list','Attach at least one recording.'));
      items.push(assetReady(release,['master','audio_master'])?done('Audio master'):pending('Audio master','Upload the final master.'));
      items.push(assetReady(release,['artwork','cover_art'])?done('Cover artwork'):pending('Cover artwork','Upload approved cover art.'));
    }else if(key==='quality'){
      const masters=assets.filter(a=>['master','audio_master'].includes(a.asset_type)),covers=assets.filter(a=>['artwork','cover_art'].includes(a.asset_type));
      items.push(masters.length&&masters.every(a=>a.object_path&&Number(a.size_bytes||0)>0)?done('Master-file record',masters.map(a=>a.mime_type||'audio').join(', ')):pending('Master-file record','Attach a nonempty audio file.'));
      items.push(covers.length&&covers.every(a=>a.object_path&&Number(a.size_bytes||0)>0)?done('Artwork-file record',covers.map(a=>a.mime_type||'image').join(', ')):pending('Artwork-file record','Attach a nonempty cover image.'));
      items.push(assets.length&&assets.every(a=>a.checksum_sha256)?done('File integrity checksums'):pending('File integrity checksums','Generate checksums during secure upload processing.'));
    }else if(key==='metadata'){
      items.push(release.upc?done('UPC',release.upc):pending('UPC','Assign a UPC before delivery.'));
      items.push(tracks.length&&tracks.every(t=>t.isrc)?done('ISRC',tracks.map(t=>t.isrc).join(', ')):pending('ISRC','Assign or preserve an ISRC for every track.'));
      const duplicate=tracks.some(t=>t.isrc&&data.recordings.some(other=>other.id!==t.id&&other.isrc===t.isrc));
      items.push(!duplicate?done('Duplicate identifier check'):pending('Duplicate identifier check','Review the repeated ISRC before delivery.'));
      items.push(tracks.length&&tracks.every(t=>t.title&&t.primary_artist)?done('Track credits'):pending('Track credits','Complete every track title and primary artist.'));
    }else if(key==='rights'){
      items.push(release.master_rights_owner?done('Master-rights owner',release.master_rights_owner):pending('Master-rights owner','Identify and certify the master owner.'));
      items.push(release.artist_ipi&&release.affiliate?done('PRO and IPI',`${release.affiliate} · ${release.artist_ipi}`):pending('PRO and IPI','Complete the artist PRO and IPI/CAE data.'));
      const trackSplits=tracks.flatMap(t=>data.splits.filter(s=>s.recording_id===t.id||s.musical_work_id===t.musical_work_id));
      const groups=Object.values(trackSplits.reduce((m,s)=>{const k=`${s.recording_id||s.musical_work_id}:${s.right_type}`;(m[k]??=[]).push(s);return m},{}));
      items.push(groups.length&&groups.every(g=>g.reduce((n,s)=>n+Number(s.share_basis_points||0),0)===10000)?done('Rights splits total 100%'):pending('Rights splits total 100%','Complete writer, publisher and master splits.'));
    }else if(key==='agreements'){
      items.push(agreement?done('Agreement record',agreement.agreement_type||agreement.template_kind):pending('Agreement record','Generate the correct agreement.'));
      items.push(agreement?.status==='accepted'&&agreement.signature_name&&agreement.signature_date?done('Signed agreement',`${agreement.signature_name} · ${agreement.signature_date}`):pending('Signed agreement','Collect and store all required signatures.'));
      items.push(agreement?.document_path?done('Signed document retained'):pending('Signed document retained','Generate and store the signed PDF.'));
    }else if(key==='approval'){
      const blocks=byRelease(data.checks,release.id).filter(c=>c.status==='blocked');
      items.push(!blocks.length?done('Agent review packet',`${byRelease(data.checks,release.id).length} checks`):pending('Agent review packet',`${blocks.length} blocking check${blocks.length===1?'':'s'} remain.`));
      items.push(['approved','delivered','live'].includes(release.status)?done('Administrator decision',release.status):pending('Administrator decision','Approve, return, hold or deny this release.'));
    }else if(key==='labelcaster'){
      items.push(['approved','delivered','live'].includes(release.status)?done('Delivery authorized'):pending('Delivery authorized','Administrator approval is required.'));
      items.push(label?done('Labelcaster job created',label.destination):pending('Labelcaster job created','Create the delivery job.'));
      items.push(label&&['ready','validating','sent','accepted','complete'].includes(label.status)?done('Delivery package prepared',label.error_message||label.status):pending('Delivery package prepared','Validate the master, artwork, metadata, agreement and splits.'));
      items.push(label?.provider_reference&&terminal.has(label.status)?done('Labelcaster acknowledgement',label.provider_reference):pending('Labelcaster acknowledgement',label?.error_message||'Await provider receipt and reference.'));
    }else if(key==='stores'){
      items.push(label&&terminal.has(label.status)?done('Provider acceptance',label.status):pending('Provider acceptance','Wait for Labelcaster acceptance.'));
      items.push(['live'].includes(release.status)?done('Store availability confirmed'):pending('Store availability confirmed','Collect DSP acceptance and live links.'));
      items.push(release.provider_status&&Object.keys(release.provider_status).length?done('Store-level status recorded'):pending('Store-level status recorded','Import store delivery results.'));
    }else if(key==='mogul'){
      items.push(mogul?done('Mogul job created'):pending('Mogul job created','Create the catalog/rights matching job.'));
      items.push(mogul?.provider_reference&&terminal.has(mogul.status)?done('Mogul catalog match',mogul.provider_reference):pending('Mogul catalog match',mogul?.error_message||'Match artist, ISRC, IPI and work data.'));
      items.push(regs.length&&regs.every(r=>r.external_reference||r.status==='accepted')?done('Registration references',`${regs.length} case${regs.length===1?'':'s'}`):pending('Registration references','Complete registrations and recovery references.'));
    }else if(key==='royalties'){
      const reviewed=lines.filter(l=>!['unreviewed','review_required'].includes(l.reconciliation_status));
      items.push(lines.length?done('Royalty data received',`${lines.length} source line${lines.length===1?'':'s'}`):pending('Royalty data received','Import Labelcaster and Mogul statements.'));
      items.push(lines.length&&reviewed.length===lines.length?done('Every line reconciled'):pending('Every line reconciled',`${lines.length-reviewed.length} line${lines.length-reviewed.length===1?'':'s'} need review.`));
      items.push(lines.some(l=>l.reconciliation_status==='duplicate_info_only')?done('Matching duplicates blocked'):lines.length?done('No matching duplicate detected'):pending('Matching duplicates blocked','No royalty lines are available to compare.'));
      items.push(lines.some(l=>l.payable_status==='available')?done('Cleared balance available'):pending('Cleared balance available','Confirm cash receipt, splits, KYC/tax readiness and admin approval.'));
    }
    const completed=items.filter(i=>i.done).length,total=items.length||1;
    return {items,percent:Math.round(completed/total*100),status:completed===total?'complete':completed?'in_progress':'pending'};
  }

  function releaseAction(release,key){
    if(key==='intake') return `<div class="actions"><button class="danger" data-agent-action="delete-permanent" data-release="${release.id}">Permanently delete release</button></div>`;
    if(key==='approval'&&release.status==='review') return `<div class="actions"><button class="primary" data-agent-action="approve" data-release="${release.id}">Approve release</button><button class="ghost" data-agent-action="hold" data-release="${release.id}">Place on hold</button><button class="danger" data-agent-action="deny" data-release="${release.id}">Deny release</button></div>`;
    if(key==='labelcaster') return `<div class="actions"><button class="primary" data-agent-action="provider-send" data-provider="labelcaster" data-release="${release.id}">Prepare Labelcaster form package</button><button class="ghost" data-agent-action="provider" data-provider="labelcaster" data-release="${release.id}">Record Labelcaster receipt</button></div>`;
    if(key==='mogul') return `<div class="actions"><button class="ghost" data-agent-action="provider" data-provider="mogul" data-release="${release.id}">Record Mogul match</button></div>`;
    if(key==='royalties') return `<div class="actions"><button class="ghost" data-go-royalties="1">Open royalty reconciliation</button></div>`;
    return '';
  }

  function renderAgent(key){
    const agent=data.agents.find(a=>a.agent_key===key)||agentFallback.find(a=>a.agent_key===key),states=data.releases.map(release=>({release,state:state(release,key)})),complete=states.filter(x=>x.state.status==='complete').length,blocked=states.filter(x=>x.state.percent<100).length;
    $('agentPageTitle').textContent=`${agent.position}. ${agent.name}`;$('agentPagePurpose').textContent=agent.purpose;
    $('agentPageStats').innerHTML=`<div class="stat"><span>Releases monitored</span><strong>${states.length}</strong></div><div class="stat"><span>Step complete</span><strong>${complete}</strong></div><div class="stat"><span>Action needed</span><strong>${blocked}</strong></div><div class="stat"><span>Automation status</span><strong style="font-size:18px">Active</strong></div>`;
    $('agentReleaseRows').innerHTML=states.length?states.map(({release,state:s})=>`<details class="release-agent-release"><summary><span><strong>${esc(release.title)}</strong><small>${esc(releaseArtist(release))} · ${esc(release.release_date||'Date pending')}</small></span><span class="agent-summary-status"><b>${s.percent}%</b>${badge(s.status)}</span></summary><div class="release-agent-body"><div class="agent-progress"><i style="width:${s.percent}%"></i></div><div class="agent-checklist">${s.items.map(item=>`<div class="agent-check ${item.done?'complete':'pending'}"><span>${item.done?'✓':'!'}</span><div><strong>${esc(item.label)}</strong><small>${esc(item.evidence||item.action||'')}</small></div></div>`).join('')}</div>${releaseAction(release,key)}</div></details>`).join(''):'<div class="empty">No releases are available for this agent.</div>';
    document.querySelectorAll('[data-agent-action]').forEach(button=>button.onclick=()=>handleAction(button));
    document.querySelectorAll('[data-go-royalties]').forEach(button=>button.onclick=()=>{showView('royaltiesHub');window.loadRoyaltyHub?.()});
  }

  function renderAgentDirectory(){
    $('agentDirectory').innerHTML=data.agents.sort((a,b)=>a.position-b.position).map(agent=>{const states=data.releases.map(r=>state(r,agent.agent_key)),avg=states.length?Math.round(states.reduce((n,s)=>n+s.percent,0)/states.length):0;return `<button class="release-agent-card" data-open-agent="${agent.agent_key}"><span class="agent-number">${agent.position}</span><span><strong>${esc(agent.name)}</strong><small>${esc(agent.purpose)}</small></span><b>${avg}%</b></button>`}).join('');
    document.querySelectorAll('[data-open-agent]').forEach(button=>button.onclick=()=>{$('agentDirectoryWrap').classList.add('hidden');$('agentDetailWrap').classList.remove('hidden');renderAgent(button.dataset.openAgent);history.replaceState(null,'',`#agent-${button.dataset.openAgent}`)});
  }

  async function handleAction(button){
    const release=data.releases.find(r=>r.id===button.dataset.release),action=button.dataset.agentAction;button.disabled=true;
    try{
      if(action==='approve'){
        await window.approveAndDeliverRelease(release.id);
      }else if(action==='hold'){
        const reason=prompt('Why is this release being placed on hold?')?.trim();if(!reason)return;
        const [a,b]=await Promise.all([client.from('distribution_jobs').update({status:'blocked',error_message:`Administrator hold: ${reason}`,updated_at:new Date().toISOString()}).eq('release_id',release.id),client.from('releases').update({status:'review',provider_status:{hold_reason:reason,held_at:new Date().toISOString()},updated_at:new Date().toISOString()}).eq('id',release.id)]);if(a.error||b.error)throw a.error||b.error;toast('Release placed on hold.');
      }else if(action==='deny'){
        editor(`Deny release — ${release.title}`,field('reason','Reason for denial','','textarea'),async values=>{await adminApi('release_deny',{id:release.id,reason:values.reason});await loadReleaseAgents();toast('Release denied and delivery stopped.');},'Deny release');return;
      }else if(action==='delete-permanent'){
        const required=`PERMANENTLY DELETE ${release.title}`,confirmation=prompt(`This cannot be undone. It removes the release, its release files, agreements, delivery jobs, and agent progress. Royalty transaction records are retained.\n\nType exactly:\n${required}`);
        if(confirmation!==required){if(confirmation!==null)toast('The release was not deleted because the confirmation did not match.',true);return}
        await adminApi('release_delete_permanent',{id:release.id,confirm:confirmation});await loadReleaseAgents();renderAgent('intake');toast('Release permanently deleted.');return;
      }else if(action==='provider-send'){
        await prepareLabelcasterPackage(release);await loadReleaseAgents();renderAgent(button.dataset.provider);toast('Labelcaster form package prepared for authorized account entry.');return;
      }else if(action==='provider'){
        const provider=button.dataset.provider,job=jobFor(release,provider),label=provider==='mogul'?'Mogul':'Labelcaster';
        editor(`Record ${label} status — ${release.title}`,field('status','Status',job?.status||'accepted','text',['queued','validating','ready','sent','accepted','failed','complete'])+field('reference','Provider reference',job?.provider_reference||'')+field('notes','Notes or conflict',job?.error_message||'','textarea'),async values=>{const destination=provider==='mogul'?'Mogul registration':'Labelcaster',payload={status:values.status,provider_reference:values.reference||null,error_message:values.notes||null,updated_at:new Date().toISOString()};let q=job?client.from('distribution_jobs').update(payload).eq('id',job.id):client.from('distribution_jobs').insert({...payload,artist_id:release.artist_id,release_id:release.id,destination,job_type:provider==='mogul'?'registration':'delivery'});const result=await q;if(result.error)throw result.error;await loadReleaseAgents();toast(`${label} status saved.`);},`Save ${label} status`);return;
      }
      await loadReleaseAgents();renderAgent(action==='approve'||action==='hold'?'approval':button.dataset.provider||'approval');
    }catch(error){toast(error.message||'The agent action could not be completed.',true)}finally{button.disabled=false}
  }

  async function loadReleaseAgents(){
    if(!session?.user||session.user.app_metadata?.role!=='admin'||!$('agentDirectory'))return;
    const results=await Promise.all([
      client.from('release_agent_definitions').select('*').eq('active',true).order('position'),
      client.from('releases').select('*').order('created_at',{ascending:false}),client.from('recordings').select('*'),client.from('release_tracks').select('*'),client.from('assets').select('*'),client.from('agreements').select('*'),client.from('rights_splits').select('*'),client.from('distribution_jobs').select('*'),client.from('odiin_submission_workflow').select('*')
    ]);
    const errors=results.map(r=>r.error).filter(Boolean);if(errors.length&&results.slice(1).some(r=>r.error))throw errors[0];
    [data.agents,data.releases,data.recordings,data.tracks,data.assets,data.agreements,data.splits,data.jobs,data.checks,data.registrations,data.statements,data.lines]=results.map((r,i)=>i===0?(r.data?.length?r.data:agentFallback):(r.data||[]));
    data.checks=[];data.registrations=[];data.statements=[];data.lines=[];
    data.workflows=results[8].data||[];
    data.releases=data.releases.filter(r=>!data.workflows.some(w=>w.release_id===r.id&&w.destination==='playlist'));
    data.agents=data.agents.filter(agent=>['intake','metadata','approval','labelcaster'].includes(agent.agent_key));
    data.agents.forEach((agent,index)=>{agent.position=index+1});
    window.releaseDeskData = data;
    window.renderReleaseDesk?.();
    renderAgentDirectory();
    const hash=location.hash.match(/^#agent-(.+)$/)?.[1];if(hash&&data.agents.some(a=>a.agent_key===hash)){$('agentDirectoryWrap').classList.add('hidden');$('agentDetailWrap').classList.remove('hidden');renderAgent(hash)}
  }
  window.loadReleaseAgents=loadReleaseAgents;
  $('agentBack').onclick=()=>{$('agentDetailWrap').classList.add('hidden');$('agentDirectoryWrap').classList.remove('hidden');history.replaceState(null,'',location.pathname+location.search)};
  $('refreshAgents').onclick=()=>loadReleaseAgents().then(()=>toast('Release agents refreshed')).catch(e=>toast(e.message,true));
  const baseLoadAll=loadAll;loadAll=async function(){await baseLoadAll();await loadReleaseAgents();await window.loadRoyaltyHub?.()};
})();
