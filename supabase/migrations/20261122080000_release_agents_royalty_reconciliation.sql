-- ODIIN release-agent registry and royalty reconciliation controls.
-- Labelcaster remains the primary DSP/master royalty payment source.
-- Mogul duplicates are informational; distinct rights income remains separately payable.

create table if not exists public.release_agent_definitions (
  agent_key text primary key,
  position smallint not null unique check (position between 1 and 10),
  name text not null,
  purpose text not null,
  automation_scope text[] not null default '{}',
  admin_decisions text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.release_agent_definitions(agent_key,position,name,purpose,automation_scope,admin_decisions)
values
 ('intake',1,'Release Intake Agent','Checks that every release has the required artist, title, type, date, master and artwork.',array['submission completeness','required files','release date'],array[]::text[]),
 ('quality',2,'Audio & Artwork Agent','Checks master and cover-file readiness and reports missing or invalid assets.',array['audio readiness','artwork readiness','file evidence'],array['approve exceptional files']),
 ('metadata',3,'Metadata & Identifier Agent','Checks titles, credits, UPC and ISRC readiness while protecting migration identifiers.',array['metadata format','UPC readiness','ISRC preservation','duplicate identifiers'],array['approve identifier exceptions']),
 ('rights',4,'Rights & Splits Agent','Checks ownership, writers, publishers, PRO/IPI data and 100 percent splits.',array['rights ownership','writer splits','publisher splits','PRO and IPI'],array['resolve ownership or split disputes']),
 ('agreements',5,'Agreement Agent','Selects the correct agreement, tracks signatures and blocks unsigned releases.',array['agreement selection','signature tracking','signed record retention'],array['approve contract exceptions']),
 ('approval',6,'Admin Approval Agent','Builds the final review packet and waits for an administrator decision.',array['review packet','risk summary','correction notice'],array['approve','return for correction','hold','deny']),
 ('labelcaster',7,'Labelcaster Delivery Agent','Packages approved releases, tracks delivery acknowledgements and stores provider references.',array['delivery package','provider submission','acknowledgement tracking'],array['approve material delivery changes']),
 ('stores',8,'DSP Store Monitoring Agent','Tracks store acceptance, rejections, links, updates and release availability.',array['store status','technical corrections','live links'],array['approve artistic or rights changes','approve takedowns']),
 ('mogul',9,'Mogul Rights Agent','Matches Mogul catalog, registration and recovery data to the correct recording and composition.',array['catalog matching','registration status','recovery discovery'],array['resolve ownership conflicts']),
 ('royalties',10,'Royalty Reconciliation Agent','Matches Labelcaster and Mogul lines, blocks duplicates and prepares cleared balances.',array['source matching','duplicate detection','rights classification','balance preparation'],array['approve unclear matches','approve payouts'])
on conflict (agent_key) do update set
 position=excluded.position,name=excluded.name,purpose=excluded.purpose,
 automation_scope=excluded.automation_scope,admin_decisions=excluded.admin_decisions,
 active=true,updated_at=now();

create table if not exists public.royalty_reconciliation_rules (
  rule_key text primary key,
  priority smallint not null unique,
  name text not null,
  rule_text text not null,
  action text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.royalty_reconciliation_rules(rule_key,priority,name,rule_text,action)
values
 ('labelcaster_master_source',1,'Labelcaster is the master payment source','DSP master-recording royalties paid through Labelcaster are counted from Labelcaster once.','Treat the Labelcaster line as the payable source after cash receipt and admin approval.'),
 ('mogul_overlap_info_only',2,'Mogul overlap is information only','A Mogul line matching a Labelcaster master royalty is the same money viewed through another source.','Link it to the Labelcaster line, mark it duplicate information, and add no payable balance.'),
 ('different_rights_are_unique',3,'Different royalty rights remain separate','Publishing, mechanical, public-performance and neighboring-rights income is not a duplicate of the master royalty.','Keep each right type as its own unique royalty and apply only its authorized fee and splits.'),
 ('uncertain_match_hold',4,'Unclear matches are held','A line without enough identifiers or period detail cannot safely be paid or discarded.','Set reconciliation to review required and keep the amount out of available balance.'),
 ('cash_and_approval_required',5,'Payment requires cash and approval','Identified income is not the same as money received and cleared.','Do not make a line payable until receipt is confirmed, splits are valid, tax/KYC requirements pass and an admin approves payout.'),
 ('negative_adjustment_link',6,'Adjustments follow the original royalty','Negative corrections and reversals must be attached to the original source and reporting period.','Reduce the related cleared balance without creating a second positive royalty.'),
 ('source_line_identity',7,'Every source row keeps its identity','Each imported row must retain its provider, statement and source-line identifiers.','Reject an exact re-import from the same provider and statement.'),
 ('fingerprint_is_candidate',8,'Fingerprint matches require evidence','ISRC, DSP, periods, territory, usage, amount, currency and right type create a matching fingerprint.','Use the fingerprint to suggest a match; only auto-classify the narrow Labelcaster/Mogul master overlap.'),
 ('artist_balance_unique_only',9,'Artist balances use unique cleared lines','Gross identified totals may include overlapping views, but the payable ledger may not.','Post only confirmed unique, received and approved lines to the artist balance.'),
 ('audit_every_decision',10,'Every reconciliation is auditable','Automatic and manual match decisions require a reason, timestamp and actor.','Retain the original source row and the complete reconciliation history.')
on conflict (rule_key) do update set priority=excluded.priority,name=excluded.name,
 rule_text=excluded.rule_text,action=excluded.action,active=true,updated_at=now();

alter table public.external_statements
  add column if not exists source_statement_id text,
  add column if not exists payment_received_at timestamptz,
  add column if not exists imported_at timestamptz not null default now();

alter table public.external_statement_lines
  add column if not exists source_line_id text,
  add column if not exists source_transaction_id text,
  add column if not exists release_id uuid references public.releases(id) on delete set null,
  add column if not exists artist_id uuid references public.artist_profiles(id) on delete set null,
  add column if not exists upc text,
  add column if not exists dsp text,
  add column if not exists right_type text not null default 'unknown',
  add column if not exists usage_type text,
  add column if not exists usage_period_start date,
  add column if not exists usage_period_end date,
  add column if not exists report_period_start date,
  add column if not exists report_period_end date,
  add column if not exists currency character(3) not null default 'USD',
  add column if not exists fee_amount_cents bigint not null default 0,
  add column if not exists net_amount_cents bigint,
  add column if not exists economic_fingerprint text,
  add column if not exists reconciliation_status text not null default 'unreviewed',
  add column if not exists duplicate_of uuid references public.external_statement_lines(id) on delete set null,
  add column if not exists payable_status text not null default 'held',
  add column if not exists payment_received_at timestamptz,
  add column if not exists admin_approved_by uuid references auth.users(id) on delete set null,
  add column if not exists admin_approved_at timestamptz,
  add column if not exists reconciliation_reason text,
  add column if not exists raw_payload jsonb not null default '{}'::jsonb;

do $$ begin
  alter table public.external_statement_lines add constraint external_statement_lines_reconciliation_status_check
    check (reconciliation_status in ('unreviewed','confirmed_unique','duplicate_info_only','review_required','adjustment','rejected'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.external_statement_lines add constraint external_statement_lines_payable_status_check
    check (payable_status in ('held','not_payable','pending_approval','available','paid','reversed'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.external_statement_lines add constraint external_statement_lines_right_type_check
    check (right_type in ('unknown','master','publishing','mechanical','performance','neighboring','content_id','internal'));
exception when duplicate_object then null; end $$;

create unique index if not exists external_statement_source_line_uidx
  on public.external_statement_lines(statement_id,source_line_id) where source_line_id is not null;
create index if not exists external_statement_lines_fingerprint_idx
  on public.external_statement_lines(economic_fingerprint) where economic_fingerprint is not null;
create index if not exists external_statement_lines_artist_idx on public.external_statement_lines(artist_id);
create index if not exists external_statement_lines_release_idx on public.external_statement_lines(release_id);
create index if not exists external_statement_lines_recording_idx on public.external_statement_lines(recording_id);
create index if not exists external_statement_lines_reconciliation_idx
  on public.external_statement_lines(reconciliation_status,payable_status);

create or replace function private.royalty_line_fingerprint(
  p_isrc text,p_dsp text,p_right_type text,p_territory text,p_usage_type text,
  p_usage_start date,p_usage_end date,p_report_start date,p_report_end date,
  p_usage_count bigint,p_gross bigint,p_currency text
) returns text language sql immutable set search_path='' as $$
  select md5(concat_ws('|',
    upper(regexp_replace(coalesce(p_isrc,''),'[^A-Z0-9]','','g')),
    lower(trim(coalesce(p_dsp,''))),lower(trim(coalesce(p_right_type,'unknown'))),
    upper(trim(coalesce(p_territory,''))),lower(trim(coalesce(p_usage_type,''))),
    coalesce(p_usage_start::text,''),coalesce(p_usage_end::text,''),
    coalesce(p_report_start::text,''),coalesce(p_report_end::text,''),
    coalesce(p_usage_count,0)::text,coalesce(p_gross,0)::text,upper(coalesce(p_currency,'USD'))
  ));
$$;

create or replace function private.prepare_royalty_line()
returns trigger language plpgsql set search_path='' as $$
begin
  new.net_amount_cents := coalesce(new.net_amount_cents,new.gross_amount_cents-coalesce(new.fee_amount_cents,0));
  new.economic_fingerprint := private.royalty_line_fingerprint(
    new.isrc,new.dsp,new.right_type,new.territory,new.usage_type,
    new.usage_period_start,new.usage_period_end,new.report_period_start,new.report_period_end,
    new.usage_count,new.gross_amount_cents,new.currency
  );
  return new;
end $$;

drop trigger if exists prepare_royalty_line on public.external_statement_lines;
create trigger prepare_royalty_line before insert or update of
 isrc,dsp,right_type,territory,usage_type,usage_period_start,usage_period_end,
 report_period_start,report_period_end,usage_count,gross_amount_cents,currency,fee_amount_cents,net_amount_cents
on public.external_statement_lines for each row execute function private.prepare_royalty_line();

create or replace function public.reconcile_royalty_line(target_line uuid)
returns public.external_statement_lines
language plpgsql security invoker set search_path='' as $$
declare
  target public.external_statement_lines%rowtype;
  target_provider text;
  match_line public.external_statement_lines%rowtype;
  match_provider text;
begin
  if not private.is_admin() then raise exception 'Administrator access required'; end if;
  select l into target from public.external_statement_lines l where l.id=target_line;
  if target.id is null then raise exception 'Royalty line not found'; end if;
  select lower(s.provider) into target_provider from public.external_statements s where s.id=target.statement_id;

  select l into match_line
  from public.external_statement_lines l join public.external_statements s on s.id=l.statement_id
  where l.id<>target.id and l.economic_fingerprint=target.economic_fingerprint
    and lower(s.provider)<>target_provider
  order by case when lower(s.provider) like '%labelcaster%' then 0 else 1 end,l.created_at
  limit 1;
  if match_line.id is not null then
    select lower(s.provider) into match_provider from public.external_statements s where s.id=match_line.statement_id;
  end if;

  if match_line.id is not null and target.right_type='master'
     and ((target_provider like '%mogul%' and match_provider like '%labelcaster%')
       or (target_provider like '%labelcaster%' and match_provider like '%mogul%')) then
    if target_provider like '%mogul%' then
      update public.external_statement_lines set reconciliation_status='duplicate_info_only',duplicate_of=match_line.id,
        payable_status='not_payable',reconciliation_reason='Mogul master royalty matches the Labelcaster payment-source line.'
      where id=target.id returning * into target;
    else
      update public.external_statement_lines set reconciliation_status='confirmed_unique',duplicate_of=null,
        payable_status='held',
        reconciliation_reason='Labelcaster is the primary DSP master-royalty payment source.'
      where id=target.id returning * into target;
      update public.external_statement_lines set reconciliation_status='duplicate_info_only',duplicate_of=target.id,
        payable_status='not_payable',reconciliation_reason='Mogul master royalty matches the Labelcaster payment-source line.'
      where id=match_line.id;
    end if;
  elsif match_line.id is not null and target.right_type=match_line.right_type then
    update public.external_statement_lines set reconciliation_status='review_required',payable_status='held',
      reconciliation_reason='A cross-source fingerprint match exists and requires administrator review.'
    where id=target.id returning * into target;
  elsif target.right_type in ('publishing','mechanical','performance','neighboring','content_id','internal') then
    update public.external_statement_lines set reconciliation_status='confirmed_unique',duplicate_of=null,
      payable_status='held',
      reconciliation_reason='This is a distinct royalty right, not a duplicate master royalty.'
    where id=target.id returning * into target;
  else
    update public.external_statement_lines set reconciliation_status='review_required',payable_status='held',
      reconciliation_reason='Not enough evidence exists to safely pay or discard this royalty line.'
    where id=target.id returning * into target;
  end if;
  return target;
end $$;

revoke all on function public.reconcile_royalty_line(uuid) from public,anon;
grant execute on function public.reconcile_royalty_line(uuid) to authenticated,service_role;

alter table public.release_agent_definitions enable row level security;
alter table public.royalty_reconciliation_rules enable row level security;

drop policy if exists release_agent_definitions_admin_read on public.release_agent_definitions;
create policy release_agent_definitions_admin_read on public.release_agent_definitions for select to authenticated
 using (private.is_admin());
drop policy if exists royalty_reconciliation_rules_admin_read on public.royalty_reconciliation_rules;
create policy royalty_reconciliation_rules_admin_read on public.royalty_reconciliation_rules for select to authenticated
 using (private.is_admin());

grant select on public.release_agent_definitions,public.royalty_reconciliation_rules to authenticated;

create or replace view public.royalty_admin_rollup with (security_invoker=true) as
select
  coalesce(l.artist_id,s.artist_id,r.owner_artist_id) as artist_id,
  p.artist_name,
  l.recording_id,
  r.title as song_title,
  r.isrc,
  lower(s.provider) as source_provider,
  l.dsp,
  l.right_type,
  l.reconciliation_status,
  l.payable_status,
  sum(coalesce(l.usage_count,0))::bigint as total_plays,
  sum(coalesce(l.gross_amount_cents,0))::bigint as gross_cents,
  sum(coalesce(l.fee_amount_cents,0))::bigint as fee_cents,
  sum(coalesce(l.net_amount_cents,l.gross_amount_cents,0))::bigint as net_cents,
  min(coalesce(l.usage_period_start,s.period_start)) as period_start,
  max(coalesce(l.usage_period_end,s.period_end)) as period_end
from public.external_statement_lines l
join public.external_statements s on s.id=l.statement_id
left join public.recordings r on r.id=l.recording_id
left join public.artist_profiles p on p.id=coalesce(l.artist_id,s.artist_id,r.owner_artist_id)
group by coalesce(l.artist_id,s.artist_id,r.owner_artist_id),p.artist_name,l.recording_id,r.title,r.isrc,
 lower(s.provider),l.dsp,l.right_type,l.reconciliation_status,l.payable_status;

revoke all on public.royalty_admin_rollup from anon;
grant select on public.royalty_admin_rollup to authenticated;

