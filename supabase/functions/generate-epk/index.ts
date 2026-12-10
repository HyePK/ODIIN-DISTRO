import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.116.0";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const esc=(v:unknown)=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");
const lines=(v:unknown)=>String(v??"").split("\n").map(x=>x.trim()).filter(Boolean);
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try {
 const auth=req.headers.get("Authorization"); if(!auth?.startsWith("Bearer "))return json({error:"Sign in required"},401);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}}),admin=createClient(url,service);
 const {data:{user},error:authError}=await userClient.auth.getUser(); if(authError||!user)return json({error:"Invalid session"},401);
 let input:Record<string,unknown>={}; try{input=await req.json()}catch{}
 const {data:profile,error:profileError}=await userClient.from("artist_profiles").select("id,odiin_artist_id,artist_name,legal_name,bio,genres,city,state_region,booking_email,website_url,social_links,avatar_path,pro_name,ipi_cae,tier").eq("id",user.id).single();
 if(profileError||!profile)return json({error:"Artist profile not found"},404);
 if(!["studio","radio","pro"].includes(profile.tier))return json({error:"The EPK Builder requires the Studio plan or higher."},403);
 const {data:releases,error:releaseError}=await userClient.from("releases").select("id,title,release_type,release_date,status,artwork_path,upc").eq("artist_id",user.id).eq("is_sandbox",false).order("release_date",{ascending:false,nullsFirst:false});
 if(releaseError)return json({error:"Unable to load catalog"},500);
 const allowed=["artistName","genre","location","email","tagline","bio","highlights","press","socials","shortBio","influences","achievements","liveShows","audience","team","technicalRider","upcoming","videos"];
 const clean=Object.fromEntries(allowed.map(k=>[k,typeof input[k]==="string"?String(input[k]).trim().slice(0,20000):""]));
 const savedDraft=await userClient.from("epk_drafts").upsert({artist_id:user.id,content:clean,updated_at:new Date().toISOString()});
 if(savedDraft.error)return json({error:"Your EPK details could not be saved. Please try again."},500);
 const artistName=clean.artistName||profile.artist_name;
 const genre=clean.genre||((profile.genres||[]).join(", "));
 const location=clean.location||[profile.city,profile.state_region].filter(Boolean).join(", ");
 const email=clean.email||profile.booking_email||"";
 const bio=clean.bio||profile.bio||"Biography available upon request.";
 let avatarUrl=""; if(profile.avatar_path){const photo=await admin.storage.from("artist-media").download(profile.avatar_path);if(photo.data){const bytes=new Uint8Array(await photo.data.arrayBuffer());let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));avatarUrl=`data:${photo.data.type};base64,${btoa(binary)}`}}
 const requestedId=typeof input.requestId==="string"&&/^[0-9a-f-]{36}$/i.test(input.requestId)?input.requestId:crypto.randomUUID();
 const existing=await userClient.from("epks").select("id,version,status,object_path").eq("id",requestedId).maybeSingle();
 if(existing.data?.status==="ready"){const signed=await admin.storage.from("epk-files").createSignedUrl(existing.data.object_path,3600,{download:"Artist-EPK.html"});return json({...existing.data,download_url:signed.data?.signedUrl})}
 if(existing.data)return json({error:"This EPK is still processing or needs a new attempt. Your draft is saved."},409);
 const count=await admin.from("epks").select("id",{count:"exact",head:true}).eq("artist_id",user.id); const version=(count.count||0)+1;
 const snapshot={...profile,...clean,artist_name:artistName,genres:genre?genre.split(",").map((x:string)=>x.trim()).filter(Boolean):[],city:location,booking_email:email,releases:releases||[]};
 const created=await admin.from("epks").insert({id:requestedId,artist_id:user.id,version,status:"processing",profile_snapshot:snapshot}).select("id").single(); if(created.error||!created.data)return json({error:"Unable to start EPK"},500);
 const list=(releases||[]).map((r:any)=>`<article><h3>${esc(r.title)}</h3><p>${esc(r.release_type)} · ${esc(r.release_date||"Date pending")}</p><small>${esc(r.status)}</small></article>`).join("")||"<p>Catalog details are available upon request.</p>";
 const bullet=(v:string)=>lines(v).length?`<ul>${lines(v).map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:"<p>Not provided</p>";
 const extraSections=[["Artist at a Glance",clean.shortBio],["Sound & Influences",clean.influences],["Awards & Achievements",clean.achievements],["Live Performance & Touring",clean.liveShows],["Audience & Reach",clean.audience],["Management & Team",clean.team],["Technical & Booking Requirements",clean.technicalRider],["Upcoming Projects",clean.upcoming],["Videos",clean.videos]].filter(([,v])=>v).map(([title,value])=>`<section class="section"><h2>${esc(title)}</h2>${bullet(value)}</section>`).join("");
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(artistName)} — EPK</title><style>:root{--gold:#ffc83d;--pink:#ff167d;--blue:#1677ff;--cyan:#02d8e8;--ink:#070b16}*{box-sizing:border-box}body{margin:0;background:#f6f7fb;color:#101526;font:16px/1.6 Arial,sans-serif}.hero{padding:58px max(6vw,28px);color:white;background:linear-gradient(125deg,#070b16,#26143c 52%,#063c55);display:grid;grid-template-columns:180px 1fr;gap:34px;align-items:center}.portrait,.mono{width:180px;height:180px;border-radius:20px}.portrait{object-fit:cover;border:3px solid #ffffff66}.mono{display:grid;place-items:center;font-size:72px;font-weight:900;background:linear-gradient(135deg,var(--gold),var(--pink),var(--blue),#17c978)}h1{font-size:52px;line-height:1;margin:0 0 12px}.tag{font-size:20px;color:#d9def0}.meta{color:var(--cyan);font-weight:bold}.wrap{max-width:1080px;margin:auto;padding:35px 24px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.section{background:white;border:1px solid #dfe3ec;border-radius:15px;padding:24px}.wide{grid-column:1/-1}h2{font-size:20px;margin-top:0;border-bottom:3px solid var(--pink);padding-bottom:8px}ul{padding-left:21px}.contact{background:var(--ink);color:white}.contact a{color:var(--cyan)}.empty{color:#7b8291}@media(max-width:700px){.hero,.grid{grid-template-columns:1fr}.wide{grid-column:auto}.portrait,.mono{width:130px;height:130px}h1{font-size:40px}}</style></head><body><header class="hero">${avatarUrl?`<img class="portrait" src="${esc(avatarUrl)}" alt="${esc(artistName)}">`:`<div class="mono">${esc(artistName.slice(0,2).toUpperCase())}</div>`}<div><div class="meta">${esc(genre)}${location?" · "+esc(location):""}</div><h1>${esc(artistName)}</h1><div class="tag">${esc(clean.tagline||"Independent recording artist")}</div></div></header><main class="wrap"><div class="grid"><section class="section wide"><h2>Biography</h2><p>${esc(bio).replaceAll("\n","<br>")}</p></section><section class="section"><h2>Career Highlights</h2>${bullet(clean.highlights)}</section><section class="section"><h2>Selected Releases</h2><div>${list}</div></section><section class="section"><h2>Press & Media</h2>${bullet(clean.press)}</section><section class="section"><h2>Official Links</h2>${bullet(clean.socials)}</section>${extraSections}<section class="section wide contact"><h2>Booking Contact</h2><p>${esc(email||"Contact information available upon request.")}</p></section></div></main></body></html>`;
 const path=`${user.id}/${created.data.id}/epk.html`;const up=await admin.storage.from("epk-files").upload(path,new Blob([html],{type:"text/html"}),{upsert:false,contentType:"text/html"});if(up.error){await admin.from("epks").update({status:"failed",error_message:up.error.message,completed_at:new Date().toISOString()}).eq("id",created.data.id);return json({error:"Unable to save EPK"},500)}
 const finished=await admin.from("epks").update({status:"ready",object_path:path,completed_at:new Date().toISOString()}).eq("id",created.data.id);
 if(finished.error)return json({error:"The EPK file was saved but its completion could not be recorded. Your draft is safe."},500);
 const signed=await admin.storage.from("epk-files").createSignedUrl(path,604800,{download:`${artistName.replace(/[^a-z0-9]+/gi,"-")}-EPK.html`});
 return json({id:created.data.id,version,status:"ready",download_url:signed.data?.signedUrl||null});
 }catch(error){console.error("EPK generation failed",error);return json({error:"EPK generation failed. Your saved draft is available; please retry."},500)}
});