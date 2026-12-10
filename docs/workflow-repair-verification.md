# Artist workflow repair — 2026-09-17

Verified against the live Supabase project with a dedicated disposable sandbox artist and generated WAV/PNG media:

- Password sign-in succeeded.
- Audio and artwork storage upload succeeded.
- Transactional release submission created the release, recording, track link, and valid master/artwork asset records.
- Three sandbox destination jobs were held without external delivery.
- Repeating submission with the same release ID created no duplicate jobs or records.
- Paid chat message and image attachment writes persisted and were readable.
- Artist biography and photo path updates succeeded after correcting column permissions.
- EPK draft content round-tripped to the database.
- Authenticated EPK generation returned HTTP 200 and a downloadable stored HTML file containing the expanded sections.
- Cross-artist draft reads returned no records; chat impersonation and tier edits were blocked.
- Anonymous EPK generation returned HTTP 401.
- Auth routing regression tests passed for login, duplicate events, refresh, delayed initial state, logout and onboarding.

External delivery limitation: the queue records intentions and review status. No approved server-side provider mapping is configured; the Mogul connector returned HTTP 503 initially, then recovered. The connected account has active Mogul registration preferences, SoundExchange SUCCESS, and Labelcaster as a manual royalty-statement source; these do not supply the website with an outbound release-upload API. Metadata export is available to authorized admins. Automatic review rejected blanket admin read access to source media. A narrower approved policy permits only the verified owner account to read media linked to a non-sandbox submitted release with an active Mogul/Labelcaster queue job. Other artists and admins do not receive that additional access.

EPK gateway JWT verification remains enabled. The revised endpoint also validates the user with Supabase Auth, checks the stored tier, and handles CORS and exceptions.

An existing project advisory remains: leaked-password protection is disabled. https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
