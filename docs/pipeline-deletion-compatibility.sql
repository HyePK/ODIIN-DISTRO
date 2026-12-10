-- Derived workflow rows must not prevent the existing explicit administrator deletion workflow.
alter table public.odiin_workflow_events drop constraint odiin_workflow_events_workflow_id_fkey;
alter table public.odiin_workflow_events add constraint odiin_workflow_events_workflow_id_fkey foreign key(workflow_id) references public.odiin_submission_workflow(id) on delete cascade;
alter table public.odiin_workflow_events drop constraint odiin_workflow_events_release_id_fkey;
alter table public.odiin_workflow_events add constraint odiin_workflow_events_release_id_fkey foreign key(release_id) references public.releases(id) on delete cascade;
alter table public.odiin_submission_workflow drop constraint odiin_submission_workflow_release_id_fkey;
alter table public.odiin_submission_workflow add constraint odiin_submission_workflow_release_id_fkey foreign key(release_id) references public.releases(id) on delete cascade;
alter table public.odiin_submission_workflow drop constraint odiin_submission_workflow_recording_id_fkey;
alter table public.odiin_submission_workflow add constraint odiin_submission_workflow_recording_id_fkey foreign key(recording_id) references public.recordings(id) on delete cascade;
