-- Software section: who on the software team works on (follows) each project. A project can have several people; they are picked from the
-- company's software team (listed as team, or in the chosen CRM team) and super admins who are members (company admins are not offered
-- unless they are listed as team, so the list stays the people who build). Only the software team or a company admin changes
-- the list, and every change lands in the project's activity log (software_events, migration 1045).
-- Additive: one table, three functions, one trigger. Rollback: supabase/rollbacks/20261104001046_*.

create table public.software_assignees (
  project_id uuid not null references public.software_projects (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  assigned_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index software_assignees_company_user_idx on public.software_assignees (company_id, user_id);
alter table public.software_assignees enable row level security;
create policy software_assignees_select on public.software_assignees for select to authenticated using (app.software_access(company_id));
revoke insert, update, delete on public.software_assignees from authenticated, anon;

-- Can this person (not necessarily the caller) be put on a project? An active member who is a super admin, listed as team, or the leader /
-- a member of the chosen CRM team.
create or replace function app.is_software_team_user(p_company_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_memberships cm join public.profiles p on p.id = cm.user_id and p.is_active
    where cm.company_id = p_company_id and cm.user_id = p_user_id and cm.is_active
      and (p.is_super_admin
        or exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = p_user_id and m.is_team)
        or exists (select 1 from public.software_settings s join public.teams t on t.id = s.team_id and t.company_id = s.company_id and t.is_active
                   where s.company_id = p_company_id
                     and (t.manager_id = p_user_id or exists (select 1 from public.team_memberships tm where tm.team_id = t.id and tm.user_id = p_user_id))))
  )
$$;
revoke all on function app.is_software_team_user(uuid, uuid) from public, anon, authenticated;

-- The people who may be put on a project of this company (for the picker), for anyone who may open the section.
create or replace function public.software_team_people(p_company_id uuid) returns table (user_id uuid, full_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.software_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name from public.company_memberships cm join public.profiles p on p.id = cm.user_id
  where cm.company_id = p_company_id and cm.is_active and app.is_software_team_user(p_company_id, p.id)
  order by p.full_name;
end $$;
revoke all on function public.software_team_people(uuid) from public, anon;
grant execute on function public.software_team_people(uuid) to authenticated, service_role;

-- Replace the project's team with this list (empty = nobody yet).
create or replace function public.set_software_assignees(p_project_id uuid, p_user_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_ids uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_user_ids, '{}')) x where x is not null), '{}'); v uuid;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_project_id for update;
  if not found or not app.software_access(p.company_id) then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(p.company_id) then raise exception 'software.team_only' using errcode = '42501'; end if;
  if cardinality(v_ids) > 20 then raise exception 'software.too_many' using errcode = '23514'; end if;
  foreach v in array v_ids loop
    if not app.is_software_team_user(p.company_id, v) then raise exception 'software.invalid_member' using errcode = '23514'; end if;
  end loop;
  delete from public.software_assignees where project_id = p_project_id and not (user_id = any (v_ids));
  insert into public.software_assignees (project_id, company_id, user_id, assigned_by)
  select p_project_id, p.company_id, x, auth.uid() from unnest(v_ids) x
  on conflict (project_id, user_id) do nothing;
  perform app.write_audit(p.company_id, 'software_project.team', 'software_project', p_project_id, jsonb_build_object('users', to_jsonb(v_ids)));
end $$;
revoke all on function public.set_software_assignees(uuid, uuid[]) from public, anon;
grant execute on function public.set_software_assignees(uuid, uuid[]) to authenticated, service_role;

-- every change is logged: who was put on or taken off the project, by whom
create or replace function app.software_assignee_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.software_log(new.project_id, new.company_id, 'team.assigned', jsonb_build_object('user_id', new.user_id));
  else
    perform app.software_log(old.project_id, old.company_id, 'team.removed', jsonb_build_object('user_id', old.user_id));
  end if;
  return null;
end $$;
create trigger software_assignee_log after insert or delete on public.software_assignees for each row execute function app.software_assignee_log();
