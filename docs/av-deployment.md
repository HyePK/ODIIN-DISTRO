# Audiovisual integration rollout

The complete source agreement is `master-audiovisual-draft.md`. It explicitly requires attorney review and leaves entity identity, Schedule C financial terms, and other selections unresolved. Do not create a `signed` `av_agreements` record or distribute a title until an approved version and completed schedules are installed, signed, and securely archived. The database approval trigger requires a signed agreement and passed master/chain-of-title QC.

1. Review the Supabase migration on a database branch, then apply `20261106090000_av_distribution.sql` to the shared Distro project. Validate RLS as a creator, another creator, administrator, and anonymous visitor; verify resumable upload, storage isolation, and the usage RPC. Do not apply the migration before those checks.
2. Deploy the `av-admin` Edge Function with JWT verification. It targets the first internal destination at `https://odiinstreaming.com/api/internal/distro-av` unless `ODIIN_STREAMING_AV_RECEIVER_URL` is explicitly set. Store the signing key in Supabase Vault under `odiin-av-sync` using `20261106110000_av_sync_vault.sql`. Use the matching key as `ODIIN_AV_SYNC_SECRET` in Streaming's server environment. Never place it in the static site or Git.
3. Apply Streaming D1 migration `0025_talented_satana.sql` before deploying its receiver. Build and test the Streaming branch; configure `ODIIN_AV_SYNC_SECRET`, then deploy Streaming. Test a nonmonetized approved sandbox title and a takedown end to end before allowing any real delivery.
4. Deploy the Distro static `dist/` site after its Supabase migration and Edge Function are verified. Recheck creator identity, asset access, admin review, signed agreement gate, delivery acknowledgment, territory and term expiry, takedown, and playback report mapping.

The existing Streaming royalty event amounts are imported as immutable source facts. `av_creator_usage_report()` exposes gross and creator amounts for reconciliation; it does not post a ledger balance or authorize a payout. Schedule C must explicitly settle allocation and payout terms before either is activated.

The GitHub repositories `HyePK/ODIIN-DISTRO` and `HyePK/ODIIN-STREAMING` currently lag the live Sites source revisions. Reconcile those histories before selecting a GitHub branch as a deployment source; do not replace live Sites code with their older contents.
