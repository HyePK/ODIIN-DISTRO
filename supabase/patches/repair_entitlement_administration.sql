create or replace function public.protect_artist_entitlements() returns trigger language plpgsql set search_path=public,private as $$
begin
 if not private.is_admin() and current_user <> 'service_role' then
  new.tier:=old.tier;new.subscription_status:=old.subscription_status;
  new.subscription_price_cents:=old.subscription_price_cents;new.subscription_current_period_end:=old.subscription_current_period_end;
  new.audiodiin_period_start:=old.audiodiin_period_start;new.audiodiin_uses:=old.audiodiin_uses;
 end if;return new;
end;$$;
