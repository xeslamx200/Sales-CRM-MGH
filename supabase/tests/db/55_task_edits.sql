-- A task's creator (or a company admin) can edit it; every edit leaves an immutable before / after row only the company's admins can read (migration 1028).
begin;
select tests.logout();

-- agent_a1 owns one task; admin_a made another one and gave it to agent_a1 (created as the system, with the creator set)
do $$
declare a uuid; g uuid;
begin
  insert into public.tasks (company_id, title, description, priority, due_at, assigned_to, created_by)
  values (tests.ref('alpha'), 'Call the client', 'first draft', 'medium', now() + interval '2 days', tests.uid('agent_a1'), tests.uid('agent_a1')) returning id into a;
  insert into public.tasks (company_id, title, description, priority, assigned_to, created_by)
  values (tests.ref('alpha'), 'Prepare the offer', 'details', 'low', tests.uid('agent_a1'), tests.uid('admin_a')) returning id into g;
  insert into tests.refs values ('t_own', a), ('t_given', g);
end $$;
create temp table r (own uuid, given uuid);
insert into r values (tests.ref('t_own'), tests.ref('t_given'));
grant all on r to public;

-- the creator edits their own task
select tests.login('agent_a1');
update public.tasks set title = 'Call the client again', priority = 'high' where id = (select own from r);
select tests.eq((select title from public.tasks where id = (select own from r)), 'Call the client again', 'the creator changed the title');
select tests.eq((select priority::text from public.tasks where id = (select own from r)), 'high', 'and the priority');
update public.tasks set description = null, due_at = null where id = (select own from r);
select tests.eq((select description from public.tasks where id = (select own from r)), null::text, 'and cleared the description');

-- the assignee did not create the admin's task: cannot rewrite it (but can still start it)
select tests.throws($q$update public.tasks set title = 'My own wording' where id = (select given from r)$q$, 'task.edit_forbidden', 'the assignee cannot rename a task somebody else made');
select tests.throws($q$update public.tasks set description = 'x' where id = (select given from r)$q$, 'task.edit_forbidden', 'nor change its description');
select tests.throws($q$update public.tasks set priority = 'urgent' where id = (select given from r)$q$, 'task.edit_forbidden', 'nor its priority');
select tests.lives($q$update public.tasks set status = 'in_progress' where id = (select given from r)$q$, 'but can still start it');

-- a manager who is not an admin cannot either; an unrelated employee does not even see it
select tests.login('mgr_a');
select tests.throws($q$update public.tasks set title = 'Boss wording' where id = (select given from r)$q$, 'task.edit_forbidden', 'a sales manager who did not create it cannot rename it');
select tests.login('agent_a2');
select tests.eq((select count(*) from public.tasks where id = (select given from r)), 0::bigint, 'an unrelated employee does not see the task');

-- the company admin can edit a task somebody else made
select tests.login('admin_a');
update public.tasks set title = 'Call the client (admin fix)' where id = (select own from r);
select tests.eq((select title from public.tasks where id = (select own from r)), 'Call the client (admin fix)', 'the company admin edited an employee''s task');
-- another company's admin cannot
select tests.login('admin_b');
select tests.eq((select count(*) from public.tasks where id = (select own from r)), 0::bigint, 'the admin of another company does not see it');

-- the history: three edits on the employee's task, all with before / after
select tests.login('admin_a');
select tests.eq((select count(*) from public.task_edits where task_id = (select own from r)), 3::bigint, 'the admin sees three edits of the employee''s task');
select tests.eq((select old_values ->> 'title' from public.task_edits where task_id = (select own from r) order by id limit 1), 'Call the client', 'first edit: the old title');
select tests.eq((select new_values ->> 'title' from public.task_edits where task_id = (select own from r) order by id limit 1), 'Call the client again', 'first edit: the new title');
select tests.eq((select old_values ->> 'priority' from public.task_edits where task_id = (select own from r) order by id limit 1), 'medium', 'first edit: the old priority');
select tests.eq((select new_values ->> 'priority' from public.task_edits where task_id = (select own from r) order by id limit 1), 'high', 'first edit: the new priority');
select tests.eq((select edited_by from public.task_edits where task_id = (select own from r) order by id limit 1), tests.uid('agent_a1'), 'first edit: by the employee');
select tests.eq((select edited_by from public.task_edits where task_id = (select own from r) order by id desc limit 1), tests.uid('admin_a'), 'last edit: by the admin');
select tests.ok((select old_values ? 'due_at' and new_values ->> 'due_at' is null from public.task_edits where task_id = (select own from r) order by id limit 1 offset 1), 'second edit: the due date was removed and the old one is kept');
select tests.eq((select count(*) from public.task_edits where task_id = (select given from r)), 0::bigint, 'a rejected or untouched edit leaves no row');
select tests.eq((select count(*) from public.audit_logs where entity_id = (select own from r) and action = 'task.edited'), 3::bigint, 'each edit is also in the audit log');

-- nobody but the company's admins reads the history; nobody changes it
select tests.login('agent_a1');
select tests.eq((select count(*) from public.task_edits), 0::bigint, 'an employee reads no history (not even of their own task)');
select tests.login('mgr_a');
select tests.eq((select count(*) from public.task_edits), 0::bigint, 'a sales manager reads no history');
select tests.login('admin_b');
select tests.eq((select count(*) from public.task_edits), 0::bigint, 'the admin of another company reads no history');
select tests.login('admin_a');
select tests.throws($q$update public.task_edits set old_values = '{}'$q$, 'permission denied', 'the admin cannot rewrite the history');
select tests.throws($q$delete from public.task_edits$q$, 'permission denied', 'nor delete it');
select tests.service();
select tests.throws($q$update public.task_edits set old_values = '{}'$q$, 'price.history_immutable', 'not even the service role');
select tests.throws($q$delete from public.task_edits$q$, 'price.history_immutable', 'or delete');

-- a finished task is final: no more edits, and completing / reassigning writes no edit row
select tests.login('agent_a1');
select tests.lives($q$update public.tasks set status = 'completed', outcome = 'done' where id = (select own from r)$q$, 'completing is not an edit');
select tests.throws($q$update public.tasks set title = 'after the fact' where id = (select own from r)$q$, 'task.edit_closed|task.completed_is_final', 'a completed task cannot be edited');
select tests.login('admin_a');
select tests.throws($q$update public.tasks set title = 'after the fact' where id = (select own from r)$q$, 'task.edit_closed|task.completed_is_final', 'not even by the admin');
select tests.eq((select count(*) from public.task_edits where task_id = (select own from r)), 3::bigint, 'completing wrote no edit row');

-- the due date moved by a reassignment is recorded too
update public.tasks set due_at = now() + interval '5 days' where id = (select given from r);
select tests.eq((select count(*) from public.task_edits where task_id = (select given from r)), 1::bigint, 'a changed due date is recorded');
select tests.ok((select not (old_values ? 'title') and (new_values ? 'due_at') from public.task_edits where task_id = (select given from r)), 'and only the field that changed');
rollback;
