const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');
const splash = fs.readFileSync('assets/brand-splash.js', 'utf8');
const chatFeed = fs.readFileSync('supabase/functions/artist-chat-feed/index.ts', 'utf8');

const nav = html.match(/<nav class="nav">([\s\S]*?)<span class="account-chip"/)?.[1] || '';
const labels = [...nav.matchAll(/<(?:button|a)[^>]*>([^<]+)<\/(?:button|a)>/g)].map(match => match[1]);
assert.deepEqual(labels, ['HOME', 'ODIIN PLAYLIST', 'RADIO STREAMS', 'FILM & VIDEO', 'ARTIST SIGN UP', 'MY DASHBOARD', 'EPK BUILDER', 'MY ARTIST DASHBOARD', 'ADMIN DASHBOARD']);
assert.doesNotMatch(nav, /O-CONNECTS/, 'O-Connects must not appear in public navigation');
assert.match(html, /data-panel="oconnects">O-Connects/, 'O-Connects must remain inside the signed-in artist dashboard');
assert.match(html, /source\.status==='live'\?'live'/, 'only a confirmed live placement may show the green light');
assert.match(html, /YOUR MUSIC\.<\/span>\s*<span>YOUR RIGHTS\.<\/span>\s*<span>YOUR FUTURE\./, 'approved landing hero must be present');

assert.match(html, /PLAYLIST_REFRESH_MS=3\*60\*60\*1000/, 'playlist timer must run every three hours');
assert.match(html, /await loadPlaylist\(true\)/, 'playlist must refresh after direct visitor input');
assert.match(html, /invokeArtistFunction\('artist-chat-feed'/, 'chat must request protected display names');
assert.match(chatFeed, /select\("id,artist_name"\)/, 'chat feed must return artist display names only');
assert.match(chatFeed, /profile\.data\?\.account_status !== "active"/, 'chat feed must require an active artist account');
assert.match(chatFeed, /attachment_url/, 'chat feed must return the complete shared message attachment');
assert.match(html, /ALL ARTISTS CAN VIEW · PAID PLANS CAN POST/, 'all active artists must be able to read the shared chat');

assert.match(splash, /window\.odiinShowSplash = showSplash/, 'opening splash must be reusable');
assert.match(splash, /a\[href\],button\[data-page\],button\[data-panel\]/, 'links and navigation controls must use the splash');
assert.doesNotMatch(splash, /showPage\(["']home["']\)/, 'splash must preserve the requested destination');
assert.match(splash, /location\.assign\(destination\.href\)/, 'links must continue to their actual destination');

console.log('Chat names, three-hour playlist refresh, navigation order and splash routing passed.');
