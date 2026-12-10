(()=>{
 let profiles=[],recordings=[],registrations=[],search='';
 const unresolved=new Set(['information_needed','needs_metadata','blocked','error','rejected','conflict','ready']);
 const missingFor=recording=>[
  !recording.owner_artist_id&&'artist match',!recording.title&&'song title',!recording.primary_artist&&'recording artist',
  !recording.isrc&&'ISRC',!recording.genre&&'genre',!recording.language&&'language',!recording.master_path&&'audio master'
 ].filter(Boolean);
 const profileName=id=>profiles.find(row=>row.id===id)?.artist_name||'Unassigned';
 const option=(value,label,selected)=>`<option value="${esc(value)}" ${String(value)===String(selected)?'selected':''}>${esc(label)}</option>`;
 const match=value=>JSON.stringify(value).toLowerCase().includes(search);
 function updateStats(){
  const metadata=(window.odiinMetadataQueue||[]).filter(row=>!['completed','submitted'].includes(row.status));
  const songIssues=recordings.filter(row=>missingFor(row).length);
  const registrationIssues=registrations.filter(row=>unresolved.has(row.status)||(row.missing_fields||[]).length);
  $('errorUnassigned').textContent=recordings.filter(row=>!row.owner_artist_id).length;
  $('errorMetadata').textContent=songIssues.length+metadata.length;
  $('errorRegistrations').textContent=registrationIssues.length;
  $('errorTotal').textContent=songIssues.length+metadata.length+registrationIssues.length;
 }
 function renderSongs(){
  const rows=recordings.filter(row=>match({...row,artist:profileName(row.owner_artist_id),missing:missingFor(row)}));
  $('songErrorRows').innerHTML=rows.length?rows.map(row=>{const missing=missingFor(row);return `<article class="card admin-item"><div class="head"><div><h3>${esc(row.title||'Untitled song')}</h3><p class="muted">${esc(profileName(row.owner_artist_id))} · ${esc(row.primary_artist||'Recording artist missing')} · ${esc(row.isrc||'ISRC missing')}</p></div>${missing.length?'<span class="badge bad">Needs correction</span>':'<span class="badge good">Complete</span>'}</div><p><strong>${missing.length?'Missing':'Metadata'}:</strong> ${esc(missing.join(', ')||'General song information is complete.')}</p><button class="primary" type="button" data-fix-song="${row.id}">Open and edit song</button></article>`}).join(''):'<p class="muted">No songs match this search.</p>';
  document.querySelectorAll('[data-fix-song]').forEach(button=>button.onclick=()=>openSong(button.dataset.fixSong));
 }
 function renderRegistrations(){
  const rows=registrations.filter(row=>match({...row,artist:profileName(row.artist_id),recording:recordings.find(item=>item.id===row.recording_id)}));
  $('registrationErrorRows').innerHTML=rows.length?rows.map(row=>{const song=recordings.find(item=>item.id===row.recording_id);const open=unresolved.has(row.status)||(row.missing_fields||[]).length;return `<article class="card admin-item"><div class="head"><div><h3>${esc(row.agency)} — ${esc(row.registration_type.replaceAll('_',' '))}</h3><p class="muted">${esc(profileName(row.artist_id))} · ${esc(song?.title||'Song not matched')}</p></div><span class="badge ${open?'bad':'good'}">${esc(row.status.replaceAll('_',' '))}</span></div><p><strong>Missing:</strong> ${esc((row.missing_fields||[]).join(', ')||'No missing fields listed')}</p><button class="primary" type="button" data-fix-registration="${row.id}">Open and correct registration</button></article>`}).join(''):'<p class="muted">No registrations match this search.</p>';
  document.querySelectorAll('[data-fix-registration]').forEach(button=>button.onclick=()=>openRegistration(button.dataset.fixRegistration));
 }
 function render(){renderSongs();renderRegistrations();updateStats()}
 function openSong(id){
  const row=recordings.find(item=>item.id===id);if(!row)return;
  editor('Fix song — '+(row.title||'Untitled'),field('owner_artist_id','Match to artist',row.owner_artist_id,'text',profiles.map(profile=>[profile.id,`${profile.artist_name} · ${profile.odiin_artist_id||profile.id}`]))+field('title','Song title',row.title||'')+field('primary_artist','Recording artist',row.primary_artist||'')+field('isrc','ISRC',row.isrc||'')+field('genre','Genre',row.genre||'')+field('language','Language',row.language||'')+field('explicit','Explicit lyrics',String(Boolean(row.explicit)),'text',[['false','No'],['true','Yes']])+`<div class="notice ${row.master_path?'':'bad'}"><strong>Audio master:</strong> ${row.master_path?'Attached':'Missing — upload a replacement from Music & Uploads → Uploaded files.'}</div>`,async values=>{await adminApi('recording_fix',{id,values:{...values,explicit:values.explicit==='true'}});await load();toast('Song metadata and artist match saved.');},'Save song corrections');
 }
 function openRegistration(id){
  const row=registrations.find(item=>item.id===id);if(!row)return;
  const types=['composition','mechanical','performance','sound_recording','neighboring_rights','content_id','distribution','movie_delivery'];
  const statuses=['information_needed','ready','submitted','accepted','rejected','blocked','withdrawn','completed'];
  editor('Fix registration — '+row.agency,field('artist_id','Artist',row.artist_id,'text',profiles.map(profile=>[profile.id,profile.artist_name]))+field('recording_id','Match to song',row.recording_id||'','text',[['','No song selected'],...recordings.map(recording=>[recording.id,`${recording.title} — ${profileName(recording.owner_artist_id)}`])])+field('agency','Agency / platform',row.agency)+field('registration_type','Registration type',row.registration_type,'text',types)+field('status','Status',row.status,'text',statuses)+field('external_reference','Confirmation / reference',row.external_reference||'')+field('missing_fields','Missing information',(row.missing_fields||[]).join(', '))+field('notes','Notes',row.notes||'','textarea'),async values=>{values.missing_fields=values.missing_fields.split(',').map(item=>item.trim()).filter(Boolean);await adminApi('registration_fix',{id,values});await load();toast('Registration correction saved.');},'Save registration correction');
 }
 async function load(){
  if(typeof session==='undefined'||!session?.user)return;
  const [profileResult,recordingResult,registrationResult]=await Promise.all([
   client.from('artist_profiles').select('id,odiin_artist_id,artist_name,legal_name').order('artist_name'),
   client.from('recordings').select('*').is('archived_at',null).order('title'),
   client.from('registration_cases').select('*').order('updated_at',{ascending:false})
  ]);
  const error=profileResult.error||recordingResult.error||registrationResult.error;if(error)throw error;
  profiles=profileResult.data||[];recordings=recordingResult.data||[];registrations=registrationResult.data||[];render();
 }
 $('errorSearch').oninput=event=>{search=event.target.value.trim().toLowerCase();render()};
 $('refreshErrorCenter').onclick=async()=>{try{await Promise.all([load(),window.loadMetadataCorrectionQueue?.()]);toast('Error dashboard refreshed.')}catch(error){toast(error.message,true)}};
 document.querySelector('[data-view="fixErrors"]')?.addEventListener('click',()=>Promise.all([load(),window.loadMetadataCorrectionQueue?.()]).catch(error=>toast(error.message,true)));
 document.addEventListener('odiin:metadata-queue-loaded',updateStats);
 window.loadErrorCenter=load;
})();
