-- Undo 1046 (who works on each project is forgotten; the log lines already written stay).
drop trigger software_assignee_log on public.software_assignees;
drop function app.software_assignee_log();
drop function public.set_software_assignees(uuid, uuid[]);
drop function public.software_team_people(uuid);
drop function app.is_software_team_user(uuid, uuid);
drop table public.software_assignees;
