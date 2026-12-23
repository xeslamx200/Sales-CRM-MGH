-- Software section (migration 1045): stopping a project needs the software team (or a company admin) and a reason; everything is logged.
begin;
select tests.logout();
create temp table r (p uuid, d uuid, f uuid);
insert into r default values;
grant all on r to public;

select tests.login('admin_a');
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true, false);  -- sales
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a2'), true, true);   -- team
select tests.login('agent_a1');
update r set p = public.save_software_project(null, tests.ref('alpha'), '{"client_name":"Gulf Co"}'::jsonb);
select tests.eq((select count(*) from public.software_events where project_id = (select p from r) and kind = 'project.created'), 1::bigint, 'creating a project is logged');
select tests.eq((select actor_id from public.software_events where project_id = (select p from r) and kind = 'project.created'), tests.uid('agent_a1'), 'with who did it');

-- sales may move ordinary statuses and edit, but not stop
select public.save_software_project((select p from r), null, '{"status":"proposal_sent","website":"https://gulf.example"}'::jsonb);
select tests.eq((select count(*) from public.software_events where project_id = (select p from r) and kind = 'project.status'), 1::bigint, 'a status change is logged');
select tests.ok((select meta -> 'fields' ? 'website' from public.software_events where project_id = (select p from r) and kind = 'project.updated'), 'and the changed fields');
select tests.throws($q$select public.save_software_project((select p from r), null, '{"status":"canceled"}'::jsonb)$q$, 'software.use_stop', 'the edit form cannot cancel');
select tests.throws($q$select public.set_software_project_status((select p from r), 'canceled', 'no budget')$q$, 'software.team_only', 'a salesperson cannot stop a project');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"X","status":"on_hold"}'::jsonb)$q$, 'software.use_stop', 'nor create one stopped');

-- the software team stops with a reason
select tests.login('agent_a2');
select tests.throws($q$select public.set_software_project_status((select p from r), 'canceled', '  ')$q$, 'software.reason_required', 'stopping needs a reason');
select public.set_software_project_status((select p from r), 'canceled', 'Client chose another vendor');
select tests.eq((select status from public.software_projects where id = (select p from r)), 'canceled', 'the team stops the project');
select tests.eq((select stop_reason from public.software_projects where id = (select p from r)), 'Client chose another vendor', 'the reason is kept');
select tests.eq((select stopped_by from public.software_projects where id = (select p from r)), tests.uid('agent_a2'), 'with who stopped it');
select tests.eq((select meta ->> 'reason' from public.software_events where project_id = (select p from r) and kind = 'project.status' and meta ->> 'to' = 'canceled'), 'Client chose another vendor', 'the stop is logged with its reason');

select tests.login('agent_a1');
select public.save_software_project((select p from r), null, '{"requirements":"still notes","status":"canceled"}'::jsonb);
select tests.eq((select stop_reason from public.software_projects where id = (select p from r)), 'Client chose another vendor', 'editing a stopped project keeps its reason');
select tests.throws($q$select public.save_software_project((select p from r), null, '{"status":"in_progress"}'::jsonb)$q$, 'software.use_stop', 'and sales cannot resume it');

-- a company admin resumes
select tests.login('admin_a');
select public.set_software_project_status((select p from r), 'in_progress', null);
select tests.eq((select stop_reason is null and stopped_at is null and stopped_by is null from public.software_projects where id = (select p from r)), true, 'resuming clears the stop');

-- files, items, stages are logged
select tests.login('agent_a2');
update r set f = public.add_software_file((select p from r), null, 'proposal', 'Offer v1', null, 'https://docs.example/offer', null, null);
update r set d = public.add_software_deliverable((select p from r), 'development', 'Extra report');
select public.set_software_deliverable((select d from r), true, null);
select public.delete_software_deliverable((select d from r));
select public.delete_software_file((select f from r));
select tests.eq((select array_agg(kind order by kind) from public.software_events where project_id = (select p from r) and (kind like 'file.%' or kind like 'item.%')),
  array['file.added', 'file.deleted', 'item.added', 'item.deleted']::text[], 'files and items are logged');
select tests.eq((select count(*) from public.software_events where project_id = (select p from r) and kind = 'stage.delivered'), 1::bigint, 'a delivered stage is logged');
select tests.eq((select actor_id from public.software_events where project_id = (select p from r) and kind = 'file.added'), tests.uid('agent_a2'), 'with who uploaded');
select tests.throws($q$insert into public.software_events (project_id, company_id, kind) values ((select p from r), tests.ref('alpha'), 'fake')$q$, 'permission denied', 'nobody writes the log by hand');

-- the story
select public.save_software_meeting(null, (select p from r), now() + interval '1 day', 'Asia/Qatar', 'Demo', null, 'planned');
select tests.ok((select count(*) from public.software_project_story((select p from r))) >= 4, 'the story lists what happened');
select tests.eq((select kind from public.software_project_story((select p from r)) limit 1), 'created', 'in date order, starting with the project');
select tests.eq((select detail from public.software_project_story((select p from r)) where kind = 'meeting'), 'upcoming', 'a meeting still ahead reads upcoming');

-- who sees the log
select tests.login('agent_a1');
select tests.ok((select count(*) from public.software_events where project_id = (select p from r)) > 5, 'sales sees the log');
select tests.login('mgr_a');
select tests.eq((select count(*) from public.software_events), 0::bigint, 'an unlisted colleague sees none');
select tests.throws($q$select * from public.software_project_story((select p from r))$q$, 'software.not_found', 'nor the story');
select tests.login('admin_b');
select tests.throws($q$select public.set_software_project_status((select p from r), 'canceled', 'x')$q$, 'software.not_found', 'another company cannot stop it');

-- deleting the project takes its log with it
select tests.login('admin_a');
select public.delete_software_project((select p from r));
select tests.eq((select count(*) from public.software_events where project_id = (select p from r)), 0::bigint, 'the log goes with the project');
rollback;
