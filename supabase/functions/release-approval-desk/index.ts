import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
import '../../../assets/release-readiness.js';
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json'};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers});
const check = (r: any) => { if (r.error) throw new Error(r.error.message); return r.data || []; };
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok',{headers});
  if (req.method !== 'POST') return reply({error:'Method not allowed'},405);
  try {
    const authorization = req.headers.get('authorization') || '';
    const admin = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    const auth = await admin.auth.getUser(authorization.replace(/^Bearer\s+/i,''));
    if (auth.error || auth.data.user?.app_metadata?.role !== 'admin') return reply({error:'Administrator access required'},403);
    const body = await req.json();
    if (!['approve','retry_delivery','media'].includes(body.action)) return reply({error:'Invalid approval action'},400);
    const release = check(await admin.from('releases').select('*').eq('id',body.release_id).single());
    if (body.action === 'media') {
      const assets = check(await admin.from('assets').select('*').eq('release_id',release.id));
      const files = await Promise.all(assets.filter((a:any) => ['master','audio_master','artwork','cover_art','cover_artwork'].includes(a.asset_type)).map(async (a:any) => ({
        id:a.id,type:a.asset_type,name:a.object_path.split('/').pop(),
        preview_url:check(await admin.storage.from(a.bucket_id).createSignedUrl(a.object_path,900)).signedUrl,
        download_url:check(await admin.storage.from(a.bucket_id).createSignedUrl(a.object_path,900,{download:true})).signedUrl
      })));
      return reply({files});
    }
    if (release.is_sandbox || !['review','approved'].includes(release.status)) return reply({error:'Only production releases in review or approved can enter delivery'},409);
    if (body.action === 'retry_delivery' && release.status !== 'approved') return reply({error:'Approval required before delivery'},409);
    const tables = ['assets','release_tracks','recordings','agreements','rights_splits'];
    const rows = await Promise.all(tables.map(table => admin.from(table).select('*')));
    const [assets,tracks,recordings,agreements,splits] = rows.map(check);
    const readiness = (globalThis as any).ODIINReleaseReadiness(release,{assets,tracks,recordings,agreements,splits});
    if (!readiness.ready) return reply({error:'Agent readiness must reach 100% before approval or delivery',readiness},409);
    const invoke = async (name: string, payload: unknown) => {
      const response = await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/' + name,{method:'POST',headers:{authorization,apikey:Deno.env.get('SUPABASE_ANON_KEY')!,'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result = await response.json().catch(() => ({}));
      return {response,result};
    };
    if (release.status === 'review') {
      // Canonical checks verify actual private Storage objects, not just asset rows.
      check(await admin.rpc('odiin_pipeline_action',{p_release:release.id,p_action:'authorize',p_admin:auth.data.user.id,p_reference:null}));
    }
    // An approval is never represented as provider acceptance.
    try {
      const delivery = await invoke('provider-sync',{action:'submit_release',provider:'labelcaster',release_id:release.id});
      return reply({approved:true,delivery:delivery.result,delivery_ok:delivery.response.ok && ['sent','accepted','complete'].includes(delivery.result.status)});
    } catch {
      return reply({approved:true,delivery_ok:false,delivery:{status:'retry_required',error:'Approval saved. Delivery could not be confirmed; review the job before retrying.'}});
    }
  } catch (error) { return reply({error:error instanceof Error ? error.message : 'Approval failed'},400); }
});
