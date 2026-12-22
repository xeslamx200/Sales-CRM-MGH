-- 20261104001042 - Software section: (1) the software team is a CRM team, (2) meetings per project.
-- (1) The owner picks ONE of the company's teams as "the software team". Its leader and its members get into the section automatically, as software team
--     (files, stages), without being listed one by one. Listing people by hand stays for the sales people on the software line.
-- (2) A project can have several meetings: the moment (stored as one instant), the client's time zone (shown beside Egypt's), a title and a note, and a
--     status (planned / done / canceled). Everyone who can open the section can add and edit meetings; the software team reads them on the project page.
-- Additive: two tables and five functions, and software_access / software_team re-created with the team rule. Rollback: supabase/rollbacks/20261104001042_*.

create table public.software_settings (
  company_id uuid primary key references public.companies (id) on delete cascade,
  team_id uuid references public.teams (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.software_settings enable row level security;
revoke all on public.software_settings from public, anon, authenticated;
grant select on public.software_settings to authenticated;
grant all on public.software_settings to service_role;

-- Is the current person the leader or a member of the company's chosen software team?
create or replace function app.in_software_crm_team(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.software_settings s join public.teams t on t.id = s.team_id and t.company_id = s.company_id and t.is_active
    where s.company_id = p_company_id
      and (t.manager_id = auth.uid() or exists (select 1 from public.team_memberships tm where tm.team_id = t.id and tm.user_id = auth.uid()))
  )
$$;
revoke all on function app.in_software_crm_team(uuid) from public, anon;
grant execute on function app.in_software_crm_team(uuid) to authenticated, service_role;

create or replace function app.software_access(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and (
      app.in_software_crm_team(p_company_id)
      or exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid())))
  )
$$;

create or replace function app.software_team(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and (
      app.in_software_crm_team(p_company_id)
      or exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid() and m.is_team)))
  )
$$;

create policy software_settings_select on public.software_settings for select to authenticated using (app.software_access(company_id));

-- The companies whose section the current person may open, and whether they are on the software team there (one source of truth for the screens).
create or replace function public.my_software_companies() returns table (company_id uuid, is_team boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, app.software_team(c.id) from public.companies c where not c.is_sandbox and app.software_access(c.id)
$$;
revoke all on function public.my_software_companies() from public, anon;
grant execute on function public.my_software_companies() to authenticated, service_role;

create or replace function public.set_software_team(p_company_id uuid, p_team_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not (app.is_super_admin() or app.is_company_admin(p_company_id)) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_team_id is not null and not exists (select 1 from public.teams t where t.id = p_team_id and t.company_id = p_company_id and t.is_active) then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  insert into public.software_settings (company_id, team_id, updated_by) values (p_company_id, p_team_id, auth.uid())
  on conflict (company_id) do update set team_id = excluded.team_id, updated_by = excluded.updated_by, updated_at = now();
  perform app.write_audit(p_company_id, 'software_team.set', 'team', p_team_id, '{}'::jsonb);
end $$;
revoke all on function public.set_software_team(uuid, uuid) from public, anon;
grant execute on function public.set_software_team(uuid, uuid) to authenticated, service_role;

create table public.software_meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.software_projects (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  starts_at timestamptz not null,
  client_tz text not null default 'Asia/Qatar' check (length(client_tz) between 3 and 64),
  title text check (title is null or length(btrim(title)) between 1 and 200),
  note text check (note is null or length(note) <= 1000),
  status text not null default 'planned' check (status in ('planned', 'done', 'canceled')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index software_meetings_project_idx on public.software_meetings (project_id, starts_at);
create index software_meetings_company_idx on public.software_meetings (company_id, starts_at) where status = 'planned';
alter table public.software_meetings enable row level security;
revoke all on public.software_meetings from public, anon, authenticated;
grant select on public.software_meetings to authenticated;
grant all on public.software_meetings to service_role;
create policy software_meetings_select on public.software_meetings for select to authenticated using (app.software_access(company_id));

create or replace function public.save_software_meeting(p_id uuid, p_project_id uuid, p_starts_at timestamptz, p_client_tz text, p_title text, p_note text, p_status text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; m public.software_meetings; v_id uuid := p_id; v_title text := nullif(btrim(coalesce(p_title, '')), ''); v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null then
    select * into m from public.software_meetings where id = p_id for update;
    if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
    select * into p from public.software_projects where id = m.project_id;
  else
    select * into p from public.software_projects where id = p_project_id for update;
    if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  end if;
  if not app.software_access(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_starts_at is null or coalesce(p_status, 'planned') not in ('planned', 'done', 'canceled')
     or not exists (select 1 from pg_timezone_names z where z.name = p_client_tz)
     or (v_title is not null and length(v_title) > 200) or (v_note is not null and length(v_note) > 1000) then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if p_id is null then
    if (select count(*) from public.software_meetings where project_id = p.id) >= 100 then raise exception 'software.too_many' using errcode = '23514'; end if;
    insert into public.software_meetings (project_id, company_id, starts_at, client_tz, title, note, status, created_by)
    values (p.id, p.company_id, p_starts_at, p_client_tz, v_title, v_note, coalesce(p_status, 'planned'), auth.uid()) returning id into v_id;
  else
    update public.software_meetings set starts_at = p_starts_at, client_tz = p_client_tz, title = v_title, note = v_note, status = coalesce(p_status, 'planned') where id = p_id;
  end if;
  update public.software_projects set updated_by = auth.uid(), updated_at = now() where id = p.id;
  perform app.write_audit(p.company_id, case when p_id is null then 'software_meeting.created' else 'software_meeting.updated' end, 'software_meeting', v_id,
    jsonb_build_object('project_id', p.id, 'starts_at', p_starts_at, 'status', coalesce(p_status, 'planned')));
  return v_id;
end $$;

create or replace function public.delete_software_meeting(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.software_meetings;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into m from public.software_meetings where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(m.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.software_meetings where id = p_id;
  perform app.write_audit(m.company_id, 'software_meeting.deleted', 'software_meeting', p_id, jsonb_build_object('project_id', m.project_id));
end $$;

revoke all on function public.save_software_meeting(uuid, uuid, timestamptz, text, text, text, text), public.delete_software_meeting(uuid) from public, anon;
grant execute on function public.save_software_meeting(uuid, uuid, timestamptz, text, text, text, text), public.delete_software_meeting(uuid) to authenticated, service_role;
