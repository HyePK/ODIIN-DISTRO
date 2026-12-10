(() => {
  const nav = document.querySelector('.nav');
  const button = document.createElement('button');
  button.dataset.view = 'releaseDesk';
  button.textContent = 'Release Approvals';
  nav.insertBefore(button, nav.children[1]);
  const section = document.createElement('section');
  section.id = 'releaseDesk'; section.className = 'view';
  section.innerHTML = '<div class="head"><div><div class="eyebrow">RELEASES ONLY</div><h2>Release Approvals</h2><p class="muted">Agent readiness checks metadata, files, ISRCs, ownership and the signed PDF agreement. At 100%, a submitted release automatically appears in the approval box. Human approval is always required.</p></div><button class="ghost" id="refreshReleaseDesk">Refresh releases</button></div><div class="notice">Approval starts a Labelcaster delivery attempt. Only an actual provider acknowledgement counts as received. Missing credentials or delivery conflicts remain visible here; approval does not mean a release is live worldwide.</div><div class="row" style="margin:16px 0"><label>Show <select id="releaseDeskFilter"><option value="ready">Approval box — 100% ready</option><option value="approved">Approved releases</option><option value="attention">Needs agent corrections</option></select></label><span id="releaseDeskCounts" role="status"></span></div><div id="releaseDeskRows"></div>';
  document.querySelector('.content').append(section);
  titles.releaseDesk = 'Release approvals';
  button.onclick = () => { showView('releaseDesk'); refresh(); };
  $('refreshReleaseDesk').onclick = refresh;
  $('releaseDeskFilter').onchange = () => window.renderReleaseDesk();
  let refreshing = false;
  async function refresh() {
    if (refreshing || !session?.user || session.user.app_metadata?.role !== 'admin') return;
    refreshing = true;
    try { await window.loadReleaseAgents(); } catch (error) { toast(error.message, true); }
    finally { refreshing = false; }
  }
  async function call(action, release_id) {
    const {data,error} = await client.functions.invoke('release-approval-desk',{body:{action,release_id}});
    if (error || data?.error) {
      let message = data?.error;
      if (!message && error?.context?.json) { try { message = (await error.context.json()).error; } catch {} }
      throw new Error(message || error?.message || 'The release operation failed.');
    }
    return data;
  }
  window.approveAndDeliverRelease = async function(id, retry = false) {
    const result = await call(retry ? 'retry_delivery' : 'approve',id);
    const delivery = result.delivery || {};
    const status = delivery.status || 'unconfirmed';
    toast(result.delivery_ok ? 'Approved. Labelcaster delivery status: ' + status : 'Approval saved. Labelcaster delivery needs attention: ' + (delivery.error || delivery.next_action || status), !result.delivery_ok);
    await refresh();
    return result;
  };
  window.renderReleaseDesk = function() {
    const data = window.releaseDeskData;
    if (!data) return;
    const rows = data.releases.filter(r => !r.is_sandbox).map(release => ({release,readiness:window.ODIINReleaseReadiness(release,data)}));
    const ready = rows.filter(x => x.release.status === 'review' && x.readiness.ready && data.workflows?.some(w=>w.release_id===x.release.id&&w.status==='cleared_for_release'));
    const approved = rows.filter(x => ['approved','delivered','live'].includes(x.release.status));
    const attention = rows.filter(x => ['draft','review'].includes(x.release.status) && !x.readiness.ready);
    $('releaseDeskCounts').textContent = ready.length + ' ready · ' + approved.length + ' approved · ' + attention.length + ' need corrections';
    button.textContent = 'Release Approvals (' + ready.length + ')';
    const selected = {ready,approved,attention}[$('releaseDeskFilter').value] || ready;
    $('releaseDeskRows').innerHTML = selected.map(({release:r,readiness:s}) => {
      const assets = data.assets.filter(a => a.release_id === r.id);
      const tracks = data.tracks.filter(t => t.release_id === r.id).map(t => data.recordings.find(rec => rec.id === t.recording_id)).filter(Boolean);
      const job = data.jobs.find(j => j.release_id === r.id && String(j.destination).toLowerCase().includes('labelcaster'));
      return '<article class="card release-desk-card" data-desk-release="' + esc(r.id) + '" style="margin-bottom:16px"><div class="head"><div><h3>' + esc(r.title) + '</h3><p>' + esc(r.primary_artist) + ' · ' + esc(r.release_type) + ' · Release date: ' + esc(r.release_date || 'Missing') + '</p></div><strong>' + s.percent + '% agent readiness</strong></div><p>Status: ' + esc(r.status) + ' · UPC: ' + esc(r.upc || 'Awaiting Labelcaster assignment (not an approval blocker)') + '</p><p>' + tracks.map(t => esc(t.title) + ' · ISRC ' + esc(t.isrc || 'Missing')).join('<br>') + '</p><p>Attached media: ' + assets.filter(a => ['master','audio_master','artwork','cover_art'].includes(a.asset_type)).map(a => esc(a.asset_type) + ' (' + (Number(a.size_bytes || 0)/1048576).toFixed(1) + ' MB)').join(' · ') + '</p><div data-desk-media></div><p role="status">Labelcaster: <strong>' + esc(job?.status || 'Not submitted') + '</strong> ' + esc(job?.provider_reference || '') + '<br>' + esc(job?.error_message || '') + '</p>' + (!s.ready ? '<details><summary>Required corrections</summary><ul>' + s.checks.filter(c => !c.passed).map(c => '<li>' + esc(c.label) + '</li>').join('') + '</ul></details>' : '') + '<div class="actions"><button class="ghost" data-desk-action="media">Listen, view & download files</button>' + (r.status === 'review' && s.ready ? '<button class="primary" data-desk-action="approve">Approve & send to Labelcaster</button>' : '') + (r.status === 'approved' && !['processing','submitted','sent','accepted','complete','delivered','live'].includes(job?.status) ? '<button class="primary" data-desk-action="retry_delivery">Retry Labelcaster delivery</button>' : '') + '</div></article>';
    }).join('') || '<p class="muted">No releases in this box.</p>';
    section.querySelectorAll('[data-desk-action]').forEach(control => control.onclick = async () => {
      const card = control.closest('[data-desk-release]'), id = card.dataset.deskRelease;
      if (control.dataset.deskAction === 'approve' && !confirm('Approve this release and authorize sending its media and metadata to Labelcaster for distribution on its assigned release date?')) return;
      control.disabled = true;
      try {
        if (control.dataset.deskAction === 'media') {
          const {files} = await call('media',id);
          card.querySelector('[data-desk-media]').innerHTML = files.map(file => {
            if (![file.preview_url,file.download_url].every(url => { try { return new URL(url).protocol === 'https:'; } catch { return false; } })) return '';
            const art = ['artwork','cover_art'].includes(file.type);
            return '<div style="margin:16px 0">' + (art ? '<img src="' + esc(file.preview_url) + '" alt="Release cover art" style="max-width:220px;max-height:220px;object-fit:contain">' : '<audio controls preload="none" src="' + esc(file.preview_url) + '" style="max-width:100%"></audio>') + '<p><a class="ghost" href="' + esc(file.download_url) + '" download rel="noopener">Download ' + esc(art ? 'cover art' : 'uploaded song') + ' — ' + esc(file.name) + '</a></p></div>';
          }).join('') || '<p>No attached song or cover art was found.</p>';
        } else await window.approveAndDeliverRelease(id, control.dataset.deskAction === 'retry_delivery');
      } catch (error) { toast(error.message,true); } finally { control.disabled = false; }
    });
  };
  // Read-only refresh: never approves or submits during polling.
  setInterval(() => { if (document.visibilityState === 'visible' && section.classList.contains('active')) void refresh(); }, 15000);
})();
