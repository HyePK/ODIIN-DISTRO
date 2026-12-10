import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json" },
});
const check = (result: any) => {
  if (result.error) throw new Error(result.error.message);
  return result.data;
};
const terminal = new Set(["accepted", "delivered", "complete", "live", "registered"]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);

  try {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Invalid session" }, 401);

    const body = await req.json().catch(() => ({}));
    const provider = String(body.provider || "").toLowerCase();
    const action = String(body.action || "connection_test");
    if (!["mogul", "labelcaster"].includes(provider)) return json({ error: "Unsupported provider" }, 400);
    const isAdmin = authData.user.app_metadata?.role === "admin";
    const releaseId = String(body.release_id || "");
    if (action === "submit_release" && !isAdmin) return json({ error: "Administrator approval is required for provider delivery" }, 403);

    const prefix = provider === "mogul" ? "MOGUL" : "LABELCASTER";
    const apiBase = String(Deno.env.get(`${prefix}_API_BASE_URL`) || "").replace(/\/+$/, "");
    const apiToken = Deno.env.get(`${prefix}_API_TOKEN`);
    const deliveryPath = Deno.env.get(`${prefix}_RELEASE_DELIVERY_PATH`);
    const destination = provider === "mogul" ? "Mogul registration" : "Labelcaster";

    if (action !== "submit_release") {
      const existing = check(await admin.from("artist_provider_connections").select("status,last_error,updated_at").eq("artist_id", authData.user.id).eq("provider", provider).maybeSingle());
      if (existing?.status === "connected") return json({ provider, status: "connected", connected: true, verification: "manual_admin_confirmation", verified_at: existing.updated_at });
      const connected = Boolean(apiBase && apiToken && deliveryPath);
      const status = connected ? "connected" : "credentials_required";
      const error = connected ? null : "Official provider URL, token, and release delivery path are not fully configured.";
      check(await admin.from("artist_provider_connections").upsert({
        artist_id: authData.user.id,
        provider,
        status,
        last_error: error,
        updated_at: new Date().toISOString(),
      }, { onConflict: "artist_id,provider" }));
      return json({ provider, status, connected, next_action: error || "Connection configuration is complete and ready for an approved release test." });
    }

    if (!releaseId) return json({ error: "release_id is required" }, 400);
    const release = check(await admin.from("releases").select("*").eq("id", releaseId).single());
    if (release.status !== "approved") return json({ error: "The release must be approved before provider delivery" }, 409);
    if (release.is_sandbox) return json({ error: "Sandbox releases cannot be delivered" }, 409);
    const workflow=check(await admin.from('odiin_submission_workflow').select('*').eq('release_id',releaseId).maybeSingle());
    if(provider==='labelcaster'&&(!workflow||workflow.destination!=='release'||workflow.missing_items.length))return json({error:'Release must pass canonical metadata, file and agreement checks'},409);
    let job = check(await admin.from("distribution_jobs").select("*").eq("release_id",releaseId).eq("destination",destination).maybeSingle());
    if (!job) job = check(await admin.from("distribution_jobs").insert({release_id:releaseId,artist_id:release.artist_id,destination,status:"queued"}).select().single());
    if (["sent","accepted","complete","validating"].includes(job.status)) return json({provider,status:job.status,provider_reference:job.provider_reference,already_queued:true});
    const [tracks, assets, agreement, splits] = await Promise.all([
      admin.from("release_tracks").select("*,recordings(*,musical_works(*))").eq("release_id", releaseId),
      admin.from("assets").select("id,asset_type,bucket_id,object_path,mime_type,size_bytes").eq("release_id", releaseId),
      admin.from("agreements").select("id,status,template_kind,terms_snapshot,client_details,signature_name,signature_date,document_path").eq("release_id", releaseId).eq("status", "accepted").single(),
      admin.from("rights_splits").select("*,rightsholders(*)")
    ]);
    const releaseTracks = check(tracks) || [];
    const activeMasters=releaseTracks.map((track:any)=>track.recordings?.master_path).filter(Boolean);
    const releaseAssets = (check(assets) || []).filter((asset:any)=>['master','audio_master'].includes(asset.asset_type)?activeMasters.includes(asset.object_path):['artwork','cover_art','cover_artwork'].includes(asset.asset_type)?asset.object_path===release.artwork_path:true);
    const signedAgreement = check(agreement);
    if (signedAgreement.document_path) {
      signedAgreement.download_url = check(await admin.storage.from("artist-documents").createSignedUrl(signedAgreement.document_path,900,{download:true})).signedUrl;
    }
    const recordingIds = releaseTracks.map((track: any) => track.recording_id);
    const workIds = releaseTracks.map((track: any) => track.recordings?.musical_work_id).filter(Boolean);
    const releaseSplits = (check(splits) || []).filter((split: any) => recordingIds.includes(split.recording_id) || workIds.includes(split.musical_work_id));
    const files = [];
    for (const asset of releaseAssets) {
      const signed = check(await admin.storage.from(asset.bucket_id).createSignedUrl(asset.object_path, 900, { download: true }));
      files.push({ ...asset, download_url: signed.signedUrl });
    }
    const packagePayload = {
      schema: "ODIIN_RELEASE_PACKAGE_V1",
      sent_at: new Date().toISOString(),
      provider,
      release,
      tracks: releaseTracks,
      assets: files,
      agreement: signedAgreement,
      rights_splits: releaseSplits,
      identifier_requests: { upc: release.upc ? "preserve_existing" : "assign_by_labelcaster" },
    };

    if (!apiBase || !apiToken || !deliveryPath) {
      const message = `Configure ${prefix}_API_BASE_URL, ${prefix}_API_TOKEN, and ${prefix}_RELEASE_DELIVERY_PATH before sending approved releases.`;
      check(await admin.from("distribution_jobs").update({ status: "blocked", error_message: message, updated_at: new Date().toISOString() }).eq("release_id", releaseId).eq("destination", destination));
      check(await admin.from("artist_provider_connections").upsert({ artist_id: release.artist_id, provider, status: "credentials_required", last_error: message, updated_at: new Date().toISOString() }, { onConflict: "artist_id,provider" }));
      return json({ provider, status: "credentials_required", connected: false, error: message }, 409);
    }

    const claimed = check(await admin.from("distribution_jobs").update({ status: "validating", error_message: null, updated_at: new Date().toISOString() }).eq("id", job.id).eq("status",job.status).select("id"));
    if (!claimed.length) return json({provider,status:"validating",already_queued:true});
    const response = await fetch(`${apiBase}${deliveryPath.startsWith("/") ? deliveryPath : `/${deliveryPath}`}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json", "Idempotency-Key": `${provider}:${releaseId}` },
      body: JSON.stringify(packagePayload),
    });
    const result = await response.json().catch(() => ({}));
    const providerStatus = String(result.status || (response.ok ? "submitted" : "failed")).toLowerCase();
    const reference = String(result.provider_reference || result.reference || result.id || "") || null;
    const conflict = String(result.conflict || result.error || result.message || "") || null;
    const accepted = response.ok && !["failed", "rejected", "conflict", "correction_needed", "error"].includes(providerStatus);
    const deliveryComplete = provider === 'labelcaster' ? ['delivered','complete','live'].includes(providerStatus) : terminal.has(providerStatus);
    const storedStatus = accepted ? (providerStatus === 'accepted' ? 'accepted' : deliveryComplete ? 'complete' : 'sent') : 'failed';
    const returnedUpc = String(result.upc || result.release?.upc || "").trim();
    if (accepted && !release.upc && /^\d{12,13}$/.test(returnedUpc)) {
      const digits = returnedUpc.split("").map(Number), last = digits.pop();
      const valid = (10 - digits.reverse().reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 3 : 1), 0) % 10) % 10 === last;
      if (valid) {
        const duplicate = check(await admin.from("releases").select("id").eq("upc",returnedUpc).neq("id",releaseId));
        if (!duplicate?.length) check(await admin.from("releases").update({upc:returnedUpc,updated_at:new Date().toISOString()}).eq("id",releaseId).is("upc",null));
      }
    }
    check(await admin.from("distribution_jobs").update({ status: storedStatus, provider_reference: reference, error_message: accepted ? null : (conflict || `Provider returned HTTP ${response.status}`), updated_at: new Date().toISOString() }).eq("release_id", releaseId).eq("destination", destination));
    check(await admin.from("artist_provider_connections").upsert({ artist_id: release.artist_id, provider, status: accepted ? "connected" : "error", last_error: accepted ? null : conflict, updated_at: new Date().toISOString() }, { onConflict: "artist_id,provider" }));
    if (provider === "mogul") {
      const registrationStatus = accepted ? (terminal.has(providerStatus) ? "accepted" : "submitted") : "correction_needed";
      check(await admin.from("registration_cases").update({ status: registrationStatus, external_reference: reference, notes: conflict, submitted_at: accepted ? new Date().toISOString() : null, resolved_at: terminal.has(providerStatus) ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq("artist_id", release.artist_id).contains("submission_payload", { release_id: releaseId }));
    }
    return json({ provider, status: storedStatus, connected: accepted, provider_reference: reference, conflict });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Provider synchronization failed" }, 400);
  }
});
