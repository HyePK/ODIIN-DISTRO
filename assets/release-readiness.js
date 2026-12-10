(function(root) {
  function assessRelease(release, data) {
    const assets = data.assets.filter(a => a.release_id === release.id);
    const tracks = data.tracks.filter(t => t.release_id === release.id).map(t => data.recordings.find(r => r.id === t.recording_id)).filter(Boolean);
    const agreement = data.agreements.find(a => a.release_id === release.id && a.status === 'accepted');
    const checks = [];
    const add = (label, passed) => checks.push({label, passed: Boolean(passed)});
    add('Release title, artist, type and date', release.title && release.primary_artist && release.release_type && release.release_date);
    add('Production artist submission', !release.is_sandbox);
    for (const [label, types] of [['Audio master',['master','audio_master']], ['Cover art',['artwork','cover_art','cover_artwork']]]) {
      add(label, assets.some(a => types.includes(a.asset_type) && a.object_path && Number(a.size_bytes) > 0));
    }
    add('Every track ISRC and credits (UPC supplied by Labelcaster after delivery)', tracks.length && tracks.every(t => t.isrc && t.title && t.primary_artist));
    add('No duplicate ISRC conflicts', tracks.length && tracks.every(t => !data.recordings.some(r => r.id !== t.id && r.isrc && r.isrc === t.isrc)));
    add('Artist and master ownership metadata', release.master_rights_owner && release.primary_artist);
    add('Release metadata verified', tracks.length && tracks.every(t => t.title && t.primary_artist));
    add('Signed agreement and retained document', agreement && agreement.signature_name && agreement.signature_date && agreement.document_path);
    const passed = checks.filter(c => c.passed).length;
    return {checks, percent: Math.floor(passed / checks.length * 100), ready: passed === checks.length};
  }
  root.ODIINReleaseReadiness = assessRelease;
  if (typeof module !== 'undefined') module.exports = assessRelease;
})(globalThis);
