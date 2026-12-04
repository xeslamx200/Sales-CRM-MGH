-- 20261104001028 - A task's creator can edit it, and the company's admins see what was changed.
--
--  * public.task_edits: one immutable row per edit of a task's title / description / priority / due date, with the OLD and NEW value of every field
--    that changed, who did it and when. Written by a trigger on public.tasks, so no path (page, API, script) can edit without leaving a trace.
--    Only the admins of the task's company (and super admins) can read it. It has no foreign key to the task: the history outlives a deleted task.
--  * app.guard_task_edit (before update): the TITLE, DESCRIPTION and PRIORITY of a task can be changed only by the person who created it or a company admin
--    (super admin included), and only while the task is open / in progress. Before this, anyone allowed to update a task row could rewrite those.
--    The due date is not restricted here (reassigning a task still moves it); it is recorded in the history like the other fields.
--  * Not touched: who a task is assigned to (still admin-only in the app and audited as task.reassigned), completion, cancellation.
-- Rollback: supabase/rollbacks/20261104001028_task_edits.rollback.sql (drops the history table: copy it first if it holds rows)

create table public.task_edits (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies (id) on delete restrict,
  task_id uuid not null,
  edited_by uuid references public.profiles (id) on delete restrict,
  edited_at timestamptz not null default now(),
  old_values jsonb not null,
  new_values jsonb not null
);
create index task_edits_task_idx on public.task_edits (task_id, edited_at desc);
create index task_edits_company_idx on public.task_edits (company_id, edited_at desc);
alter table public.task_edits enable row level security;
revoke all on public.task_edits from public, anon, authenticated;
grant select on public.task_edits to authenticated;
grant all on public.task_edits to service_role;
create policy task_edits_select on public.task_edits for select to authenticated
  using (company_id in (select app.admin_company_ids()));
create trigger task_edits_no_update before update or delete on public.task_edits
  for each row execute function app.block_price_history_mutation();
create trigger task_edits_no_truncate before truncate on public.task_edits
  for each statement execute function app.block_price_history_mutation();

create or replace function app.guard_task_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if app.is_service_context() then return new; end if;
  if (new.title, new.description, new.priority) is distinct from (old.title, old.description, old.priority) then
    if old.status not in ('open', 'in_progress') then
      raise exception 'task.edit_closed' using errcode = '23514';
    end if;
    if auth.uid() is distinct from old.created_by and not app.is_super_admin() and not app.is_company_admin(old.company_id) then
      raise exception 'task.edit_forbidden' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger tasks_edit_guard before update on public.tasks
  for each row execute function app.guard_task_edit();

create or replace function app.log_task_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := '{}'::jsonb; v_new jsonb := '{}'::jsonb;
begin
  if new.title is distinct from old.title then
    v_old := v_old || jsonb_build_object('title', old.title); v_new := v_new || jsonb_build_object('title', new.title);
  end if;
  if new.description is distinct from old.description then
    v_old := v_old || jsonb_build_object('description', old.description); v_new := v_new || jsonb_build_object('description', new.description);
  end if;
  if new.priority is distinct from old.priority then
    v_old := v_old || jsonb_build_object('priority', old.priority); v_new := v_new || jsonb_build_object('priority', new.priority);
  end if;
  if new.due_at is distinct from old.due_at then
    v_old := v_old || jsonb_build_object('due_at', old.due_at); v_new := v_new || jsonb_build_object('due_at', new.due_at);
  end if;
  if v_new = '{}'::jsonb then return null; end if;
  insert into public.task_edits (company_id, task_id, edited_by, old_values, new_values)
  values (new.company_id, new.id, app.actor_id(), v_old, v_new);
  perform app.write_audit(new.company_id, 'task.edited', 'task', new.id,
    jsonb_build_object('fields', (select jsonb_agg(k order by k) from jsonb_object_keys(v_new) k)));
  return null;
end $$;
create trigger tasks_edit_log after update on public.tasks
  for each row execute function app.log_task_edit();
