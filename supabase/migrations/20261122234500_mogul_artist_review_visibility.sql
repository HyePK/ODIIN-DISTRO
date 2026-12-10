-- Matched source reports may be shown to their artist before accounting approval.
-- Approval still controls ledger posting, financial totals, registrations and payouts.
drop policy if exists mogul_registrations_read on public.mogul_registration_records;
create policy mogul_registrations_read on public.mogul_registration_records for select to authenticated
  using (private.is_admin() or artist_id=(select auth.uid()));
drop policy if exists mogul_royalties_read on public.mogul_royalty_records;
create policy mogul_royalties_read on public.mogul_royalty_records for select to authenticated
  using (private.is_admin() or artist_id=(select auth.uid()));
