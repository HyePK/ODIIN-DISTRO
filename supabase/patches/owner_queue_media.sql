create policy owner_queued_release_media_read on storage.objects for select to authenticated using (
 bucket_id in ('release-audio','release-artwork')
 and (select auth.uid()) = '5775b943-c3c7-4dbd-bb9e-0b53abc338f3'::uuid
 and private.is_admin()
 and exists (
 select 1 from public.assets a join public.releases r on r.id=a.release_id join public.distribution_jobs j on j.release_id=r.id
 where a.bucket_id=objects.bucket_id and a.object_path=objects.name
 and r.is_sandbox=false and r.status='review'
 and j.destination in ('Mogul registration','Labelcaster')
 and j.status in ('queued','validating','blocked','ready')
 )
);