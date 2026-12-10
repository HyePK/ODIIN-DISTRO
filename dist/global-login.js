(async()=>{
 const hub='https://odiin-global.kingclay82.chatgpt.site', params=new URLSearchParams(location.search);
 const project="fsrqudfcobgcdygjxuhs",key="sb_publishable_xydrKYLhk-zaIOhNsIP8Qw_ceKODzhQ",defaultService="distro";
 try{
 if(location.pathname.includes('/start')){
  const service=["distro"].includes(params.get('service'))?params.get('service'):defaultService;
  const state=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
  sessionStorage.setItem('global_state',state);sessionStorage.setItem('global_service',service);
  location.replace(hub+'/sso/authorize?service='+service+'&state='+state);return;
 }
 const state=sessionStorage.getItem('global_state');
 if(!state||state!==params.get('state'))throw Error('Start your service sign-in from ODIIN GLOBAL.');
 sessionStorage.removeItem('global_state');const code=params.get('code'),service=sessionStorage.getItem('global_service');
 history.replaceState(null,'',location.pathname);
 const response=await fetch('https://'+project+'.supabase.co/functions/v1/odiin-global-bridge',{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify({service,code})});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Service sign-in could not be completed.');
 sessionStorage.setItem('global_hub_session',data.global_session);
 if(defaultService==='distro'){
  localStorage.setItem('sb-'+project+'-auth-token',JSON.stringify(data.session));location.replace('/');
 }else{
  sessionStorage.setItem('odiin_studios_global_session',JSON.stringify(data.session));
  location.replace('/connect/'+(data.user.is_admin?'':'?creator=1'));
 }
 }catch(error){document.querySelector('#status').textContent=error.message;}
})();