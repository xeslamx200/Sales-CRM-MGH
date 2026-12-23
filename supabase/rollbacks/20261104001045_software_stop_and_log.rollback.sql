-- Undo 1045 (the project log and stop reasons are forgotten; a stopped project keeps its status).
drop function public.software_project_story(uuid);
drop function public.set_software_project_status(uuid, text, text);
drop trigger software_meeting_log on public.software_meetings;
drop trigger software_file_log on public.software_files;
drop trigger software_deliverable_log on public.software_deliverables;
drop trigger software_project_log on public.software_projects;
drop trigger software_project_guard on public.software_projects;
drop function app.software_meeting_log();
drop function app.software_file_log();
drop function app.software_deliverable_log();
drop function app.software_project_log();
drop function app.software_project_guard();
drop function app.software_log(uuid, uuid, text, jsonb);
drop table public.software_events;
alter table public.software_projects drop column stop_reason, drop column stopped_at, drop column stopped_by;
