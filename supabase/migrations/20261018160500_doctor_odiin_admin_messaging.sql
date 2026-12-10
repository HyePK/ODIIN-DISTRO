-- Limit artist messages to inserts and give verified administrators full conversation control.
drop policy if exists doctor_messages_artist_update on public.doctor_odiin_messages;

drop policy if exists doctor_messages_admin_all on public.doctor_odiin_messages;
create policy doctor_messages_admin_all on public.doctor_odiin_messages for all to authenticated
using (private.is_admin()) with check (private.is_admin());

grant delete on public.doctor_odiin_messages to authenticated;
