const assert = require('node:assert/strict');
const fs = require('node:fs');

const publicHtml = fs.readFileSync('index.html', 'utf8');
const adminHtml = fs.readFileSync('admin/index.html', 'utf8');
const adminControls = fs.readFileSync('assets/admin-controls.js', 'utf8');
const feed = fs.readFileSync('supabase/functions/playlist-feed/index.ts', 'utf8');

assert.match(publicHtml, /id="publicPlaylistSelect"/, 'public O-LIST must provide a playlist selector');
assert.match(publicHtml, /data\.playlists/, 'public O-LIST must render every public playlist returned by the feed');
assert.match(publicHtml, /history\.replaceState\([^\n]+playlistShareLink\(token\)/, 'playlist selection must update the direct O-LIST URL');
assert.match(publicHtml, /https:\/\/otsglobalradio\.com/, 'OTS Global Radio recommendation link must be present');
assert.match(publicHtml, /Know a fire artist\?/, 'requested recommendation note must be present');

assert.match(adminHtml, /data-view="playlist"/, 'admin must expose the actionable submission queue');
assert.match(fs.readFileSync('assets/admin-operations.js','utf8'), /approve_playlist/, 'new admin must approve playlist submissions');
assert.match(adminControls, /adminCatalog\.global_playlists/, 'admin playlist view must use the catalog playlist list');
assert.match(adminControls, /action==='playlist-upload'/, 'device upload action must be implemented');
assert.match(adminControls, /adminApi\('add_release'/, 'uploaded media must become an artist recording');
assert.match(adminControls, /adminApi\('playlist_add'/, 'uploaded recording must be attached to the selected playlist');

assert.match(feed, /const playlists = playlistListResult\.data \|\| \[\]/, 'feed must return all public playlists');
assert.match(feed, /playlist: selectedPlaylist, playlists, tracks: output/, 'feed response must include choices and selected tracks');

console.log('Playlist management: admin cards, device upload, public selector, direct routing and OTS note passed.');
