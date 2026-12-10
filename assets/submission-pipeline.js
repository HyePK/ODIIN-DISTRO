(() => {
 const admin=!!document.querySelector('.content .view'),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const nav=document.querySelector(admin?'.nav':'#dashboardApp .side'),host=document.querySelector(admin?'.content':'#catalog')?.parentElement;
 if(!nav||!host)return;
 const panels=new Map();let state=null,loading=false,timer,channel,userId,seenEvents=null;
 const specs=admin?[['playlistQueue','Playlist Queue'],['releaseRequests','Release Requests'],['royaltyMonitoring','Royalty Monitoring']]:[['submissionStatus','Submission Status']];
 for(const [id,title] of specs){
  const button=document.createElement('button');button.textContent=title;button.setAttribute(admin?'data-view':'data-panel',id);nav.append(button);
  const panel=document.createElement('section');panel.id=id;panel.className=admin?'view':'panel';panel.innerHTML='<div class="head"><h2>'+title+'</h2><button class="ghost" data-refresh-pipeline>Refresh</button></div><p data-sync-status role="status">Connecting…</p><div data-pipeline-rows></div>';(admin?document.querySelector('.content'):host).append(panel);
  panels.set(id,{panel,button,title});button.onclick=()=>{admin?showView(id):showPanel(id);refresh()};panel.querySelector('[data-refresh-pipeline]').onclick=refresh;
 }
 function label(w){return ({submitted:'Submitted — awaiting playlist review',needs_information:'Needs information',cleared_for_release:'Cleared for Release',ready_for_labelcaster:'Admin approved — awaiting Labelcaster delivery',monitoring:'Delivered — Royalty Monitoring',approved:'Playlist approved',removed:'Removed from playlist'})[w.status]||w.status;}
 async function refresh(){
  if(!session?.user||loading)return;loading=true;
  try{
   state=await window.releaseWorkflowApi('list');render();connect();
   if(admin&&seenEvents){const notice=(state.events||[]).find(e=>e.status==='cleared_for_release'&&!seenEvents.has(e.id));if(notice)toast('Cleared for Release — a release is waiting in Release Requests.');}
   seenEvents=new Set((state.events||[]).map(e=>e.id));
   for(const {panel} of panels.values())panel.querySelector('[data-sync-status]').textContent='Updated '+new Date().toLocaleTimeString()+'. Live updates enabled; automatic refresh every 15 seconds.';
  }catch(e){for(const {panel} of panels.values())panel.querySelector('[data-sync-status]').textContent='Refresh failed: '+e.message+' — showing last confirmed data.';}finally{loading=false}
 }
 function render(){
  const all=(state.workflows||[]).map(w=>({...w,release:state.releases.find(r=>r.id===w.release_id)})).filter(w=>w.release);
  for(const [id,{panel,button,title}] of panels){
   const rows=all.filter(w=>id==='submissionStatus'||(id==='playlistQueue'?w.destination==='playlist':id==='royaltyMonitoring'?w.destination==='release'&&!!w.monitoring_at:w.destination==='release'&&!w.monitoring_at));
   button.textContent=title+' ('+rows.length+(id==='releaseRequests'?' · '+rows.filter(w=>w.status==='cleared_for_release').length+' cleared':'')+')';
   panel.querySelector('[data-pipeline-rows]').innerHTML=rows.map(w=>{
    const r=w.release,job=(state.jobs||[]).find(j=>j.release_id===r.id&&j.destination==='Labelcaster');
    let controls='';
    if(admin){
     controls='<button class="ghost" data-pipeline-action="media">Listen, view & download</button>';
     if(w.destination==='playlist'&&w.status==='submitted')controls+='<button class="primary" data-pipeline-action="approve_playlist">Approve playlist submission</button>';
     if(w.destination==='playlist'&&['submitted','approved'].includes(w.status))controls+='<button class="danger" data-pipeline-action="remove_playlist">Remove from queue / playlist</button>';
     if(w.destination==='release'&&w.status==='cleared_for_release')controls+='<button class="primary" data-pipeline-action="authorize">Approve for manual Labelcaster delivery</button><button class="ghost" data-pipeline-action="send">Approve & send using configured API</button>';
     if(w.destination==='release'&&w.status==='ready_for_labelcaster')controls+='<button class="ghost" data-pipeline-action="package">Download Labelcaster metadata package</button><button class="primary" data-pipeline-action="record_delivery">Confirm actual Labelcaster delivery</button>';
    }else if(w.status==='needs_information')controls='<button class="primary" data-pipeline-action="fix">Open Fix Release</button>';
    const events=(state.events||[]).filter(e=>e.release_id===r.id).slice(0,5);
    return '<article class="card" data-pipeline-release="'+esc(r.id)+'" style="margin:16px 0"><h3>'+esc(r.title)+' · '+esc(r.primary_artist)+'</h3><strong>'+esc(['denied','rejected','archived'].includes(r.status)?r.status:label(w))+'</strong><p>Destination: '+esc(w.destination)+' · Release date: '+esc(r.release_date||'Not applicable / pending')+'</p>'+(w.destination==='release'?'<p>UPC: '+esc(w.upc_readiness)+'</p><p>Labelcaster: '+esc(job?.status||'Not delivered')+' '+esc(w.labelcaster_reference||job?.provider_reference||'')+'</p><p>'+esc(job?.error_message||'')+'</p>':'')+(w.missing_items?.length?'<ul>'+w.missing_items.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'')+(w.monitoring_at?'<p>Royalty Monitoring started '+esc(new Date(w.monitoring_at).toLocaleString())+'. Reports and registrations are tracked separately; no earnings or registration completion are assumed.</p>':'')+'<div class="actions">'+controls+'</div><div data-pipeline-media></div><details><summary>Confirmed status history</summary>'+events.map(e=>'<p>'+esc(new Date(e.created_at).toLocaleString())+' — '+esc(e.message)+'</p>').join('')+'</details></article>';
   }).join('')||'<p>No submissions in this box.</p>';
   panel.querySelectorAll('[data-pipeline-action]').forEach(b=>b.onclick=()=>act(b));
  }
 }
 async function act(button){
  const card=button.closest('[data-pipeline-release]'),id=card.dataset.pipelineRelease,action=button.dataset.pipelineAction;
  if(action==='fix'){showPanel('releaseCorrections');await window.loadReleaseWorkflow();return;}
  button.disabled=true;
  try{
   if(action==='media'){
    const {data,error}=await client.functions.invoke('release-approval-desk',{body:{action:'media',release_id:id}});if(error||data.error)throw new Error(data?.error||error.message);
    card.querySelector('[data-pipeline-media]').innerHTML=data.files.map(f=>'<p><a target="_blank" rel="noopener" href="'+esc(f.download_url)+'">Download '+esc(f.name)+'</a></p>'+(['artwork','cover_art','cover_artwork'].includes(f.type)?'<img alt="Cover artwork" style="max-width:220px" src="'+esc(f.preview_url)+'">':'<audio controls preload="none" src="'+esc(f.preview_url)+'"></audio>')).join('');return;
   }
   if(action==='package'){
    const r=state.releases.find(r=>r.id===id),paperwork=await window.releaseWorkflowApi('paperwork',{release_id:id});
    const packet={schema:'ODIIN_LABELCASTER_MANUAL_V1',release:r,tracks:paperwork.tracks,agreement_pdf:paperwork.download_url,identifier_request:r.upc?'Preserve existing UPC':'Labelcaster to assign UPC',note:'Download uploaded audio and artwork from this release. This export is not proof of delivery.'};
    const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));link.download='ODIIN-Labelcaster-'+id+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);return;
   }
   if(!confirm('Confirm '+action.replaceAll('_',' ')+' for this submission?'))return;
   if(action==='send'){await window.approveAndDeliverRelease(id);await refresh();return;}
   let reference=null;
   if(action==='record_delivery'){reference=prompt('Enter the actual Labelcaster delivery confirmation/reference. Do not enter a planned delivery or an upload attempt.');if(!reference?.trim())return;}
   await window.releaseWorkflowApi(action,{release_id:id,reference});toast('Saved. The artist status has been updated.');await refresh();await window.loadReleaseAgents?.();
  }catch(e){toast(e.message,true)}finally{button.disabled=false}
 }
 function connect(){
  if(userId===session.user.id)return;
  if(channel)client.removeChannel(channel);userId=session.user.id;
  channel=client.channel('pipeline-'+userId);
  for(const table of ['odiin_submission_workflow','odiin_workflow_events','distribution_jobs']){
   const config={event:'*',schema:'public',table};if(!admin)config.filter='artist_id=eq.'+userId;
   channel.on('postgres_changes',config,()=>{clearTimeout(timer);timer=setTimeout(()=>{refresh();window.loadReleaseAgents?.();},300)});
  }channel.subscribe();
 }
 const previous=admin?loadAll:loadReleases;
 if(admin)loadAll=async function(){await previous();await refresh()};else loadReleases=async function(){await previous();await refresh()};
 setInterval(()=>{if(document.visibilityState==='visible'&&session?.user)void refresh()},15000);
 window.loadSubmissionPipeline=refresh;
})();
