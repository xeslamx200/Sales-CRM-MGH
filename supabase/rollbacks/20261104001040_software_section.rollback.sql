-- Removes the software section (1040). Refuses while any project exists, so nothing is lost by accident: delete the projects in the CRM first.
do $$
begin
  if exists (select 1 from public.software_projects) then
    raise exception 'software_projects is not empty: delete the projects first';
  end if;
end $$;
drop function if exists public.set_software_member(uuid, uuid, boolean);
drop function if exists public.delete_software_file(uuid);
drop function if exists public.add_software_file(uuid, uuid, text, text, text, text, text, bigint);
drop function if exists public.delete_software_deliverable(uuid);
drop function if exists public.add_software_deliverable(uuid, text, text);
drop function if exists public.set_software_deliverable(uuid, boolean, text);
drop function if exists public.delete_software_project(uuid);
drop function if exists public.save_software_project(uuid, uuid, jsonb);
drop table if exists public.software_files;
drop table if exists public.software_deliverables;
drop table if exists public.software_projects;
drop table if exists public.software_members;
drop function if exists app.software_access(uuid);
