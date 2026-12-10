import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

const tierPrices: Record<string, number> = { studio: 1399, radio: 1999, pro: 3499 };
const encoder = new TextEncoder();

function secureEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let index = 0; index < a.length; index++) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

async function verifyStripeSignature(payload: string, header: string, secret: string) {
  const parts = header.split(",").map((part) => part.trim().split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!timestamp || !signatures.length || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${payload}`));
  const expected = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return signatures.some((signature) => secureEqual(signature, expected));
}

function isoFromUnix(value: unknown) {
  const seconds = Number(value || 0);
  return seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

function validArtistId(value: unknown) {
  const text = String(value || "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text) ? text : null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const payload = await req.text();
  const signature = req.headers.get("stripe-signature") || "";
  let event;
  try { event = JSON.parse(payload); } catch { return json({ error: "Invalid Stripe event" }, 400); }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const secretName = event?.livemode ? "odiin_stripe_webhook_live" : "odiin_stripe_webhook_test";
  const secretResult = await db.rpc("get_odiin_stripe_webhook_secret", { secret_name: secretName });
  const secret = String(secretResult.data || "");
  if (secretResult.error || !secret || !(await verifyStripeSignature(payload, signature, secret))) return json({ error: "Invalid Stripe signature" }, 400);

  if (!event?.id || !event?.type || !event?.data?.object) return json({ error: "Invalid Stripe event" }, 400);
  const existing = await db.from("stripe_webhook_events").select("status").eq("event_id", event.id).maybeSingle();
  if (existing.data?.status === "processed" || existing.data?.status === "ignored") return json({ received: true, duplicate: true });
  await db.from("stripe_webhook_events").upsert({ event_id: event.id, event_type: event.type, livemode: Boolean(event.livemode), status: "received", error_message: null, received_at: new Date().toISOString() });

  try {
    const object = event.data.object;
    if (["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) {
      const artistId = validArtistId(object.client_reference_id);
      const tier = String(object.metadata?.tier || "");
      if (!artistId || !tierPrices[tier] || object.mode !== "subscription" || object.payment_status !== "paid") throw new Error("Checkout session is missing a valid artist, tier, or paid subscription status");
      const now = new Date().toISOString();
      const subscription = {
        artist_id: artistId,
        tier,
        price_cents: tierPrices[tier],
        status: "active",
        provider: event.livemode ? "stripe_live" : "stripe_test",
        provider_subscription_id: String(object.subscription || "") || null,
        provider_customer_id: String(object.customer || "") || null,
        provider_payment_link_id: String(object.payment_link || "") || null,
        last_provider_event_id: event.id,
        current_period_start: now,
        current_period_end: null,
        updated_at: now,
      };
      const saved = await db.from("artist_subscriptions").upsert(subscription, { onConflict: "artist_id" });
      if (saved.error) throw saved.error;
      const profile = await db.from("artist_profiles").update({ tier, subscription_status: "active", subscription_price_cents: tierPrices[tier], subscription_current_period_end: null, entitlement_source: "payment", entitlement_updated_by: null, updated_at: now }).eq("id", artistId);
      if (profile.error) throw profile.error;
      await db.from("artist_plan_requests").delete().eq("artist_id", artistId);
    } else if (["customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
      const providerId = String(object.id || "");
      const found = await db.from("artist_subscriptions").select("artist_id,tier,price_cents").eq("provider_subscription_id", providerId).maybeSingle();
      if (found.error) throw found.error;
      if (!found.data) throw new Error("Stripe subscription is not linked to an ODIIN artist");
      const tier = String(object.metadata?.tier || found.data.tier);
      const active = event.type !== "customer.subscription.deleted" && ["active", "trialing", "past_due"].includes(String(object.status));
      const status = event.type === "customer.subscription.deleted" ? "canceled" : String(object.status || "inactive");
      const periodStart = isoFromUnix(object.current_period_start);
      const periodEnd = isoFromUnix(object.current_period_end);
      const update = await db.from("artist_subscriptions").update({ tier: active ? tier : "free", price_cents: active ? tierPrices[tier] || found.data.price_cents : 0, status, current_period_start: periodStart, current_period_end: periodEnd, provider_customer_id: String(object.customer || "") || null, last_provider_event_id: event.id, updated_at: new Date().toISOString() }).eq("provider_subscription_id", providerId);
      if (update.error) throw update.error;
      const profile = await db.from("artist_profiles").update({ tier: active ? tier : "free", subscription_status: status, subscription_price_cents: active ? tierPrices[tier] || found.data.price_cents : 0, subscription_current_period_end: periodEnd, entitlement_source: "payment", entitlement_updated_by: null, updated_at: new Date().toISOString() }).eq("id", found.data.artist_id);
      if (profile.error) throw profile.error;
    } else if (["invoice.paid", "invoice.payment_failed"].includes(event.type)) {
      const providerId = String(object.subscription || object.parent?.subscription_details?.subscription || "");
      if (!providerId) throw new Error("Stripe invoice is missing its subscription reference");
      const found = await db.from("artist_subscriptions").select("artist_id,tier,price_cents").eq("provider_subscription_id", providerId).maybeSingle();
      if (found.error) throw found.error;
      if (!found.data) throw new Error("Stripe invoice subscription is not linked to an ODIIN artist");
      const status = event.type === "invoice.paid" ? "active" : "past_due";
      const update = await db.from("artist_subscriptions").update({ status, last_provider_event_id: event.id, updated_at: new Date().toISOString() }).eq("provider_subscription_id", providerId);
      if (update.error) throw update.error;
      const profile = await db.from("artist_profiles").update({ subscription_status: status, entitlement_source: "payment", entitlement_updated_by: null, updated_at: new Date().toISOString() }).eq("id", found.data.artist_id);
      if (profile.error) throw profile.error;
    } else {
      await db.from("stripe_webhook_events").update({ status: "ignored", processed_at: new Date().toISOString() }).eq("event_id", event.id);
      return json({ received: true, ignored: true });
    }

    await db.from("stripe_webhook_events").update({ status: "processed", processed_at: new Date().toISOString() }).eq("event_id", event.id);
    return json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.from("stripe_webhook_events").update({ status: "failed", error_message: message.slice(0, 1000), processed_at: new Date().toISOString() }).eq("event_id", event.id);
    return json({ error: message }, 500);
  }
});
