const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const code=stripTypeScriptTypes(fs.readFileSync('supabase/functions/admin-manage/index.ts','utf8').replace(/^import .*\n/,''));
const ADMIN='5775b943-c3c7-4dbd-bb9e-0b53abc338f3',ARTIST='48a9154d-5dfa-4b82-8869-6e89fbf9b930';
async function harness(role,body,authorized=true){
 let handle,calls=[];
 const mock={auth:{getUser:async()=>({data:{user:{id:ADMIN,app_metadata:{role}}}}),admin:{getUserById:async id=>({data:{user:{id,email:'test@example.test',app_metadata:{role:id===ADMIN?'admin':'artist'}}}}),listUsers:async({page})=>({data:{users:page===1?Array.from({length:100},(_,i)=>({id:String(i),app_metadata:{}})):[{id:'100',app_metadata:{}}]}})}},from:table=>{
  const q=new Proxy({}, {get:(_,method)=>{
   if(method==='then')return resolve=>resolve({data:table==='artist_profiles'?(calls.some(x=>x.table===table&&x.method==='maybeSingle')?null:[]):null,error:null,count:0});
   return(...args)=>{calls.push({table,method,args});if(method==='single')return Promise.resolve({data:{id:ARTIST,...(calls.findLast(x=>x.method==='insert')?.args[0]||{})}});return q};
  }});return q;},rpc:async(name,args)=>{calls.push({rpc:name,args});return{data:{ok:true}}},storage:{}};
 const ctx={createClient:()=>mock,Deno:{env:{get:()=>''},serve:f=>handle=f},Response,Request,JSON,URL,console};vm.createContext(ctx);vm.runInContext(code,ctx);
 const response=await handle(new Request('https://test.test',{method:'POST',headers:authorized?{authorization:'Bearer test'}:{},body:JSON.stringify(body)}));return {status:response.status,body:await response.json(),calls};
}
(async()=>{
 assert.equal((await harness('admin',{action:'accounts'},false)).status,401);
 for(const action of ['accounts','catalog','tier_save','delete_account','playlist_order','media_upload'])assert.equal((await harness('artist',{action,id:ARTIST})).status,403,action+' must reject artists');
 const list=await harness('admin',{action:'accounts'});assert.equal(list.body.users.length,101,'all account pages');
 assert.match((await harness('admin',{action:'delete_account',id:ADMIN,confirm:'test@example.test'})).body.error,/cannot be deleted/);
 const wrong=await harness('admin',{action:'delete_account',id:ARTIST,confirm:'wrong'});assert.match(wrong.body.error,/confirm deletion/);assert.equal(wrong.calls.length,0);
 assert.match((await harness('admin',{action:'delete_recording',id:ARTIST})).body.error,/Type DELETE/);
 assert.match((await harness('admin',{action:'tier_save',id:ARTIST,tier:'admin',status:'active'})).body.error,/valid tier/);
 assert.match((await harness('admin',{action:'media_read',id:ARTIST,bucket:'release-audio',path:ADMIN+'/file.wav'})).body.error,/Invalid artist file path/);
 const profile=await harness('admin',{action:'profile_save',id:ARTIST,values:{artist_name:'Test',tier:'pro',account_status:'active',app_metadata:{role:'admin'}}});
 const inserted=profile.calls.find(x=>x.method==='insert'&&x.table==='artist_profiles').args[0];assert.equal(inserted.tier,undefined);assert.equal(inserted.app_metadata,undefined);assert.equal(inserted.artist_name,'Test');
 console.log('Admin endpoint: access denial, 101-account pagination, self/admin deletion guard, confirmation, tier validation, path isolation and profile allowlist passed.');
})().catch(e=>{console.error(e);process.exit(1)});
