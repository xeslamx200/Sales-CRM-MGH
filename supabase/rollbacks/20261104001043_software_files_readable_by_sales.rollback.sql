-- Undo 1043: the files are read by the software team (and admins) only again.
drop policy software_files_select on public.software_files;
create policy software_files_select on public.software_files for select to authenticated using (app.software_team(company_id));
