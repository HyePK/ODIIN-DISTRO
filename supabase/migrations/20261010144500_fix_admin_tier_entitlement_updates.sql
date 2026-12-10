-- Admin tier changes are performed by the server-side admin endpoint with the
-- service-role client. Return before consulting the private admin helper so
-- service_role does not need USAGE on the private schema.
create or replace function public.protect_artist_entitlements()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'service_role' then
    return new;
  end if;

  if not private.is_admin() then
    new.tier := old.tier;
    new.subscription_status := old.subscription_status;
    new.subscription_price_cents := old.subscription_price_cents;
    new.subscription_current_period_end := old.subscription_current_period_end;
    new.audiodiin_period_start := old.audiodiin_period_start;
    new.audiodiin_uses := old.audiodiin_uses;
    new.entitlement_source := old.entitlement_source;
    new.entitlement_updated_by := old.entitlement_updated_by;
  end if;

  return new;
end;
$$;
