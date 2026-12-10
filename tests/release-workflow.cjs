const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const assess=require('../assets/release-readiness.js');
const source=stripTypeScriptTypes(fs.readFileSync('supabase/functions/release-workflow/index.ts','utf8').replace(/^import .*;\n/gm,''));
const baseRelease={id:'release-a',artist_id:'artist-a',status:'review',is_sandbox:false,title:'Test release',primary_artist:'Artist',release_type:'Single',release_date:'2027-01-01',master_rights_owner:'Artist'};
const baseData={releases:[baseRelease,{...baseRelease,id:'release-b',artist_id:'artist-b'}],release_tracks:[{release_id:'release-a',recording_id:'track-a'}],recordings:[{id:'track-a',title:'Song',primary_artist:'Artist',isrc:'QT3NM2600001'}],assets:['master','artwork'].map(asset_type=>({release_id:'release-a',asset_type,object_path:'artist-a/file',size_bytes:123,bucket_id:'private'})),agreements:[{id:'agreement-a',release_id:'release-a',artist_id:'artist-a',status:'accepted',signature_name:'Artist A',signature_date:'2026-12-01',accepted_at:'2026-12-01T12:00:00Z'}],rights_splits:[],artist_contract_overrides:[]};
async function run(body,user={id:'artist-a',app_metadata:{}}){
 const data=structuredClone(baseData),writes=[],uploads=[];let handler;
 const db={auth:{getUser:async()=>({data:{user}})},rpc:async()=>({data:null,error:null}),from(table){
  let rows=data[table]||[],filters=[],op='read',patch;
  const chain={select(){return this},eq(k,v){filters.push(r=>r[k]===v);return this},in(k,v){filters.push(r=>v.includes(r[k]));return this},order(){return this},limit(){return this},update(v){op='update';patch=v;return this},insert(v){op='insert';patch=v;return this},single(){return Promise.resolve(execute(true))},then(resolve,reject){return Promise.resolve(execute()).then(resolve,reject)}};
  function execute(single=false){const selected=rows.filter(r=>filters.every(f=>f(r)));if(op==='update'){selected.forEach(r=>Object.assign(r,patch));writes.push({table,patch})}if(op==='insert'){const r={id:'new',...patch};rows.push(r);writes.push({table,patch});return {data:single?r:[r]}}return {data:single?selected[0]:selected,error:null}}
  return chain;
 },storage:{from(){return {upload:async(path,bytes)=>{uploads.push(path);return {data:{path}}},createSignedUrl:async path=>({data:{signedUrl:'https://example.invalid/'+path}})}}}};
 const scope={createClient:()=>db,paperworkPdf:async()=>new Uint8Array([37,80,68,70]),ODIINReleaseReadiness:assess,ODIINAgreementTerms:'Existing terms',Deno:{env:{get:()=>''},serve:fn=>handler=fn},Response,Date,console};
 vm.runInNewContext(source,scope);
 const response=await handler({method:'POST',headers:{get:()=> 'Bearer test'},json:async()=>body});
 return {status:response.status,body:await response.json(),writes,uploads};
}
(async()=>{
 let r=await run({action:'list'});assert.equal(r.body.releases.length,1);assert.equal(r.body.releases[0].artist_id,'artist-a');
 r=await run({action:'paperwork',release_id:'release-b'});assert.equal(r.status,404);assert.equal(r.writes.length,0);
 r=await run({action:'finalize',release_id:'release-a',confirm_signature:false});assert.equal(r.status,403);assert.equal(r.uploads.length,0);
 r=await run({action:'archive_contract',release_id:'release-a'});assert.equal(r.status,403);
 r=await run({action:'finalize',release_id:'release-a',confirm_signature:true});assert.equal(r.status,200);assert.equal(r.uploads.length,1);assert.match(r.uploads[0],/signed-agreement-a.pdf$/);assert.equal(r.body.readiness.ready,true,'UPC and registration data not required');
 r=await run({action:'save_metadata',release_id:'release-b',values:{title:'hijack'}});assert.equal(r.status,404);assert.equal(r.writes.length,0);
 r=await run({action:'save_metadata',release_id:'release-a',values:{title:'Fixed title'}});assert.equal(r.status,200);assert.equal(r.writes[0].patch.title,'Fixed title');
 r=await run({action:'list'},{id:'admin',app_metadata:{role:'admin'}});assert.equal(r.body.releases.length,2);
 console.log('Workflow ownership, signature confirmation, PDF archive, metadata correction and nonblocking UPC/registrations passed.');
})().catch(error=>{console.error(error);process.exit(1)});
