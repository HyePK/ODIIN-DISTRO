-- Follow-up indexes for the royalty reconciliation foreign keys.
drop index if exists public.external_statement_lines_recording_idx;
create index if not exists external_statement_lines_duplicate_idx
  on public.external_statement_lines(duplicate_of) where duplicate_of is not null;
create index if not exists external_statement_lines_admin_approval_idx
  on public.external_statement_lines(admin_approved_by) where admin_approved_by is not null;
