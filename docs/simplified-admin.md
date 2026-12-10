# Simplified release operations admin — 2026-12-10

The admin entry point is rebuilt, not layered over the old dashboard. It loads only the new operations model, stylesheet and controller. Existing artist pages and backend services are unchanged.

## Main tabs

- Releases: review metadata, audio/artwork, stored PDF agreement; approve cleared releases or deny with a reason.
- Fix Issues: edit metadata and rerun readiness, request specific corrections from the artist, or return an undelivered approved release to review. Dispatched releases are protected from that return action.
- Confirm Delivery: download media, export metadata/private file links, and explicitly record a real Labelcaster delivery reference. Optionally retain the provider-issued valid UPC.
- Completed & Monitoring: only records with delivered_at, monitoring_at, reference and matching monitoring state. Open confirmation history or linked artist royalty activity.
- Royalties: import Labelcaster/Mogul CSVs; review statements; verify Labelcaster matches; approve reconciled money to the ledger; hold/reject or reprocess stored Mogul statements. No payouts are triggered.
- Playlist Queue: listen/download, approve, or remove without deleting the source audio.

Removed from the admin page: agent directory, mock reports, flow diagrams, worker activation, platform configuration matrices, redundant approval desks, account/tier management, EPK/chat administration, archive/audit navigation and separate duplicate import pages. Existing records and services are retained, not deleted. Contract and media actions live on each release instead of redundant tabs.

The visual design is changed to a light, high-contrast operations workspace with a dark navy rail, emerald primary actions, short status cards, responsive dialogs, clickable action counters and explicit completed-release evidence. No splash delay, blurred background globe or neon control grid remains on admin.

## Verification

All Node regression tests and new evidence-gating/model tests passed. The new runtime test clicks navigation, corrections, approval, delivery dialog, monitoring evidence, artist royalties, statement review, playlist approval/removal and media handling through a synthetic SDK. Browser QA checked the actual new layout, saved a correction and exercised the final delivery-to-monitoring transition using synthetic data, with no production mutations. Temporary QA pages were removed before packaging. Production remains role-gated; live artist/admin mutations and actual external provider receipt were not performed during this UI change.

Test dependencies are pinned in tests/package.json and tests/package-lock.json. Run npm ci --prefix tests, then node tests/admin-operations-runtime.cjs, or run all tests/*.cjs from the repository root.
