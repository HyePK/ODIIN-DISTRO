const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');

test('error center is editable and file deletion preserves playlist rows',()=>{
 const admin=fs.readFileSync('admin/index.html','utf8');
 const controls=fs.readFileSync('assets/admin-controls.js','utf8');
 const errorCenter=fs.readFileSync('assets/admin-error-center.js','utf8');
 const endpoint=fs.readFileSync('supabase/functions/admin-manage/index.ts','utf8');
 assert.match(admin,/data-view="fixErrors">FIX ERRORS/);
 assert.match(admin,/id="songErrorRows"/);
 assert.match(admin,/id="registrationErrorRows"/);
 assert.match(errorCenter,/recording_fix/);
 assert.match(errorCenter,/registration_fix/);
 assert.match(controls,/media-delete-permanent/);
 assert.match(controls,/account_delete_status/);
 const safeAssetBranch=endpoint.slice(endpoint.indexOf("if(action==='delete_asset')"),endpoint.indexOf("if(action==='recording_fix')"));
 assert.doesNotMatch(safeAssetBranch,/global_playlist_tracks.*delete|delete\(\).*global_playlist_tracks/s);
 assert.match(endpoint,/playlist_membership_retained:true/);
 assert.match(endpoint,/archive_restore_playlist_track/);
});
