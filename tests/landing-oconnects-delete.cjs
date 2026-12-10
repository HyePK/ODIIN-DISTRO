const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');
const agents = fs.readFileSync('assets/admin-release-agents.js', 'utf8');
const admin = fs.readFileSync('supabase/functions/admin-manage/index.ts', 'utf8');

const order = [
  'YOUR MUSIC.',
  'Meet ODIIN DISTRO',
  'Everything You Need to Grow.',
  'ARTIST FEATURES',
  'THIS IS NOT A RECORD DEAL.',
  'One Network. More Opportunities.',
  'YOUR CAREER. YOUR CONTROL.'
];
let previous = -1;
for (const label of order) {
  const position = html.indexOf(label);
  assert.ok(position > previous, `${label} must appear in the approved landing-page order`);
  previous = position;
}

assert.match(html, /Artist Chat/);
assert.match(html, /Artist Collaborations/);
assert.match(html, /Royalty-Earning Playlist/);
assert.match(html, /ROYALTY PAYOUTS IN DEVELOPMENT/, 'unverified payouts must not be advertised as operational');
assert.match(html, /--landing-muted:#c9cce0/, 'landing page must use a readable muted text color');
assert.match(html, /landing-watermark\{position:fixed;[^}]*opacity:\.4/, 'brand watermark must stay fixed at 40% opacity');
assert.match(html, /class="landing-hero-logo"[^>]*odiin-distro-logo\.png/, 'hero must lead with the ODIIN DISTRO brand logo');
assert.match(html, /\.landing-hero-logo\{margin-inline:auto\}/, 'hero logo must remain horizontally centered');
assert.match(html, /class="landing-hero-message"/, 'hero message must remain beneath the logo at the smaller hero-message size');
assert.doesNotMatch(html.match(/<nav class="nav">([\s\S]*?)<\/nav>/)?.[0] || '', /O-CONNECTS/);
assert.match(html, /id="oconnects" class="panel"/);
assert.match(agents, /Permanently delete release/);
assert.match(agents, /PERMANENTLY DELETE \$\{release\.title\}/);
assert.match(admin, /action==='release_delete_permanent'/);
assert.match(admin, /royalty_records_retained:true/);
assert.match(admin, /admin\.from\('releases'\)\.delete\(\)/);

console.log('Landing structure, readable contrast, private O-Connects, and permanent release deletion wiring passed.');
