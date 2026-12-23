-- Software section (migration 1046): who on the software team works on each project.
begin;
select tests.logout();
create temp table r (p uuid);
insert into r default values;
grant all on r to public;

select tests.login('admin_a');
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true, false);  -- sales
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a2'), true, true);   -- team
update r set p = public.save_software_project(null, tests.ref('alpha'), '{"client_name":"Gulf Co"}'::jsonb);

-- the picker: the software team, not plain admins, not sales, not outsiders
select tests.ok(exists (select 1 from public.software_team_people(tests.ref('alpha')) where user_id = tests.uid('agent_a2')), 'a team member can be picked');
select tests.ok(not exists (select 1 from public.software_team_people(tests.ref('alpha')) where user_id = tests.uid('admin_a')), 'a company admin who is not team is not offered');
select public.set_software_member(tests.ref('alpha'), tests.uid('admin_a'), true, true);
select tests.ok(exists (select 1 from public.software_team_people(tests.ref('alpha')) where user_id = tests.uid('admin_a')), 'until listed as team');
select tests.ok(not exists (select 1 from public.software_team_people(tests.ref('alpha')) where user_id = tests.uid('agent_a1')), 'a salesperson cannot');
select tests.ok(not exists (select 1 from public.software_team_people(tests.ref('alpha')) where user_id = tests.uid('admin_b')), 'nor another company''s admin');

-- sales cannot change the team
select tests.login('agent_a1');
select tests.throws($q$select public.set_software_assignees((select p from r), array[tests.uid('agent_a2')])$q$, 'software.team_only', 'a salesperson cannot assign');

-- the team assigns
select tests.login('agent_a2');
select tests.throws($q$select public.set_software_assignees((select p from r), array[tests.uid('agent_a1')])$q$, 'software.invalid_member', 'only software team people can be assigned');
select public.set_software_assignees((select p from r), array[tests.uid('agent_a2'), tests.uid('admin_a'), tests.uid('agent_a2')]);
select tests.eq((select count(*) from public.software_assignees where project_id = (select p from r)), 2::bigint, 'two people on the project (duplicates ignored)');
select public.set_software_assignees((select p from r), array[tests.uid('agent_a2')]);
select tests.eq((select array_agg(user_id) from public.software_assignees where project_id = (select p from r)), array[tests.uid('agent_a2')], 'the list is replaced');
select tests.eq((select count(*) from public.software_events where project_id = (select p from r) and kind = 'team.assigned'), 2::bigint, 'assignments are logged');
select tests.eq((select (meta ->> 'user_id')::uuid from public.software_events where project_id = (select p from r) and kind = 'team.removed'), tests.uid('admin_a'), 'and removals, with who');
select tests.throws($q$insert into public.software_assignees (project_id, company_id, user_id) values ((select p from r), tests.ref('alpha'), tests.uid('agent_a2'))$q$, 'permission denied', 'no direct writes');

-- who sees it
select tests.login('agent_a1');
select tests.eq((select count(*) from public.software_assignees), 1::bigint, 'sales sees who works on it');
select tests.login('mgr_a');
select tests.eq((select count(*) from public.software_assignees), 0::bigint, 'an unlisted colleague does not');
select tests.throws($q$select * from public.software_team_people(tests.ref('alpha'))$q$, 'auth.forbidden', 'nor the picker');
select tests.login('admin_b');
select tests.throws($q$select public.set_software_assignees((select p from r), '{}')$q$, 'software.not_found', 'another company cannot change it');

-- emptying, and deleting the project
select tests.login('admin_a');
select public.set_software_assignees((select p from r), '{}');
select tests.eq((select count(*) from public.software_assignees where project_id = (select p from r)), 0::bigint, 'the team can be emptied');
select public.set_software_assignees((select p from r), array[tests.uid('agent_a2')]);
select public.delete_software_project((select p from r));
select tests.eq((select count(*) from public.software_assignees where project_id = (select p from r)), 0::bigint, 'assignments go with the project');
rollback;
