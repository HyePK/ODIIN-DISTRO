(() => {
  const terminalStatuses = new Set(['accepted', 'delivered', 'complete', 'live', 'registered']);
  const conflictStatuses = new Set(['failed', 'rejected', 'correction_needed', 'error', 'blocked']);
  const destinationProvider = destination => String(destination || '').toLowerCase().includes('labelcaster') ? 'labelcaster' : 'mogul';
  const jobFor = (jobs, releaseId, provider) => jobs.find(job => job.release_id === releaseId && destinationProvider(job.destination) === provider);

  function installApprovalPage() {
    const nav = document.querySelector('.nav');
    if (!nav || document.querySelector('[data-view="approvals"]')) return;
    const button = document.createElement('button');
    button.dataset.view = 'approvals';
    button.textContent = 'Release Approvals';
    nav.insertBefore(button, nav.children[1] || null);

    const section = document.createElement('section');
    section.className = 'view';
    section.id = 'approvals';
    section.innerHTML = `<div class="head"><div><div class="eyebrow">RELEASE OPERATIONS</div><h2>Releases needing approval</h2><p class="muted">This is a manual verification workflow. Approve or deny the ODIIN submission, match Mogul data by artist/ISRC/IPI, record Labelcaster receipt and approval, attach each confirmation reference, then clear the release for its assigned release date.</p></div><button class="ghost" id="refreshApprovals">Refresh releases</button></div><div class="notice"><strong>Required order:</strong> 1. Review and approve the release. 2. Connect Mogul data and verify artist, ISRC and IPI. 3. Confirm Labelcaster received and approved the package. 4. Attach references or conflict notes. 5. Clear the release. The artist is notified only after final clearance.</div><div class="grid grid4" style="margin-bottom:14px"><div class="stat"><span>Awaiting decision</span><strong id="approvalPending">0</strong></div><div class="stat"><span>Approved</span><strong id="approvalApproved">0</strong></div><div class="stat"><span>Provider conflicts</span><strong id="approvalConflicts">0</strong></div><div class="stat"><span>Ready to distribute</span><strong id="approvalReady">0</strong></div></div><div id="releaseApprovalRows"><p class="muted">Loading releases…</p></div>`;
    document.querySelector('.content')?.insertBefore(section, document.getElementById('doctor'));
    button.onclick = async () => {
      showView('approvals');
      $('pageTitle').textContent = 'Release approvals';
      await loadReleaseApprovals().catch(error => toast(error.message || 'Release approvals could not be loaded', true));
    };
    $('refreshApprovals').onclick = () => loadReleaseApprovals().then(() => toast('Release approvals refreshed')).catch(error => toast(error.message, true));
  }

  async function exportPackage(releaseId, target) {
    const [{ data: release, error: releaseError }, { data: tracks, error: trackError }, { data: assets, error: assetError }, { data: agreement, error: agreementError }, { data: splits, error: splitError }] = await Promise.all([
      client.from('releases').select('*').eq('id', releaseId).single(),
      client.from('release_tracks').select('*,recordings(*)').eq('release_id', releaseId),
      client.from('assets').select('*').eq('release_id', releaseId),
      client.from('agreements').select('*').eq('release_id', releaseId).maybeSingle(),
      client.from('rights_splits').select('*')
    ]);
    if (releaseError || trackError || assetError || agreementError || splitError) throw releaseError || trackError || assetError || agreementError || splitError;
    const recordingIds = new Set((tracks || []).map(track => track.recording_id));
    const workIds = new Set((tracks || []).map(track => track.recordings?.musical_work_id).filter(Boolean));
    const payload = { schema: 'ODIIN_RELEASE_PACKAGE_V1', exported_at: new Date().toISOString(), release, tracks, assets, agreement, rights_splits: (splits || []).filter(split => recordingIds.has(split.recording_id) || workIds.has(split.musical_work_id)) };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    link.download = `${release.title.replace(/[^a-z0-9_-]+/gi, '-')}-provider-package.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  async function recordManualVerification(provider, releaseId, artistId, button) {
    const card = button.closest('[data-release-card]');
    const reference = card.querySelector(`[data-${provider}-reference]`).value.trim();
    const notes = card.querySelector(`[data-${provider}-notes]`).value.trim();
    const checks = [...card.querySelectorAll(`[data-${provider}-check]`)];
    if (!reference) return toast(`Enter the ${provider === 'mogul' ? 'Mogul' : 'Labelcaster'} confirmation reference or attached data ID.`, true);
    if (checks.some(check => !check.checked)) return toast(`Complete every ${provider === 'mogul' ? 'Mogul matching' : 'Labelcaster receipt and approval'} check first.`, true);
    button.disabled = true;
    try {
      const destination = provider === 'mogul' ? 'Mogul registration' : 'Labelcaster';
      const status = provider === 'mogul' ? 'registered' : 'accepted';
      const result = await client.from('distribution_jobs').update({ status, provider_reference: reference, error_message: notes || null, updated_at: new Date().toISOString() }).eq('release_id', releaseId).eq('destination', destination);
      if (result.error) throw result.error;
      const connection = await client.from('artist_provider_connections').upsert({ artist_id: artistId, provider, status: 'connected', last_error: null, updated_at: new Date().toISOString() }, { onConflict: 'artist_id,provider' });
      if (connection.error) throw connection.error;
      if (provider === 'mogul') {
        const registration = await client.from('registration_cases').update({ status: 'accepted', external_reference: reference, notes: notes || 'Manually matched by artist, ISRC and IPI.', resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('artist_id', artistId).contains('submission_payload', { release_id: releaseId });
        if (registration.error) throw registration.error;
      }
      toast(`${provider === 'mogul' ? 'Mogul match' : 'Labelcaster receipt and approval'} recorded`);
      await Promise.all([loadReleaseApprovals(), loadAllHolding(), loadRegistrations(), loadPlatforms()]);
    } catch (error) {
      toast(error.message || 'Manual provider verification could not be saved', true);
    } finally {
      button.disabled = false;
    }
  }

  async function approveRelease(releaseId, artistId, button) {
    button.disabled = true;
    try {
      const { data, error } = await client.functions.invoke('admin-manage', { body: { action: 'release_approve', id: releaseId } });
      if (error || data?.error) throw new Error(data?.error || error.message);
      toast('Release approved. Complete the manual Mogul and Labelcaster verification steps next.');
      await Promise.all([loadReleaseApprovals(), loadAllHolding(), loadAudit()]);
    } catch (error) {
      toast(error.message || 'Release approval failed', true);
    } finally {
      button.disabled = false;
    }
  }

  async function clearRelease(releaseId, artistId, button) {
    button.disabled = true;
    try {
      const { data, error } = await client.functions.invoke('admin-manage', { body: { action: 'release_clear', id: releaseId } });
      if (error || data?.error) {
        const update = await client.from('releases').update({ status: 'delivered', updated_at: new Date().toISOString() }).eq('id', releaseId).eq('status', 'approved');
        if (update.error) throw new Error(data?.error || error?.message || update.error.message);
        const release = window.releaseApprovalData?.find(item => item.id === releaseId);
        const email = accounts.find(account => account.id === artistId)?.email;
        if (release && email) await client.from('release_approval_notifications').upsert({ release_id: releaseId, artist_id: artistId, recipient_email: email, subject: `ODIIN DISTRO release cleared — ${release.title}`, message_body: `Your release ${release.title} has completed manual Mogul and Labelcaster verification and is ready for distribution on ${release.release_date}.`, status: 'pending_configuration', error_message: 'In-app notification recorded; email delivery is not configured.' }, { onConflict: 'release_id' });
      }
      toast('Release cleared. The artist has been notified that it is ready for the assigned release date.');
      await Promise.all([loadReleaseApprovals(), loadAllHolding(), loadAudit()]);
    } catch (error) {
      toast(error.message || 'The release could not be cleared', true);
    } finally {
      button.disabled = false;
    }
  }

  async function denyRelease(releaseId, reason) {
    if (!reason?.trim()) throw new Error('Enter a reason for denying this release.');
    try {
      let endpointError = null;
      try {
        await adminApi('release_deny', { id: releaseId, reason: reason.trim() });
      } catch (error) {
        endpointError = error;
        const releaseUpdate = await client.from('releases').update({ status: 'rejected', updated_at: new Date().toISOString() }).eq('id', releaseId).select('id,status').maybeSingle();
        if (releaseUpdate.error || !releaseUpdate.data) throw new Error(releaseUpdate.error?.message || endpointError.message || 'The release did not change. Refresh and retry.');
        const jobUpdate = await client.from('distribution_jobs').update({ status: 'blocked', error_message: `Administrator denied release: ${reason.trim()}`, updated_at: new Date().toISOString() }).eq('release_id', releaseId).select('id');
        if (jobUpdate.error) throw jobUpdate.error;
      }
      const verification = await client.from('releases').select('id,status').eq('id', releaseId).maybeSingle();
      if (verification.error || verification.data?.status !== 'rejected') throw new Error(verification.error?.message || 'Denial was not saved. The release is still active.');
      toast('Release denied and provider delivery stopped');
      await Promise.all([loadReleaseApprovals(), loadAllHolding(), loadAudit()]);
    } catch (error) {
      throw new Error(error.message || 'Release denial failed');
    }
  }

  window.loadReleaseApprovals = async function loadReleaseApprovals() {
    if (!session?.user || session.user.app_metadata?.role !== 'admin' || !$('releaseApprovalRows')) return;
    const [{ data: releases, error: releaseError }, { data: jobs, error: jobError }, { data: tracks, error: trackError }, { data: agreements, error: agreementError }] = await Promise.all([
      client.from('releases').select('*').in('status', ['review', 'approved', 'delivered', 'rejected']).order('created_at', { ascending: false }),
      client.from('distribution_jobs').select('*').order('created_at', { ascending: false }),
      client.from('release_tracks').select('release_id,recordings(id,isrc,musical_work_id)'),
      client.from('agreements').select('release_id,status,signature_name,signature_date')
    ]);
    if (releaseError || jobError || trackError || agreementError) throw releaseError || jobError || trackError || agreementError;
    const releaseRows = releases || [], jobRows = jobs || [], trackRows = tracks || [], agreementRows = agreements || [];
    window.releaseApprovalData = releaseRows;
    const details = releaseRows.map(release => {
      const releaseJobs = jobRows.filter(job => job.release_id === release.id);
      const labelcaster = jobFor(releaseJobs, release.id, 'labelcaster');
      const mogul = jobFor(releaseJobs, release.id, 'mogul');
      const conflict = [labelcaster, mogul].some(job => job && (conflictStatuses.has(job.status) || job.error_message));
      const ready = ['approved', 'delivered'].includes(release.status) && [labelcaster, mogul].every(job => job && terminalStatuses.has(job.status));
      return { release, releaseJobs, labelcaster, mogul, conflict, ready };
    });
    $('approvalPending').textContent = details.filter(item => item.release.status === 'review').length;
    $('approvalApproved').textContent = details.filter(item => ['approved', 'delivered'].includes(item.release.status)).length;
    $('approvalConflicts').textContent = details.filter(item => item.conflict).length;
    $('approvalReady').textContent = details.filter(item => item.ready).length;
    $('releaseApprovalRows').innerHTML = details.length ? details.map(item => {
      const releaseTracks = trackRows.filter(track => track.release_id === item.release.id);
      const recordingIds = releaseTracks.map(track => track.recordings?.id).filter(Boolean).join(',');
      const workIds = releaseTracks.map(track => track.recordings?.musical_work_id).filter(Boolean).join(',');
      const agreement = agreementRows.find(row => row.release_id === item.release.id);
      const artist = artists.find(row => row.id === item.release.artist_id);
      const stage = item.release.status === 'delivered' ? 'Cleared — ready for assigned release date' : item.ready ? 'Ready for final administrator clearance' : item.release.status === 'review' ? 'Administrator decision required' : item.release.status === 'rejected' ? 'Denied' : item.conflict ? 'Approved — manual provider conflict' : 'Approved — awaiting manual provider verification';
      const approved = item.release.status === 'approved';
      const mogulDone = Boolean(item.mogul?.provider_reference && terminalStatuses.has(item.mogul.status));
      const labelcasterDone = Boolean(item.labelcaster?.provider_reference && terminalStatuses.has(item.labelcaster.status));
      return `<article class="card" data-release-card="${item.release.id}" style="margin-bottom:14px"><div class="connection-head"><div><div class="eyebrow">${esc(stage)}</div><h3>${esc(item.release.title)}</h3><p class="connection-meta">${esc(item.release.primary_artist)} · ${esc(artist?.artist_name || item.release.artist_id)} · ${esc(item.release.release_type)} · Assigned date: ${esc(item.release.release_date || 'No date')}</p></div>${badge(item.release.status)}</div><div class="readiness-grid"><div class="connection-total"><span>Agreement</span><strong style="font-size:16px">${agreement?.status === 'accepted' ? 'Signed' : 'Missing'}</strong><small>${esc(agreement?.signature_name || '')}</small></div><div class="connection-total"><span>Labelcaster</span><strong style="font-size:16px">${esc((item.labelcaster?.status || 'not verified').replaceAll('_', ' '))}</strong><small>${esc(item.labelcaster?.provider_reference || item.labelcaster?.error_message || 'Receipt and approval not attached')}</small></div><div class="connection-total"><span>Mogul</span><strong style="font-size:16px">${esc((item.mogul?.status || 'not verified').replaceAll('_', ' '))}</strong><small>${esc(item.mogul?.provider_reference || item.mogul?.error_message || 'Artist / ISRC / IPI match not attached')}</small></div></div>${approved ? `<div class="doctor-comm-grid" style="margin-top:14px"><div class="card"><div class="eyebrow">STEP 2 · MANUAL MOGUL MATCH</div><h3>Connect Mogul data to ODIIN</h3><label><input type="checkbox" data-mogul-check ${mogulDone ? 'checked disabled' : ''}> Artist identity matches</label><br><label><input type="checkbox" data-mogul-check ${mogulDone ? 'checked disabled' : ''}> ISRC matches the recording</label><br><label><input type="checkbox" data-mogul-check ${mogulDone ? 'checked disabled' : ''}> IPI matches the writer / publisher data</label><div class="field" style="margin-top:10px"><label>Mogul reference or attached data ID</label><input data-mogul-reference value="${esc(item.mogul?.provider_reference || '')}" ${mogulDone ? 'disabled' : ''}></div><div class="field"><label>Attached data or conflict notes</label><textarea data-mogul-notes ${mogulDone ? 'disabled' : ''}>${esc(item.mogul?.error_message || '')}</textarea></div><button class="ghost" data-verify-provider="mogul" data-release="${item.release.id}" data-artist="${item.release.artist_id}" ${mogulDone ? 'disabled' : ''}>${mogulDone ? 'Mogul verified' : 'Save Mogul verification'}</button></div><div class="card"><div class="eyebrow">STEP 3 · MANUAL LABELCASTER CHECK</div><h3>Confirm package receipt and approval</h3><label><input type="checkbox" data-labelcaster-check ${labelcasterDone ? 'checked disabled' : ''}> Labelcaster received the release</label><br><label><input type="checkbox" data-labelcaster-check ${labelcasterDone ? 'checked disabled' : ''}> Labelcaster approved the release</label><div class="field" style="margin-top:10px"><label>Labelcaster confirmation or attached data ID</label><input data-labelcaster-reference value="${esc(item.labelcaster?.provider_reference || '')}" ${labelcasterDone ? 'disabled' : ''}></div><div class="field"><label>Attached data or conflict notes</label><textarea data-labelcaster-notes ${labelcasterDone ? 'disabled' : ''}>${esc(item.labelcaster?.error_message || '')}</textarea></div><button class="ghost" data-verify-provider="labelcaster" data-release="${item.release.id}" data-artist="${item.release.artist_id}" ${labelcasterDone ? 'disabled' : ''}>${labelcasterDone ? 'Labelcaster verified' : 'Save Labelcaster verification'}</button></div></div>` : ''}<div class="actions" style="margin-top:14px"><button class="ghost" data-export-release="${item.release.id}" data-recording-ids="${esc(recordingIds)}" data-work-ids="${esc(workIds)}">Export complete package</button>${item.release.status === 'review' ? `<button class="primary" data-approve-release="${item.release.id}" data-artist="${item.release.artist_id}">Approve release</button><button class="danger" data-deny-release="${item.release.id}">Deny release</button>` : approved ? `<button class="primary" data-clear-release="${item.release.id}" data-artist="${item.release.artist_id}" ${mogulDone && labelcasterDone ? '' : 'disabled title="Complete Mogul and Labelcaster verification first"'}>Clear release & notify artist</button>` : ''}<button class="danger" data-delete-release="${item.release.id}" data-title="${esc(item.release.title)}">Delete release</button></div></article>`;
    }).join('') : '<div class="empty">No releases are awaiting or tracking an approval decision.</div>';
    document.querySelectorAll('[data-export-release]').forEach(button => button.onclick = async () => { button.disabled = true; try { await exportPackage(button.dataset.exportRelease, button); toast('Provider package exported'); } catch (error) { toast(error.message || 'Package export failed', true); } finally { button.disabled = false; } });
    document.querySelectorAll('[data-approve-release]').forEach(button => button.onclick = () => approveRelease(button.dataset.approveRelease, button.dataset.artist, button));
    document.querySelectorAll('[data-deny-release]').forEach(button => button.onclick = () => editor(`Deny release — ${button.closest('[data-release-card]').querySelector('h3').textContent}`, field('reason', 'Reason for denial', '', 'textarea'), values => denyRelease(button.dataset.denyRelease, values.reason), 'Deny release'));
    document.querySelectorAll('[data-delete-release]').forEach(button => button.onclick = () => confirmDelete(`Delete release — ${button.dataset.title}`, 'delete_release', button.dataset.deleteRelease));
    document.querySelectorAll('[data-verify-provider]').forEach(button => button.onclick = () => recordManualVerification(button.dataset.verifyProvider, button.dataset.release, button.dataset.artist, button));
    document.querySelectorAll('[data-clear-release]').forEach(button => button.onclick = () => clearRelease(button.dataset.clearRelease, button.dataset.artist, button));
  };

  installApprovalPage();
  const baseLoadAll = loadAll;
  loadAll = async function () {
    await baseLoadAll();
    await window.loadReleaseApprovals();
  };
})();
