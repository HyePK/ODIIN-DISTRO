import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
const hub='https://odiin-global.kingclay82.chatgpt.site';
const backend=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
async function central(config: any,action:string,body:unknown){
 const response=await fetch(hub+'/api/sso/'+action,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.secret},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Central account or service approval is unavailable.');
 return response.json();
}
async function allRows(table:string,columns:string){
 const result=[];
 for(let offset=0;;offset+=1000){const {data,error}=await backend.from(table).select(columns).range(offset,offset+999);if(error)throw error;result.push(...data);if(data.length<1000)return result;}
}
Deno.serve(async(request:Request)=>{
 const origin=request.headers.get('Origin')||'';
 let cors:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store'};
 try{
  if(request.method==='OPTIONS'){
   const {data}=await backend.from('odiin_global_bridge_config').select('origin').eq('origin',origin).limit(1);
   if(!data?.length)return new Response(null,{status:403});
   return new Response(null,{headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,apikey,authorization','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'}});
  }
  if(request.method!=='POST')return Response.json({error:'Use POST.'},{status:405});
  const body=await request.json();
  const {data:config,error}=await backend.from('odiin_global_bridge_config').select('*').eq('service',body.service).single();
  if(error||!config)throw Error('Service unavailable.');
  const internal=request.headers.get('Authorization')==='Bearer '+config.secret;
  if(origin!==config.origin&&!internal)return Response.json({error:'Invalid origin.'},{status:403});
  cors={...cors,'Access-Control-Allow-Origin':config.origin,'Vary':'Origin'};
  if(body.action==='access'){
   if(!internal)return Response.json({error:'Administrator connection required.'},{status:403,headers:cors});
   if(!/^[0-9a-f-]{36}$/i.test(body.global_id)||typeof body.email!=='string')throw Error('Invalid account.');
   let localUser:any=null;
   for(let page=1;;page++){
    const {data,error}=await backend.auth.admin.listUsers({page,perPage:1000});if(error)throw error;
    localUser=data.users.find(user=>user.email?.toLowerCase()===body.email.toLowerCase());
    if(localUser||data.users.length<1000)break;
   }
   if(localUser){
    const {data:existing,error:lookupError}=await backend.from('odiin_global_bridge_users').select('hub_session').eq('user_id',localUser.id).maybeSingle();if(lookupError)throw lookupError;
    const {error}=await backend.from('odiin_global_bridge_users').upsert({user_id:localUser.id,global_id:body.global_id,service:body.service,hub_session:existing?.hub_session||'',enabled:body.enabled===true,updated_at:new Date().toISOString()});if(error)throw error;
    if(body.enabled!==true&&['studios','connect'].includes(body.service)){
     const {error}=await backend.from('odiin_connect_creator_links').update({eligible_until:new Date(0).toISOString()}).eq('studios_user_id',localUser.id);if(error)throw error;
    }
   }
   return Response.json({ok:true},{headers:cors});
  }
  if(body.action==='report'){
   if(!internal)return Response.json({error:'Administrator connection required.'},{status:403,headers:cors});
   const [artists,royalties,releases,workflow]=await Promise.all([allRows('artist_profiles','id,artist_name,booking_email'),allRows('artist_royalty_balances','artist_id,artist_name,reported_amount,paid_amount,outstanding_amount,pending_review_amount'),allRows('releases','id,artist_id,title,status,updated_at'),allRows('odiin_submission_workflow','id,artist_id,release_id,destination,status,updated_at')]);
   const accounts=[];
   for(let page=1;;page++){
    const {data,error}=await backend.auth.admin.listUsers({page,perPage:1000});if(error)throw error;
    for(const user of data.users){const profile=artists.find((artist:any)=>artist.id===user.id);accounts.push({id:user.id,email:user.email,name:profile?.artist_name||user.user_metadata?.display_name||user.email?.split('@')[0],confirmed:!!user.email_confirmed_at});}
    if(data.users.length<1000)break;
   }
   return Response.json({artists,royalties,releases,workflow,accounts,checked_at:new Date().toISOString()},{headers:cors});
  }
  if(body.action==='check'){
   const data=await central(config,'introspect',{service:body.service,session:body.session});
   return Response.json({user:data.user},{headers:cors});
  }
  const data=await central(config,'exchange',{service:body.service,code:body.code});
  const {data:link,error:linkError}=await backend.auth.admin.generateLink({type:'magiclink',email:data.user.email});
  if(linkError||!link?.properties?.hashed_token)throw Error('Service account could not be opened.');
  if(data.user.is_admin){
   const metadata={...link.user.app_metadata};
   if(body.service==='distro')metadata.role='admin';else metadata.odiin_connect_role='admin';
   const {error}=await backend.auth.admin.updateUserById(link.user.id,{app_metadata:metadata});if(error)throw error;
  }
  const verifier=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:verified,error:verifyError}=await verifier.auth.verifyOtp({type:'magiclink',token_hash:link.properties.hashed_token});
  if(verifyError||!verified.session)throw Error('Service session could not be created.');
  const {error:saveError}=await backend.from('odiin_global_bridge_users').upsert({user_id:verified.user!.id,global_id:data.user.id,service:body.service,hub_session:data.session,enabled:true,updated_at:new Date().toISOString()});if(saveError)throw saveError;
  if(['connect','studios'].includes(body.service)&&!data.user.is_admin){
   const {data:existingLink}=await backend.from('odiin_connect_creator_links').select('streaming_user_id').eq('studios_user_id',verified.user!.id).maybeSingle();
   const {error}=await backend.from('odiin_connect_creator_links').upsert({studios_user_id:verified.user!.id,streaming_user_id:existingLink?.streaming_user_id||data.user.id,eligible_until:new Date(Date.now()+12*3600000).toISOString()},{onConflict:'studios_user_id'});if(error)throw error;
  }
  return Response.json({session:verified.session,global_session:data.session,user:data.user},{headers:cors});
 }catch{return Response.json({error:'Your ODIIN GLOBAL sign-in expired, or this service has not been approved. Return to your central dashboard and retry.'},{status:401,headers:cors});}
});
