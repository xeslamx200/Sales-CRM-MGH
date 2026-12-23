-- Software section: stop / resume a project (the client decided not to go on), an activity log of who did what on each project,
-- and the project's story (calls, chat, meetings, files, stages, status) in date order for the flow chart.
--
-- * Stopping (on hold / canceled) and resuming go through set_software_project_status, with a reason, by the software team or a company admin
--   only. The edit form can no longer move a project into or out of those two statuses.
-- * software_events is written by triggers on the software tables (whoever changes them, through any function), so the log cannot be skipped.
--   Existing projects get their past events back-filled from the data already stored.

-- --------------------------------------------------------------------------------------------------------------- stop reason
alter table public.software_projects
  add column stop_reason text check (stop_reason is null or length(stop_reason) <= 1000),
  add column stopped_at timestamptz,
  add column stopped_by uuid references public.profiles (id) on delete set null;

-- --------------------------------------------------------------------------------------------------------------- the log
create table public.software_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.software_projects (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  kind text not null check (length(kind) between 1 and 60),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index software_events_project_idx on public.software_events (project_id, created_at);
create index software_events_company_idx on public.software_events (company_id, created_at desc);
alter table public.software_events enable row level security;
create policy software_events_select on public.software_events for select to authenticated using (app.software_access(company_id));
revoke insert, update, delete on public.software_events from authenticated, anon;

create or replace function app.software_log(p_project uuid, p_company uuid, p_kind text, p_meta jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- a row removed because its project is being deleted logs nothing (the project and its log go together)
  if exists (select 1 from public.software_projects where id = p_project) then
    insert into public.software_events (project_id, company_id, actor_id, kind, meta) values (p_project, p_company, auth.uid(), p_kind, coalesce(p_meta, '{}'::jsonb));
  end if;
end $$;
revoke all on function app.software_log(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- projects: created, details changed, status changed (and the stop rule)
create or replace function app.software_project_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.software_status_rpc', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status in ('on_hold', 'canceled') then raise exception 'software.use_stop' using errcode = '23514'; end if;
    new.stop_reason := null; new.stopped_at := null; new.stopped_by := null;
  elsif new.status is distinct from old.status and (new.status in ('on_hold', 'canceled') or old.status in ('on_hold', 'canceled')) then
    raise exception 'software.use_stop' using errcode = '23514';
  else
    new.stop_reason := old.stop_reason; new.stopped_at := old.stopped_at; new.stopped_by := old.stopped_by;
  end if;
  return new;
end $$;
create trigger software_project_guard before insert or update on public.software_projects for each row execute function app.software_project_guard();

create or replace function app.software_project_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_fields text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform app.software_log(new.id, new.company_id, 'project.created', jsonb_build_object('client', new.client_name, 'status', new.status));
    return null;
  end if;
  if new.status is distinct from old.status then
    perform app.software_log(new.id, new.company_id, 'project.status', jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.stop_reason));
  end if;
  if new.client_name is distinct from old.client_name then v_fields := array_append(v_fields, 'client_name'); end if;
  if new.contact_id is distinct from old.contact_id then v_fields := array_append(v_fields, 'contact'); end if;
  if new.website is distinct from old.website then v_fields := array_append(v_fields, 'website'); end if;
  if new.staff_count is distinct from old.staff_count then v_fields := array_append(v_fields, 'staff_count'); end if;
  if (new.whatsapp_numbers, new.instagram_accounts, new.messenger_pages, new.other_channels)
     is distinct from (old.whatsapp_numbers, old.instagram_accounts, old.messenger_pages, old.other_channels) then v_fields := array_append(v_fields, 'channels'); end if;
  if new.requirements is distinct from old.requirements then v_fields := array_append(v_fields, 'requirements'); end if;
  if new.owner_id is distinct from old.owner_id then v_fields := array_append(v_fields, 'owner'); end if;
  if cardinality(v_fields) > 0 then
    perform app.software_log(new.id, new.company_id, 'project.updated', jsonb_build_object('fields', to_jsonb(v_fields)));
  end if;
  return null;
end $$;
create trigger software_project_log after insert or update on public.software_projects for each row execute function app.software_project_log();

-- stages and custom items
create or replace function app.software_deliverable_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.title is not null then
      perform app.software_log(new.project_id, new.company_id, 'item.added', jsonb_build_object('stage', new.stage, 'title', new.title));
    end if;
  elsif tg_op = 'UPDATE' then
    if new.is_delivered is distinct from old.is_delivered then
      perform app.software_log(new.project_id, new.company_id, case when new.is_delivered then 'stage.delivered' else 'stage.reopened' end,
        jsonb_build_object('stage', new.stage, 'title', new.title));
    end if;
  else
    perform app.software_log(old.project_id, old.company_id, 'item.deleted', jsonb_build_object('stage', old.stage, 'title', old.title));
  end if;
  return null;
end $$;
create trigger software_deliverable_log after insert or update or delete on public.software_deliverables for each row execute function app.software_deliverable_log();

-- files and links
create or replace function app.software_file_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.software_files; v_stage text;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  select d.stage into v_stage from public.software_deliverables d where d.id = r.deliverable_id;
  perform app.software_log(r.project_id, r.company_id, case when tg_op = 'DELETE' then 'file.deleted' else 'file.added' end,
    jsonb_build_object('title', r.title, 'kind', r.kind, 'stage', v_stage, 'link', r.url is not null));
  return null;
end $$;
create trigger software_file_log after insert or delete on public.software_files for each row execute function app.software_file_log();

-- meetings
create or replace function app.software_meeting_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.software_log(new.project_id, new.company_id, 'meeting.added', jsonb_build_object('starts_at', new.starts_at, 'title', new.title));
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      perform app.software_log(new.project_id, new.company_id, 'meeting.status', jsonb_build_object('to', new.status, 'starts_at', new.starts_at, 'title', new.title));
    elsif new.starts_at is distinct from old.starts_at then
      perform app.software_log(new.project_id, new.company_id, 'meeting.moved', jsonb_build_object('from', old.starts_at, 'starts_at', new.starts_at, 'title', new.title));
    end if;
  else
    perform app.software_log(old.project_id, old.company_id, 'meeting.deleted', jsonb_build_object('starts_at', old.starts_at, 'title', old.title));
  end if;
  return null;
end $$;
create trigger software_meeting_log after insert or update or delete on public.software_meetings for each row execute function app.software_meeting_log();

-- --------------------------------------------------------------------------------------------------------------- stop / resume
create or replace function public.set_software_project_status(p_id uuid, p_status text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare cur public.software_projects; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_stop boolean;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into cur from public.software_projects where id = p_id for update;
  if not found or not app.software_access(cur.company_id) then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_team(cur.company_id) then raise exception 'software.team_only' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('new', 'proposal_sent', 'in_progress', 'delivered', 'on_hold', 'canceled') then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  v_stop := p_status in ('on_hold', 'canceled');
  if v_stop and v_reason is null then raise exception 'software.reason_required' using errcode = '23514'; end if;
  if v_reason is not null and length(v_reason) > 1000 then raise exception 'software.invalid' using errcode = '23514'; end if;
  if p_status = cur.status and v_reason is not distinct from cur.stop_reason then return; end if;
  perform set_config('app.software_status_rpc', 'on', true);
  update public.software_projects set status = p_status, updated_by = auth.uid(),
    stop_reason = case when v_stop then v_reason end,
    stopped_at = case when v_stop then now() end,
    stopped_by = case when v_stop then auth.uid() end
  where id = p_id;
  perform set_config('app.software_status_rpc', '', true);
  perform app.write_audit(cur.company_id, 'software_project.status', 'software_project', p_id,
    jsonb_build_object('from', cur.status, 'to', p_status, 'reason', v_reason));
end $$;
revoke all on function public.set_software_project_status(uuid, text, text) from public, anon;
grant execute on function public.set_software_project_status(uuid, text, text) to authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------- the story
-- Everything that happened with the project's client, in date order: the first WhatsApp chat and the calls with its contact, the project
-- being opened, meetings (a planned one still ahead reads 'upcoming'), files and links per stage, stages delivered and status changes.
-- For people who may open the project.
create or replace function public.software_project_story(p_id uuid)
returns table (at timestamptz, kind text, title text, detail text, stage text, actor text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare p public.software_projects;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_id;
  if not found or not app.software_access(p.company_id) then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  return query
  select x.at, x.kind, x.title, x.detail, x.stage, pr.full_name
  from (
    select min(v.created_at) as at, 'whatsapp'::text as kind, null::text as title, null::text as detail, null::text as stage, null::uuid as who
      from public.conversations v where p.contact_id is not null and v.contact_id = p.contact_id and v.company_id = p.company_id and not v.is_simulated
      having min(v.created_at) is not null
    union all
    select a.occurred_at, 'call', a.outcome, a.body, null, a.actor_id
      from public.activities a where p.contact_id is not null and a.contact_id = p.contact_id and a.company_id = p.company_id and a.type = 'call'
    union all
    select p.created_at, 'created', p.client_name, null, null, p.created_by
    union all
    select m.starts_at, 'meeting', m.title, case when m.status = 'planned' and m.starts_at > now() then 'upcoming' else m.status end, null, m.created_by
      from public.software_meetings m where m.project_id = p_id
    union all
    select f.created_at, 'file', f.title, case when f.url is not null then 'link' else 'file' end, d.stage, f.created_by
      from public.software_files f left join public.software_deliverables d on d.id = f.deliverable_id where f.project_id = p_id
    union all
    select d.delivered_at, 'stage', d.title, null, d.stage, d.delivered_by
      from public.software_deliverables d where d.project_id = p_id and d.is_delivered and d.delivered_at is not null
    union all
    select e.created_at, 'status', e.meta ->> 'to', e.meta ->> 'reason', e.meta ->> 'from', e.actor_id
      from public.software_events e where e.project_id = p_id and e.kind = 'project.status'
  ) x
  left join public.profiles pr on pr.id = x.who
  order by x.at, x.kind;
end $$;
revoke all on function public.software_project_story(uuid) from public, anon;
grant execute on function public.software_project_story(uuid) to authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------- back-fill
insert into public.software_events (project_id, company_id, actor_id, kind, meta, created_at)
select id, company_id, created_by, 'project.created', jsonb_build_object('client', client_name, 'status', status, 'backfilled', true), created_at from public.software_projects;
insert into public.software_events (project_id, company_id, actor_id, kind, meta, created_at)
select f.project_id, f.company_id, f.created_by, 'file.added',
       jsonb_build_object('title', f.title, 'kind', f.kind, 'stage', d.stage, 'link', f.url is not null, 'backfilled', true), f.created_at
from public.software_files f left join public.software_deliverables d on d.id = f.deliverable_id;
insert into public.software_events (project_id, company_id, actor_id, kind, meta, created_at)
select project_id, company_id, delivered_by, 'stage.delivered', jsonb_build_object('stage', stage, 'title', title, 'backfilled', true), delivered_at
from public.software_deliverables where is_delivered and delivered_at is not null;
insert into public.software_events (project_id, company_id, actor_id, kind, meta, created_at)
select project_id, company_id, null, 'item.added', jsonb_build_object('stage', stage, 'title', title, 'backfilled', true), created_at
from public.software_deliverables where title is not null;
insert into public.software_events (project_id, company_id, actor_id, kind, meta, created_at)
select project_id, company_id, created_by, 'meeting.added', jsonb_build_object('starts_at', starts_at, 'title', title, 'backfilled', true), created_at
from public.software_meetings;
