const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const start = html.indexOf('function hasUnfinishedPlayback');
const end = html.indexOf('function showPage', start);
assert.ok(start > -1 && end > start, 'shared playback guard must exist');

const context = vm.createContext({});
vm.runInContext(html.slice(start, end), context);
const root = players => ({matches: () => false, querySelectorAll: () => players});

assert.equal(context.hasUnfinishedPlayback(root([{paused: false, ended: false, currentTime: 8}])), true);
assert.equal(context.hasUnfinishedPlayback(root([{paused: true, ended: false, currentTime: 8}])), true, 'paused tracks keep their position');
assert.equal(context.hasUnfinishedPlayback(root([{paused: true, ended: true, currentTime: 180}])), false);

assert.match(html, /!force&&hasUnfinishedPlayback\(\$\('chatFeed'\)\)/, 'chat refresh must wait for playback');
assert.match(html, /if\(silent&&hasUnfinishedPlayback\(\$\('playlist'\)\)\)return/, 'playlist refresh must wait for playback');
assert.match(html, /\$\('playlistList'\)\?\.contains\(player\)\)\$\('playlistList'\)\.before\(player\)/, 'shared playlist player must be preserved during refresh');
assert.match(html, /preload="metadata"/, 'media players should load full-track metadata');

console.log('Playback continuity: active and paused tracks survive automatic chat and playlist refreshes.');
