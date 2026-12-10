(() => {
 const signup=document.createElement('section');signup.id='signup';signup.className='page';signup.innerHTML='<div class="wrap" style="max-width:660px"><div class="eyebrow">JOIN ODIIN DISTRO</div><h1 style="font-size:38px">Create your artist account</h1><p class="muted">Already registered? <button type="button" class="ghost" id="openArtistSignIn">Sign in or open your dashboard</button></p><div id="signupFormHost"></div></div>';
 document.getElementById('dashboard').before(signup);document.getElementById('signupFormHost').append(document.getElementById('signUpForm'));
 const previousPage=showPage,previousPanel=showPanel,previousSession=applySession;
 function sync(){
  const signedIn=!!session?.user,admin=signedIn&&session.user.app_metadata?.role==='admin';
  const app=document.getElementById('dashboardApp');app.hidden=!signedIn;app.inert=!signedIn;app.classList.toggle('hidden',!signedIn);
  for(const [id,visible] of [['myDashboardNav',signedIn&&!admin],['adminNav',admin],['backendAdminLink',admin]]){const el=document.getElementById(id);if(el){el.hidden=!visible;el.classList.toggle('hidden',!visible);}}
  document.querySelectorAll('[data-admin-only]').forEach(el=>{el.hidden=!admin;el.classList.toggle('hidden',!admin)});
  if(!signedIn){document.getElementById('accountChip').textContent='Guest';document.getElementById('authGate').classList.remove('hidden');}
 }
 showPage=function(id){
  if(id==='admin')id='dashboard';
  sync();const result=previousPage(id);
  if(['signup','dashboard'].includes(id))history.replaceState({},'',location.pathname+location.search+'#'+id);
  else if(!location.hash.startsWith('#playlist='))history.replaceState({},'',location.pathname+location.search);
  if(id==='dashboard'&&session)showPanel('overview');return result;
 };
 showPanel=function(id){if(!session?.user){sync();showPage('dashboard');return false;}return previousPanel(id);};
 applySession=async function(next,event){const pending=previousSession(next,event);sync();try{return await pending}finally{sync()}};
 document.getElementById('openArtistSignIn').onclick=()=>showPage('dashboard');
 document.getElementById('landingPlans').onclick=()=>{if(session?.user){showPage('dashboard');showPanel('plans')}else showPage('signup')};
 document.querySelector('#authGate h2').textContent='Sign in to your artist dashboard';
 sync();
 const page=new URLSearchParams(location.search).get('page');if(location.hash==='#signup'||page==='signup')showPage('signup');else if(location.hash==='#dashboard')showPage('dashboard');
 window.addEventListener('hashchange',()=>{if(['#signup','#dashboard'].includes(location.hash))showPage(location.hash.slice(1))});
})();
