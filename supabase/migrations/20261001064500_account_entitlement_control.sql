alter table public.artist_profiles
  add column if not exists entitlement_source text not null default 'user',
  add column if not exists entitlement_updated_by uuid references auth.users(id) on delete set null;

alter table public.artist_profiles drop constraint if exists artist_profiles_entitlement_source_check;
alter table public.artist_profiles add constraint artist_profiles_entitlement_source_check
  check (entitlement_source in ('user','payment','admin'));

create or replace function public.expire_artist_entitlements()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.subscription_current_period_end is not null
     and new.subscription_current_period_end <= now()
     and new.tier <> 'free' then
    new.tier := 'free';
    new.subscription_status := 'expired';
    new.subscription_price_cents := 0;
    new.entitlement_source := 'user';
    new.entitlement_updated_by := null;
  end if;
  return new;
end; $$;

drop trigger if exists expire_artist_entitlements on public.artist_profiles;
create trigger expire_artist_entitlements
before insert or update on public.artist_profiles
for each row execute function public.expire_artist_entitlements();
