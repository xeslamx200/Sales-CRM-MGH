-- 20261104001043 - Software section: the sales people on the software line SEE and DOWNLOAD the project files too.
-- Only the software team (and the company's admins) upload, remove files and mark stages delivered: add_software_file / delete_software_file
-- keep their app.software_team check (migration 1041). This only widens who can read the rows (and so open them through the download route).
-- Rollback: supabase/rollbacks/20261104001043_software_files_readable_by_sales.rollback.sql
drop policy software_files_select on public.software_files;
create policy software_files_select on public.software_files for select to authenticated using (app.software_access(company_id));
