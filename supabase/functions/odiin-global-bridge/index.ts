async function pushServiceAccess(env,account,service,enabled){
 if(!['distro','studios','connect'].includes(service))return true;
 const project=service==='distro'?'fsrqudfcobgcdygjxuhs':'okilmrnzhuhwtvmrcsos';
 const secret=clients(env)[service];if(!secret)return false;
 try{
  const response=await fetch('https://'+project+'.supabase.co/functions/v1/odiin-global-bridge',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({service,action:'access',global_id:account.id,email:account.email,enabled}),signal:AbortSignal.timeout(10000)});
  return response.ok;
 }catch{return false;}
}
