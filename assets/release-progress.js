(() => {
  async function loadProgress(){
    if(!session?.user||!releases?.length||!$('catalogRows'))return;
    const ids=releases.map(r=>r.id);
    const [{data:jobs,error},{data:tracks,error:trackError},{data:identifiers,error:idError}]=await Promise.all([
      client.from('distribution_jobs').select('*').in('release_id',ids),
      client.from('release_tracks').select('release_id,recordings(id,isrc)').in('release_id',ids),
      client.from('releases').select('id,upc').in('id',ids)
    ]);
    if(error||trackError||idError)return;
    $('catalogRows').querySelectorAll('.release-progress-row').forEach(row=>row.remove());
    const rows=[...$('catalogRows').querySelectorAll('tr')];
    releases.forEach((release,index)=>{
      if(!rows[index])return;
      const label=(jobs||[]).find(j=>j.release_id===release.id&&String(j.destination).toLowerCase().includes('labelcaster'));
      const upc=(identifiers||[]).find(r=>r.id===release.id)?.upc;
      const isrc=(tracks||[]).filter(t=>t.release_id===release.id).map(t=>t.recordings?.isrc).filter(Boolean).join(', ');
      const row=document.createElement('tr');row.className='release-progress-row';
      row.innerHTML='<td colspan="4"><details><summary>Release delivery progress</summary><div class="card"><p><strong>Metadata & ISRC:</strong> '+escapeHtml(isrc||'Metadata agent pending')+'</p><p><strong>ODIIN administrator:</strong> '+escapeHtml(release.status)+'</p><p><strong>Labelcaster delivery:</strong> '+escapeHtml(label?.status||'Waiting for admin approval')+' '+escapeHtml(label?.provider_reference||'')+'</p><p>'+escapeHtml(label?.error_message||'')+'</p><p><strong>UPC:</strong> '+escapeHtml(upc||'Awaiting Labelcaster assignment after delivery — not an approval blocker')+'</p><p>Royalty reporting and registrations are tracked separately and do not hold up this release.</p></div></details></td>';
      rows[index].after(row);
    });
  }
  const previous=loadReleases;loadReleases=async function(){await previous();await loadProgress()};
  document.querySelector('[data-panel="catalog"]')?.addEventListener('click',()=>void loadProgress());
})();
