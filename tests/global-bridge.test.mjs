import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
test('session exchange cannot replace the privileged database client identity',async()=>{
 const source=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/odiin-global-bridge/index.ts',import.meta.url),'utf8')).replace(/^import .*$/gm,'');
 let handler,clients=0,saved=false;
 const admin={auth:{admin:{generateLink:async()=>({data:{properties:{hashed_token:'hash'},user:{app_metadata:{}}}})},verifyOtp:async()=>{throw Error('must not switch the admin client to a member session')}},
 from:table=>table==='odiin_global_bridge_config'?{select(){return this},eq(){return this},single:async()=>({data:{secret:'test-secret',origin:'https://service.test'}})}:{upsert:async value=>{saved=true;assert.equal(value.user_id,'local-user');return {}}}};
 const verifier={auth:{verifyOtp:async()=>({data:{session:{access_token:'test-session'},user:{id:'local-user'}}})}};
 const Deno={env:{get:()=> 'test-only'},serve:fn=>handler=fn};
 new Function('createClient','Deno','fetch',source)(()=>++clients===1?admin:verifier,Deno,async()=>Response.json({session:'hub-session',user:{id:'global-user',email:'member@example.com'}}));
 const response=await handler(new Request('https://edge.test',{method:'POST',headers:{Origin:'https://service.test','Content-Type':'application/json'},body:JSON.stringify({service:'distro',code:'single-use'})}));
 assert.equal(response.status,200);assert.equal(saved,true);assert.equal(clients,2);
});
