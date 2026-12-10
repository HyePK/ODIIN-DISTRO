(() => {
  let importState={batches:[],current:null};
  const exactMoney=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:8}).format(Number(value)||0);
  const number=value=>new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(Number(value)||0);
  const importApi=async body=>{const {data,error}=await client.functions.invoke('labelcaster-royalty-import',{body});if(error||data?.error)throw new Error(data?.error||error.message);return data};
  const statusLabel=status=>badge(status==='exact_isrc'||status==='verified_alias'?'matched':status);

  function renderHistory(){
    const rows=importState.batches;
    $('labelcasterImportHistory').innerHTML=rows.length?rows.map(batch=>`<button class="ghost" type="button" data-import-batch="${batch.id}"><strong>${esc(batch.source_filename)}</strong><br><small>${esc(batch.report_period_start||'Period pending')} – ${esc(batch.report_period_end||'Period pending')} · ${Number(batch.row_count||0).toLocaleString()} rows · ${esc(batch.status)}</small></button>`).join(''):'<p class="muted">No Labelcaster imports yet.</p>';
    $('labelcasterCorrection').innerHTML='<option value="">New statement — not a correction</option>'+rows.filter(batch=>batch.status==='approved').map(batch=>`<option value="${batch.id}">${esc(batch.source_filename)} · ${esc(batch.report_period_start)}–${esc(batch.report_period_end)}</option>`).join('');
    document.querySelectorAll('[data-import-batch]').forEach(button=>button.onclick=()=>openBatch(button.dataset.importBatch));
  }

  function groupControls(group,data){
    if(!['suggested_metadata','unmatched'].includes(group.status))return `<p class="muted">${esc(group.recording_title?`${group.recording_title} · ${group.artist_name||group.recording_artist}`:group.status==='duplicate'?'Already imported; this transaction will not post again.':'Verified against ODIIN catalog metadata.')}</p>`;
    const options=data.catalog.map(recording=>`<option value="${recording.id}" ${recording.id===group.candidate_recording_id?'selected':''}>${esc(recording.title)} · ${esc(recording.artist_name||recording.primary_artist)} · ${esc(recording.isrc||'ISRC pending')}</option>`).join('');
    return `<div class="import-group-controls"><select aria-label="ODIIN recording for ${esc(group.track_title)}" data-match-select="${esc(group.isrc||'')}"><option value="">Choose verified ODIIN recording</option>${options}</select><button class="ghost" type="button" data-verify-isrc="${esc(group.isrc||'')}">Verify match</button></div>`;
  }

  function renderReview(data){
    importState.current=data;const batch=data.batch,unresolved=Number(batch.suggested_count||0)+Number(batch.unmatched_count||0),difference=Math.abs(Number(batch.reconciliation_difference||0));
    $('labelcasterReview').classList.remove('hidden');$('labelcasterReviewTitle').textContent=batch.source_filename;$('labelcasterReviewMeta').textContent=`${batch.report_period_start} through ${batch.report_period_end} · ${Number(batch.row_count).toLocaleString()} source rows · imported ${new Date(batch.created_at).toLocaleString()}`;
    $('labelcasterImportSummary').innerHTML=[['Source gross',batch.source_gross_amount],['Commission',batch.source_commission_amount],['Source net',batch.source_net_amount],['Artist split',batch.source_artist_split_amount],['Difference',batch.reconciliation_difference],['Transactions',batch.unique_transaction_count,null]].map(([label,value,currency=true])=>`<div class="stat"><span>${label}</span><strong class="exact-money">${currency===null?Number(value||0).toLocaleString():exactMoney(value)}</strong></div>`).join('');
    const warnings=[];if(difference>.000000000001)warnings.push(`<div class="notice bad import-warning"><strong>Calculation difference:</strong> ${exactMoney(batch.reconciliation_difference)}. Approval is blocked until the source totals reconcile.</div>`);if(batch.unmatched_count)warnings.push(`<div class="notice bad import-warning"><strong>Unmatched ISRCs:</strong> ${Number(batch.unmatched_count).toLocaleString()} rows require a catalog selection.</div>`);if(batch.suggested_count)warnings.push(`<div class="notice import-warning"><strong>Metadata suggestions:</strong> ${Number(batch.suggested_count).toLocaleString()} rows match title and artist, but the ISRC still needs administrator verification.</div>`);if(batch.duplicate_count)warnings.push(`<div class="notice import-warning"><strong>Duplicate transactions:</strong> ${Number(batch.duplicate_count).toLocaleString()} rows are preserved but will not post again.</div>`);if(batch.correction_count)warnings.push(`<div class="notice import-warning"><strong>Corrections:</strong> ${Number(batch.correction_count).toLocaleString()} revised rows will post only their difference.</div>`);if(!warnings.length)warnings.push('<div class="notice"><strong>Ready for approval:</strong> Source totals reconcile and every transaction has a verified catalog match.</div>');$('labelcasterWarnings').innerHTML=warnings.join('');
    $('labelcasterMatchGroups').innerHTML=data.groups.map(group=>`<article class="import-group"><div class="import-group-head"><div><h3>${esc(group.track_title||'Untitled recording')}</h3><p class="muted">${esc(group.track_artist||'Artist missing')} · ${esc(group.isrc||'ISRC missing')} · ${Number(group.row_count).toLocaleString()} transactions</p></div><div>${statusLabel(group.status)}</div></div><div class="grid grid4"><div><small class="muted">Units</small><br><strong>${number(group.units)}</strong></div><div><small class="muted">Source net</small><br><strong>${exactMoney(group.source_net)}</strong></div><div><small class="muted">Artist reported</small><br><strong>${exactMoney(group.artist_amount)}</strong></div><div><small class="muted">Posting amount</small><br><strong>${exactMoney(group.posting_amount)}</strong></div></div>${groupControls(group,data)}</article>`).join('')||'<div class="empty">This import has no transaction groups.</div>';
    document.querySelectorAll('[data-verify-isrc]').forEach(button=>button.onclick=()=>verifyGroup(button));
    $('approveLabelcasterImport').disabled=batch.status!=='review'||unresolved>0||difference>.000000000001;$('rejectLabelcasterImport').disabled=batch.status!=='review';
    if(batch.status!=='review'){$('approveLabelcasterImport').textContent=batch.status==='approved'?'Approved — no payout issued':'Approve into ledger';}
    else $('approveLabelcasterImport').textContent='Approve into ledger';
  }

  async function verifyGroup(button){
    const isrc=button.dataset.verifyIsrc,select=document.querySelector(`[data-match-select="${CSS.escape(isrc)}"]`),recordingId=select?.value;if(!recordingId)return toast('Choose the verified ODIIN recording.',true);
    button.disabled=true;try{renderReview(await importApi({action:'verify',batchId:importState.current.batch.id,isrc,recordingId}));await loadLabelcasterImports(false);toast('ISRC match verified for this import and future Labelcaster statements.')}catch(error){toast(error.message,true)}finally{button.disabled=false}
  }

  async function openBatch(batchId){
    try{renderReview(await importApi({action:'batch',batchId}));showView('royaltyImport')}catch(error){toast(error.message||'Import review could not be loaded.',true)}
  }

  async function loadLabelcasterImports(showError=true){
    if(!session?.user||session.user.app_metadata?.role!=='admin'||!$('labelcasterImportHistory'))return;
    try{const data=await importApi({action:'list'});importState.batches=data.batches||[];renderHistory()}catch(error){if(showError)toast(error.message||'Labelcaster import history could not be loaded.',true)}
  }

  $('labelcasterImportForm').onsubmit=async event=>{
    event.preventDefault();const file=$('labelcasterCsv').files?.[0],button=$('labelcasterUploadButton');if(!file)return toast('Choose a Labelcaster CSV file.',true);if(file.size>5_000_000)return toast('The CSV must be 5 MB or smaller.',true);
    button.disabled=true;$('labelcasterUploadStatus').textContent='Reading and validating the statement…';
    try{const data=await importApi({action:'preview',filename:file.name,csvText:await file.text(),correctionOf:$('labelcasterCorrection').value||null});renderReview(data);await loadLabelcasterImports(false);$('labelcasterUploadStatus').textContent=data.duplicate_file?'This exact source file was already imported. The existing review is shown.':'Statement preserved and analyzed. Review every alert before approval.';toast(data.duplicate_file?'Existing import opened.':'Labelcaster statement is ready for administrator review.')}catch(error){$('labelcasterUploadStatus').textContent='The statement was not imported.';toast(error.message||'The Labelcaster statement could not be analyzed.',true)}finally{button.disabled=false}
  };
  $('approveLabelcasterImport').onclick=async()=>{
    const batch=importState.current?.batch;if(!batch||batch.status!=='review')return;if(!confirm('Approve this reviewed Labelcaster statement into reported earnings and the accounting ledger? This does not issue a payout.'))return;
    const button=$('approveLabelcasterImport');button.disabled=true;try{const data=await importApi({action:'approve',batchId:batch.id});renderReview(data);await Promise.all([loadLabelcasterImports(false),window.loadRoyaltyHub?.()]);toast('Reported earnings and outstanding obligations were updated. No payout was issued.')}catch(error){toast(error.message||'The import could not be approved.',true)}finally{button.disabled=false}
  };
  $('rejectLabelcasterImport').onclick=async()=>{
    const batch=importState.current?.batch;if(!batch||batch.status!=='review')return;const reason=prompt('Reason for rejecting this import:','Incorrect or incomplete statement');if(!reason)return;
    const button=$('rejectLabelcasterImport');button.disabled=true;try{await importApi({action:'reject',batchId:batch.id,reason});await loadLabelcasterImports(false);renderReview(await importApi({action:'batch',batchId:batch.id}));toast('Import rejected. Original history was preserved.')}catch(error){toast(error.message,true)}finally{button.disabled=false}
  };
  $('refreshLabelcasterImports').onclick=()=>loadLabelcasterImports().then(()=>toast('Labelcaster imports refreshed.'));
  document.querySelector('[data-view="royaltyImport"]')?.addEventListener('click',()=>loadLabelcasterImports());
  window.loadLabelcasterImports=loadLabelcasterImports;
  const previousLoadAll=loadAll;loadAll=async function(){await previousLoadAll();await loadLabelcasterImports(false)};
})();

