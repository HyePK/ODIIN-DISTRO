# Upload and release pipeline verification — 2026-12-10

Artist upload explicitly selects Playlist or Release. Playlist submit is an authenticated, atomic backend transaction and requires verified artist-scoped uploaded audio. No distribution license is fabricated for playlist submissions. Release submit retains the confirmed signature/PDF flow and protected ISRC allocator. UPC assignment is requested from Labelcaster, never fabricated and never a prerelease blocker.

Database triggers check every change to release metadata, tracks, recordings, assets, agreements and delivery jobs. Checks verify stored private objects, per-track audio links, artwork, track metadata/ISRC uniqueness, ownership and an accepted agreement with its stored PDF. They populate Release Requests, missing-item lists, Cleared for Release events and admin notifications. Artists cannot directly write clearance or delivery state.

Admin has Playlist Queue, Release Requests and Royalty Monitoring tabs. Manual Labelcaster authorization, media downloads, metadata package export and receipt entry are available. API delivery remains explicit and requires configured official credentials/mapping. Acceptance alone does not start Royalty Monitoring: completed delivery plus a reference does. No royalties, PRO/MLC/IPI, publishing splits or registration confirmations block distribution. Existing royalty imports and dashboards remain separate.

Bound uploads cannot be overwritten or deleted using artist credentials. File correction uses a new unique path, retains prior assets and files, and updates the active recording link. Provider packages select the active master instead of superseded files. Source and deployment assets are mirrored. Realtime subscriptions plus a 15-second fallback refresh keep status views current and label refresh failures rather than implying success.

## Tests performed

- All Node regression tests in `tests/*.cjs` passed, including upload retries, sessions, permission denial, signature confirmation/PDF archiving, metadata review and provider transport tests.
- `tests/pipeline-database.sql` executed against the real Supabase functions in a rolled-back transaction. It checks atomic playlist routing/retry/approval/removal, release metadata/file/signature gates, automatic clearance events, correction preserving original media, admin authorization, accepted-vs-delivered distinction and nonblocking monitoring handoff. Storage objects in this SQL test are metadata fixtures, not uploaded audio bytes.
- Browser preview checked the actual Playlist/Release selector, release agreement navigation, artist Fix Release/Submission Status tabs, admin authentication gate and absence of app script errors. A page-detection defect found by this test was corrected.
- Before/after production counts: 11 releases, 34 recordings, 18 assets, 18 playlist entries, 1 agreement. Existing money records were not changed. Derived workflow records were added; no existing release was signed, approved or sent by these tests.

## Verification boundaries

Provider response handling is tested against a mock provider, not a live Labelcaster submission. No external distribution or registration was initiated. Manual delivery references must represent actual provider receipt/delivery. The browser did not have an authenticated artist/admin session, so a complete signed-in, real-file browser upload and actual Labelcaster receipt remain unverified. The existing leaked-password-protection warning and other pre-existing Supabase warnings are outside this pipeline change; no new error-level advisory was observed.
