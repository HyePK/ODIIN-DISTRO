// Synthetic SDK used only by local UI tests. Never loaded by the production admin page.
(function(){
 const r=(id,title,artist,status='review')=>({id,title,primary_artist:artist,artist_id:'artist-'+id,release_type:'Single',release_date:'2027-01-15',master_rights_owner:artist,status});
 const releases=[r('ready','Midnight Signal','Nia Vale'),r('fix','Golden Hour','Jules West'),r('delivery','New Ground','Indigo Lane','approved'),r('done','Clear Skies','Maya Reed','approved'),r('playlist','Weekend Motion','Sol Ellis')];
 const workflows=releases.map(r=>({release_id:r.id,artist_id:r.artist_id,destination:r.id==='playlist'?'playlist':'release',status:({ready:'cleared_for_release',fix:'needs_information',delivery:'ready_for_labelcaster',done:'monitoring',playlist:'submitted'})[r.id],missing_items:r.id==='fix'?['Release date','Master ownership']:[],...(r.id==='done'?{delivered_at:'2026-12-09T15:30:00Z',monitoring_at:'2026-12-09T15:30:00Z',labelcaster_reference:'SYNTHETIC-LC-0104'}:{})}));
const state={releases,workflows,recordings:releases.map(r=>({id:'rec-'+r.id,title:r.title,primary_artist:r.primary_artist,owner_artist_id:r.artist_id,isrc:'USQAX2600001',master_path:r.artist_id+'/'+r.id+'/master.wav'})),tracks:releases.map(r=>({release_id:r.id,recording_id:'rec-'+r.id})),jobs:[],assets:[],agreements:releases.map(r=>({release_id:r.id,status:'accepted',signature_name:r.primary_artist,signature_date:'2026-12-08',document_path:'qa-only.pdf'})),events:[],signing:[]};
 const session={user:{id:'synthetic-admin',email:'admin@example.invalid',app_metadata:{role:'admin'}}};
 const store={financial_account_summary:[{artist_id:'artist-done',reported_amount:122.40,paid_amount:20,outstanding_amount:102.40,pending_review_amount:34}],royalty_reporting_rollup:[{artist_id:'artist-done',title:'Clear Skies',isrc:'USQAX2600001',source:'Labelcaster',reported_amount:122.40,pending_amount:34,play_count:4832}],artist_profiles:releases.map(r=>({id:r.artist_id,artist_name:r.primary_artist}))};
 const mutations=[];let authListener;
 const client={auth:{getSession:async()=>({data:{session}}),onAuthStateChange:fn=>{authListener=fn},signInWithPassword:async()=>({data:{session}}),signOut:async()=>{authListener?.('SIGNED_OUT',null);return {}},resetPasswordForEmail:async()=>({}),updateUser:async()=>({})},functions:{invoke:async(name,{body})=>{
  if(name==='admin-manage'){
   if(body.action==='accounts')return {data:{users:releases.map(r=>({id:r.artist_id,email:r.primary_artist.toLowerCase().replace(/ /g,'.')+'@example.invalid',role:'artist',profile:{artist_name:r.primary_artist,account_status:'active',tier:'free'}}))}};
   if(body.action==='catalog')return {data:{...structuredClone(state),recordings:structuredClone(state.recordings.filter(r=>!r.archived_at)),global_playlists:[{id:'pl1',name:'Synthetic O-LIST',is_public:true}],global_playlist_tracks:[{id:'entry1',playlist_id:'pl1',recording_id:'rec-ready',artist_id:'artist-ready',position:0}],epks:[],epk_drafts:[],content_archive:[]}};
   if(body.action==='account_delete_status')return {data:{can_delete:true,can_close:true,blockers:[]}};
   if(body.action==='delete_recording'){const row=state.recordings.find(r=>r.id===body.id);if(body.confirm!=='DELETE')return {data:{error:'Type DELETE'}};row.archived_at=new Date().toISOString();row.master_path=null;}
   if(body.action==='media_read')return {data:{signedUrl:'https://example.invalid/synthetic-audio.wav'}};
   if(body.action==='media_list')return {data:{files:[]}};
   mutations.push(body.action);return {data:{ok:true}};
  }
  if(name==='release-workflow'){
   if(body.action==='list')return {data:structuredClone(state)};
   const w=workflows.find(w=>w.release_id===body.release_id),release=releases.find(r=>r.id===body.release_id);mutations.push(body.action);
   if(body.action==='authorize'){release.status='approved';w.status='ready_for_labelcaster';return {data:{status:w.status}};}
   if(body.action==='record_delivery'){w.status='monitoring';w.labelcaster_reference=body.reference;w.delivered_at=w.monitoring_at=new Date().toISOString();return {data:{status:'monitoring'}};}
   if(body.action==='approve_playlist'||body.action==='remove_playlist'){w.status=body.action==='approve_playlist'?'approved':'removed';return {data:{status:w.status}};}
   if(body.action==='save_metadata'){Object.assign(release,body.values);return {data:{saved:true}};}
   if(body.action==='check_metadata')return {data:{ready:w.status==='cleared_for_release'}};
   if(body.action==='paperwork')return {data:{release,tracks:state.recordings,agreement:{signature_name:release.primary_artist,signature_date:'2026-12-08'},download_url:'https://example.invalid/synthetic-agreement.pdf'}};
  }
  if(name==='labelcaster-royalty-import')return {data:body.action==='list'?{batches:[{id:'batch1',status:'review',source_filename:'SYNTHETIC Statement.csv',row_count:12,unmatched_count:0,money:{pending_approval_amount:34}}]}:{batch:{id:'batch1',status:'review',source_filename:'SYNTHETIC Statement.csv',row_count:12,unmatched_count:0},groups:[],catalog:[]}};
  if(name==='mogul-rights-import')return {data:{batches:[],royalties:[]}};
  if(name==='release-approval-desk')return {data:{files:[]}};
  return {data:{ok:true}};
}},from(table){let patch,op='read',filters=[];const q={select(){return this},async single(){return {data:state.recordings.find(r=>filters.every(f=>f(r))),error:null}},eq(k,v){filters.push(r=>r[k]===v);return this},neq(k,v){filters.push(r=>r[k]!==v);return this},update(v){patch=v;op='update';return this},insert(v){patch=v;op='insert';return this},then(resolve){const records=(table==='releases'?releases:store[table]||[]).filter(r=>filters.every(f=>f(r)));if(op==='update')records.forEach(r=>Object.assign(r,patch));if(op==='insert')mutations.push({table,patch});return Promise.resolve({data:records,error:null}).then(resolve)}};return q},channel(){const c={on(){return c},subscribe(){return c}};return c},removeChannel(){}};
 window.supabase={createClient:()=>client};window.syntheticAdminFixture={state,mutations};
})();
