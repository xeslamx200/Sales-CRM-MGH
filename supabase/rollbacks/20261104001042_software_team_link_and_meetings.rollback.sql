-- Undo 1042 (the meetings and the chosen software team are lost; refuses while any meeting exists).
do $$ begin
  if exists (select 1 from public.software_meetings) then raise exception 'software_meetings is not empty: delete the meetings first'; end if;
end $$;
drop function public.delete_software_meeting(uuid);
drop function public.save_software_meeting(uuid, uuid, timestamptz, text, text, text, text);
drop table public.software_meetings;
drop function public.set_software_team(uuid, uuid);
drop function public.my_software_companies();
drop policy software_settings_select on public.software_settings;
create or replace function app.software_access(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid()))
  )
$$;
create or replace function app.software_team(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid() and m.is_team))
  )
$$;
drop table public.software_settings;
drop function app.in_software_crm_team(uuid);
