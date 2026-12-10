const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
async function check(file){
 const html=fs.readFileSync(file,'utf8');const source=html.slice(html.indexOf('let authRevision='),html.indexOf('async function loadDashboard'));
 const elements=new Map(),routes=[],panels=[];let loads=0,subscription={tier:'studio',status:'active'};
 const element=id=>{if(!elements.has(id)){const classes=new Set();elements.set(id,{classList:{toggle:(k,v)=>v?classes.add(k):classes.delete(k),add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k)},textContent:'',innerHTML:'',reset:()=>{}})}return elements.get(id)};
 const context=vm.createContext({session:null,profile:null,artistTier:'free',isAdmin:false,chatTimer:null,releaseChannel:null,releases:[],epkLoadedFor:null,epkAutosave:null,clearTimeout,clearInterval,$:element,isMasterArtist:()=>false,showPage:x=>routes.push(x),showPanel:x=>panels.push(x),toast:()=>{},loadDashboard:async()=>{loads++},client:{removeChannel:()=>{},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:subscription,error:null})})})})}});
 vm.runInContext(source,context);const apply=(s,e)=>context.applySession(s,e);const user={user:{id:'artist-a',email:'artist@example.test'}};
 await apply(null,'INITIAL_SESSION');await apply(user,'SIGNED_IN');assert.equal(element('authGate').classList.contains('hidden'),true);assert.equal(element('dashboardApp').classList.contains('hidden'),false);assert.equal(routes.at(-1),'dashboard');
 const count=routes.length;await apply(null,'INITIAL_SESSION');await apply(user,'TOKEN_REFRESHED');await apply(user,'SIGNED_IN');assert.equal(routes.length,count);assert.equal(loads,1);assert.equal(element('authGate').classList.contains('hidden'),true);
 await apply(null,'SIGNED_OUT');assert.equal(element('authGate').classList.contains('hidden'),false);assert.equal(element('dashboardApp').classList.contains('hidden'),true);
 subscription=null;await apply(user,'SIGNED_IN');assert.equal(panels.at(-1),'plans');assert.equal(element('authGate').classList.contains('hidden'),true);
 console.log(file+': login, stale initialization, refresh, duplicate sign-in, sign-out, first-login routing passed');
}
(async()=>{await check('index.html');await check('dist/index.html')})().catch(e=>{console.error(e);process.exit(1)});
