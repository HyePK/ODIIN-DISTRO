(()=>{
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#039;','"':'&quot;'}[c]));
let checks=[],messages=[];
const statusLabel=s=>({verified:'VERIFIED',waiting:'WAITING',warning:'ACTION NEEDED',blocked:'BLOCKED',not_applicable:'N/A'}[s]||s);
async function scan(releaseId){const {error}=await client.rpc('doctor_odiin_scan_release',{target_release:releaseId});if(error)throw error;}
function selectedRelease(){return $('doctorReleaseSelect')?.value||''}
function render(){
 const releaseId=selectedRelease(),rows=checks.filter(x=>x.release_id===releaseId),thread=messages.filter(x=>!x.release_id||x.release_id===releaseId);
 $('doctorVerified').textContent=rows.filter(x=>x.status==='verified').length;
 $('doctorWaiting').textContent=rows.filter(x=>x.status==='waiting').length;
 $('doctorArtistIssues').textContent=rows.filter(x=>['blocked','warning'].includes(x.status)&&x.responsible_party==='artist').length;
 $('doctorAdminIssues').textContent=rows.filter(x=>['blocked','warning'].includes(x.status)&&x.responsible_party!=='artist').length;
 $('doctorChecks').innerHTML=rows.length?`<div class="doctor-release card"><h3>${esc(releases.find(r=>r.id===releaseId)?.title||'Release')} · Delivery Health Checklist</h3><div class="doctor-checks">${rows.map(x=>`<article class="doctor-check"><strong class="doctor-status-${esc(x.status)}">${statusLabel(x.status)}</strong><div><strong>${esc(x.title)}</strong><div class="muted">${esc(x.details)}</div>${x.corrective_action?`<p><b>What to do:</b> ${esc(x.corrective_action)}</p>`:''}<span class="tiny">Stage: ${esc(x.stage)} · Responsible: ${esc(x.responsible_party)} · Checked ${new Date(x.checked_at).toLocaleString()}</span></div></article>`).join('')}</div></div>`:'<div class="notice warn">No health record exists yet. Select “Run health check.”</div>';
 $('doctorMessages').innerHTML=thread.length?thread.map(m=>`<article class="doctor-message ${esc(m.sender_kind)}"><span class="tiny">${m.sender_kind==='doctor'?'DOCTOR ODIIN':m.sender_kind==='admin'?'ODIIN ADMIN':'YOU'} · ${new Date(m.created_at).toLocaleString()}</span><strong>${esc(m.subject)}</strong><div>${esc(m.body).replaceAll('\n','<br>')}</div></article>`).join(''):'<p class="muted">No release-health messages yet.</p>';
}
async function loadDoctor(run=false){
 if(!session)return;
 const releaseId=selectedRelease()||releases[0]?.id;
 if(run&&releaseId)await scan(releaseId);
 const [{data:c,error:ce},{data:m,error:me}]=await Promise.all([
  client.from('doctor_odiin_health_checks').select('*').order('checked_at',{ascending:false}),
  client.from('doctor_odiin_messages').select('*').order('created_at',{ascending:true}).limit(500)
 ]);if(ce||me)throw ce||me;checks=c||[];messages=m||[];
 const previous=$('doctorReleaseSelect').value;$('doctorReleaseSelect').innerHTML=releases.map(r=>`<option value="${esc(r.id)}">${esc(r.title)} · ${esc(r.status)}</option>`).join('')||'<option value="">No releases</option>';$('doctorReleaseSelect').value=releases.some(r=>r.id===previous)?previous:(releaseId||'');render();
}
$('doctorReleaseSelect').onchange=render;
$('doctorRefresh').onclick=async()=>{const b=$('doctorRefresh');b.disabled=true;try{await loadDoctor(true);toast('DOCTOR ODIIN completed the release-health check.')}catch(e){toast(e.message||'The health check could not finish.',true)}finally{b.disabled=false}};
$('doctorMessageForm').onsubmit=async e=>{e.preventDefault();const body=$('doctorMessageBody').value.trim(),releaseId=selectedRelease();if(!body)return;const {error}=await client.from('doctor_odiin_messages').insert({artist_id:session.user.id,release_id:releaseId||null,sender_kind:'artist',sender_id:session.user.id,severity:'info',subject:'Artist reply',body});if(error)return toast(error.message,true);$('doctorMessageBody').value='';await loadDoctor();toast('Message sent. ODIIN administration was alerted.')};
const priorShow=window.showPanel||showPanel;window.showPanel=showPanel=function(id){const result=priorShow(id);if(result!==false&&id==='doctor')loadDoctor().catch(e=>toast(e.message,true));return result};
window.loadDoctor=loadDoctor;
})();
