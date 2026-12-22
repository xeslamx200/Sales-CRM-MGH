-- 20261104001041 - Software section: two kinds of listed people.
--  * the software TEAM (is_team) and the company's admins: everything, including uploading, seeing and downloading the project files and marking stages delivered.
--  * the other listed people (the sales people on the software line): the client details of a project (create / edit) and the stage progress, read-only;
--    they never see, open or download the files (row security hides the rows, so the download route finds nothing either).
-- Additive: one column (people already listed become "not team", the safe default), one function, and the five file / stage functions re-created
-- with the stricter check. Rollback: supabase/rollbacks/20261104001041_software_team.rollback.sql

alter table public.software_members add column is_team boolean not null default false;

create or replace function app.software_team(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid() and m.is_team))
  )
$$;
revoke all on function app.software_team(uuid) from public, anon;
grant execute on function app.software_team(uuid) to authenticated, service_role;

drop policy software_files_select on public.software_files;
create policy software_files_select on public.software_files for select to authenticated using (app.software_team(company_id));

create or replace function public.set_software_deliverable(p_id uuid, p_delivered boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.software_deliverables;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into x from public.software_deliverables where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(x.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'software.invalid' using errcode = '23514'; end if;
  update public.software_deliverables set is_delivered = coalesce(p_delivered, false),
    delivered_at = case when coalesce(p_delivered, false) then coalesce(delivered_at, now()) else null end,
    delivered_by = case when coalesce(p_delivered, false) then coalesce(delivered_by, auth.uid()) else null end,
    note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_id;
  update public.software_projects set updated_by = auth.uid(), updated_at = now() where id = x.project_id;
  perform app.write_audit(x.company_id, case when coalesce(p_delivered, false) then 'software_deliverable.delivered' else 'software_deliverable.reopened' end,
    'software_deliverable', p_id, jsonb_build_object('project_id', x.project_id, 'stage', x.stage));
end $$;

create or replace function public.add_software_deliverable(p_project_id uuid, p_stage text, p_title text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_id uuid; v_title text := btrim(coalesce(p_title, ''));
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_project_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_stage not in ('proposal', 'documentation', 'design', 'development', 'testing', 'delivery') or length(v_title) < 1 or length(v_title) > 200 then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if (select count(*) from public.software_deliverables where project_id = p_project_id) >= 100 then raise exception 'software.too_many' using errcode = '23514'; end if;
  insert into public.software_deliverables (project_id, company_id, stage, title, sort_order)
  values (p_project_id, p.company_id, p_stage, v_title,
    coalesce((select max(sort_order) from public.software_deliverables where project_id = p_project_id and stage = p_stage), array_position(array['proposal', 'documentation', 'design', 'development', 'testing', 'delivery'], p_stage) * 100) + 1)
  returning id into v_id;
  perform app.write_audit(p.company_id, 'software_deliverable.added', 'software_deliverable', v_id, jsonb_build_object('project_id', p_project_id, 'stage', p_stage));
  return v_id;
end $$;

create or replace function public.delete_software_deliverable(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.software_deliverables;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into x from public.software_deliverables where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(x.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.software_deliverables where id = p_id;
  perform app.write_audit(x.company_id, 'software_deliverable.deleted', 'software_deliverable', p_id, jsonb_build_object('project_id', x.project_id, 'stage', x.stage));
end $$;

create or replace function public.add_software_file(
  p_project_id uuid, p_deliverable_id uuid, p_kind text, p_title text, p_storage_path text, p_url text, p_mime_type text, p_size bigint
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_id uuid; v_title text := btrim(coalesce(p_title, ''));
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_project_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_kind not in ('proposal', 'documentation', 'spec', 'other') or length(v_title) < 1 or length(v_title) > 200 then raise exception 'software.invalid' using errcode = '23514'; end if;
  if (p_storage_path is null) = (p_url is null) then raise exception 'software.invalid_file' using errcode = '23514'; end if;
  if p_storage_path is not null and (p_storage_path !~ ('^software/' || p.company_id || '/' || p.id || '/[A-Za-z0-9._-]+/[^/]{1,200}$') or coalesce(p_size, 0) <= 0) then
    raise exception 'software.invalid_file' using errcode = '23514';
  end if;
  if p_url is not null and (p_url !~ '^https?://[^\s]+$' or length(p_url) > 1000) then raise exception 'software.invalid_file' using errcode = '23514'; end if;
  if p_deliverable_id is not null and not exists (select 1 from public.software_deliverables x where x.id = p_deliverable_id and x.project_id = p_project_id) then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if (select count(*) from public.software_files where project_id = p_project_id) >= 200 then raise exception 'software.too_many' using errcode = '23514'; end if;
  insert into public.software_files (project_id, company_id, deliverable_id, kind, title, storage_path, url, mime_type, size, created_by)
  values (p_project_id, p.company_id, p_deliverable_id, p_kind, v_title, p_storage_path, p_url, left(p_mime_type, 120), case when p_storage_path is null then null else p_size end, auth.uid())
  returning id into v_id;
  update public.software_projects set updated_by = auth.uid(), updated_at = now() where id = p_project_id;
  perform app.write_audit(p.company_id, 'software_file.added', 'software_file', v_id, jsonb_build_object('project_id', p_project_id, 'kind', p_kind));
  return v_id;
end $$;

create or replace function public.delete_software_file(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare f public.software_files;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into f from public.software_files where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(f.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.software_files where id = p_id;
  perform app.write_audit(f.company_id, 'software_file.deleted', 'software_file', p_id, jsonb_build_object('project_id', f.project_id, 'kind', f.kind));
  return f.storage_path;
end $$;

drop function public.set_software_member(uuid, uuid, boolean);
create or replace function public.set_software_member(p_company_id uuid, p_user_id uuid, p_enabled boolean, p_team boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not (app.is_super_admin() or app.is_company_admin(p_company_id)) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if coalesce(p_enabled, false) then
    if not exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = p_user_id and m.is_active)
       and not exists (select 1 from public.profiles p where p.id = p_user_id and p.is_super_admin) then
      raise exception 'software.invalid_member' using errcode = '23514';
    end if;
    insert into public.software_members (company_id, user_id, granted_by, is_team) values (p_company_id, p_user_id, auth.uid(), coalesce(p_team, false))
    on conflict (company_id, user_id) do update set is_team = excluded.is_team;
  else
    delete from public.software_members where company_id = p_company_id and user_id = p_user_id;
  end if;
  perform app.write_audit(p_company_id, case when coalesce(p_enabled, false) then 'software_member.added' else 'software_member.removed' end, 'user', p_user_id,
    jsonb_build_object('team', coalesce(p_team, false)));
end $$;
revoke all on function public.set_software_member(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.set_software_member(uuid, uuid, boolean, boolean) to authenticated, service_role;
