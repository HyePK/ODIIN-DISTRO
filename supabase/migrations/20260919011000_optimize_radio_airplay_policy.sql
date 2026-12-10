drop policy if exists radio_airplay_artist_or_admin_select on public.radio_airplay_events;
create policy radio_airplay_artist_or_admin_select
on public.radio_airplay_events for select to authenticated
using (artist_id = (select auth.uid()) or (select private.is_admin()));
