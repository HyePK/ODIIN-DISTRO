-- Existing ownership RLS still applies; billing/status columns remain protected.
grant update (bio,genres,city,state_region,booking_email,website_url,social_links,avatar_path,banner_path) on public.artist_profiles to authenticated;
