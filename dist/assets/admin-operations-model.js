(function(root){
 const stopped=r=>['rejected','takedown','archived','denied'].includes(r.status);
 function lane(r,w){
  if(stopped(r))return 'closed';
  if(!w)return 'issues';
  if(w.destination==='playlist')return 'playlist';
  if(w.status==='monitoring'&&w.delivered_at&&w.monitoring_at&&w.labelcaster_reference)return 'monitoring';
  if(w.status==='ready_for_labelcaster'&&['approved','scheduled','live'].includes(r.status))return 'delivery';
  if(w.status==='cleared_for_release'&&!(w.missing_items||[]).length)return 'releases';
  return 'issues';
 }
 const labels={closed:'Closed / not distributing',issues:'Needs correction',releases:'Cleared for Release',delivery:'Approved · delivery confirmation needed',monitoring:'Completed · monitoring active',playlist:'Playlist review'};
 function rows(data){return(data.releases||[]).filter(r=>!r.is_sandbox).map(r=>{const w=(data.workflows||[]).find(w=>w.release_id===r.id);return {release:r,workflow:w,lane:lane(r,w)};});}
 function matches(row,data,query){const tracks=(data.tracks||[]).filter(t=>t.release_id===row.release.id).map(t=>(data.recordings||[]).find(r=>r.id===t.recording_id));return [row.release.title,row.release.primary_artist,row.release.upc,...tracks.map(t=>t?.isrc)].join(' ').toLowerCase().includes(query.toLowerCase());}
 const model={lane,labels,rows,matches};root.ODIINAdminModel=model;if(typeof module!=='undefined')module.exports=model;
})(globalThis);
