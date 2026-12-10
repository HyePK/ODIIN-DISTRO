const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const {parseHTML}=require('linkedom');
const {window}=parseHTML(fs.readFileSync('admin/index.html','utf8'));
const document=window.document;
for(const id of ['detailDialog']){const el=document.getElementById(id);el.showModal=()=>{el.open=true};el.close=()=>{el.open=false};}
// linkedom has read-only select.value; model browser select semantics for this test.
Object.defineProperty(window.HTMLSelectElement.prototype,'value',{get(){return this._value??this.querySelector('option[selected]')?.getAttribute('value')??this.querySelector('option')?.getAttribute('value')??''},set(v){this._value=v},configurable:true});
const timeouts=[],scope={window,document,console,URL,URLSearchParams,Blob,Date,Set,Map,structuredClone,setTimeout:fn=>{timeouts.push(fn);return timeouts.length},clearTimeout(){},setInterval(){},confirm:()=>true,prompt:()=>null,location:{hash:'',origin:'http://local.invalid'},FormData:class{constructor(form){this.entries=[...form.querySelectorAll('[name]')].map(e=>[e.name,e.value])}*[Symbol.iterator](){yield* this.entries}}};
window.scrollTo=()=>{};
vm.createContext(scope);vm.runInContext(fs.readFileSync('tests/admin-operations-fixture.js','utf8'),scope);vm.runInContext(fs.readFileSync('assets/admin-operations-model.js','utf8'),scope);window.ODIINAdminModel=scope.ODIINAdminModel;
vm.runInContext(fs.readFileSync('assets/admin-operations.js','utf8'),scope);
vm.runInContext(fs.readFileSync('assets/admin-management.js','utf8'),scope);
const settle=async()=>{for(let i=0;i<15;i++)await new Promise(resolve=>setImmediate(resolve));};
const click=async(selector)=>{const b=document.querySelector(selector);assert.ok(b,selector);await b.onclick({target:b});await settle();};
(async()=>{
 await settle();assert.equal(document.getElementById('app').hidden,false);
 assert.match(document.getElementById('workList').textContent,/Midnight Signal/);
 await click('[data-view="issues"]');assert.match(document.getElementById('workList').textContent,/Golden Hour/);
 await click('[data-action="edit"]');assert.equal(document.getElementById('detailDialog').open,true);assert.ok(document.getElementById('correctionForm'));document.getElementById('detailDialog').close();
 await click('[data-view="releases"]');await click('[data-action="approve"]');assert.match(document.getElementById('viewTitle').textContent,/final delivery/);assert.ok(window.syntheticAdminFixture.mutations.includes('authorize'));
 await click('[data-action="confirmDelivery"]');assert.ok(document.getElementById('deliveryReference'));assert.ok(document.getElementById('deliveryVerified'));document.getElementById('detailDialog').close();
 await click('[data-view="monitoring"]');assert.match(document.getElementById('workList').textContent,/RELEASE COMPLETED/);assert.match(document.getElementById('workList').textContent,/SYNTHETIC-LC-0104/);
 await click('[data-action="releaseRoyalties"]');assert.match(document.getElementById('workList').textContent,/Maya Reed/);
 await click('[data-action="royaltyArtist"]');assert.match(document.getElementById('dialogBody').textContent,/Clear Skies/);document.getElementById('detailDialog').close();
 await click('[data-view="royalties"]');await click('[data-action="batch"]');assert.ok(document.getElementById('approveMoney'));document.getElementById('detailDialog').close();
 await click('[data-view="playlist"]');await click('[data-action="approvePlaylist"]');assert.ok(window.syntheticAdminFixture.mutations.includes('approve_playlist'));
 document.getElementById('filter').value='all';document.getElementById('filter').onchange();await click('[data-action="removePlaylist"]');assert.ok(window.syntheticAdminFixture.mutations.includes('remove_playlist'));
 await click('[data-view="releases"]');await click('[data-action="details"]');await click('[data-action="media"]');assert.match(document.getElementById('releaseMedia').textContent,/No attached media/);
 document.getElementById('detailDialog').close();
 await click('[data-view="accounts"]');await click('[data-manage="account"]');assert.match(document.getElementById('dialogBody').textContent,/does not sign in as the artist/);await click('[data-manage="access"]');assert.ok(document.getElementById('manage-tier'));document.getElementById('detailDialog').close();
 await click('[data-view="tracks"]');await click('[data-manage="editTrack"]');assert.ok(document.getElementById('manage-isrc'));document.getElementById('detailDialog').close();
 await click('[data-view="playlists"]');await click('[data-manage="playlist"]');assert.match(document.getElementById('dialogBody').textContent,/Midnight Signal/);await click('[data-manage="addSong"]');assert.ok(document.getElementById('manage-recording'));
 console.log('Admin runtime clicks passed: release operations, account detail/access, uploaded track editing and playlist management (synthetic SDK).');
})().catch(e=>{console.error(e);process.exit(1)});
