const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

for (const entry of ['index.html', 'dist/index.html']) {
  const html = read(entry);
  assert.match(html, /release-progress\.js/, `${entry} must load the artist release progress view`);
  assert.doesNotMatch(html, /id="sandboxRelease"/, `${entry} must not expose sandbox mode to artists`);
}
for (const entry of ['assets/release-funnel.js', 'dist/assets/release-funnel.js']) {
  const funnel = read(entry);
  assert.match(funnel, /is_sandbox:false/, `${entry} must always submit real artist releases`);
  assert.doesNotMatch(funnel, /sandboxRelease/, `${entry} must not read an artist-controlled sandbox flag`);
}
for (const entry of ['admin/index.html', 'dist/admin/index.html']) {
  const html = read(entry);
  assert.match(html, /admin-operations\.js/, `${entry} must load the simplified operations controller`);
  assert.match(html, /data-view="delivery"/, `${entry} must expose explicit delivery confirmation`);
}

const approvals = read('assets/admin-release-agents.js');
assert.match(approvals, /Admin Approval Agent/);
assert.match(approvals, /approveAndDeliverRelease/);
assert.match(read('supabase/functions/release-approval-desk/index.ts'), /odiin_pipeline_action/);
assert.match(approvals, /release_deny/);
assert.match(approvals, /adminApi\('release_deny'/);
assert.match(approvals, /provider_reference/);
assert.match(approvals, /Record Labelcaster receipt/);
assert.match(approvals, /Prepare Labelcaster form package/);
assert.match(approvals, /Delivery package prepared/);
assert.match(approvals, /Record Mogul match/);
assert.match(approvals, /Matching duplicates blocked/);

const progress = read('assets/release-progress.js');
for (const label of ['Labelcaster', 'Metadata & ISRC', 'UPC', 'ODIIN administrator']) {
  assert.match(progress, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

const adminEndpoint = read('supabase/functions/admin-manage/index.ts');
assert.match(adminEndpoint, /action==='release_deny'/);
assert.match(adminEndpoint, /requiredRegistrations/);

const adminControls = read('assets/admin-controls.js');
assert.match(adminControls, /action==='delete_release'/);
assert.match(adminControls, /The release still exists\. The delete operation did not complete/);

const providerEndpoint = read('supabase/functions/provider-sync/index.ts');
assert.match(providerEndpoint, /ODIIN_RELEASE_PACKAGE_V1/);
assert.match(providerEndpoint, /RELEASE_DELIVERY_PATH/);
assert.match(providerEndpoint, /Idempotency-Key/);

const sandboxGuard = read('supabase/migrations/20261202163237_prevent_artist_sandbox_releases.sql');
assert.match(sandboxGuard, /auth\.jwt\(\) ->> 'role'/);
assert.match(sandboxGuard, /app_metadata/);
assert.doesNotMatch(sandboxGuard, /private\.is_admin\(\)/);

console.log('Release approval, provider transfer, conflict, confirmation, and artist milestone wiring passed.');
