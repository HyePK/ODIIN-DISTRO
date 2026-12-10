-- Votes are accepted only through the validated playlist-vote Edge Function.
drop policy if exists global_playlist_votes_no_direct_access on public.global_playlist_votes;
create policy global_playlist_votes_no_direct_access
on public.global_playlist_votes
for all to anon,authenticated
using (false)
with check (false);
