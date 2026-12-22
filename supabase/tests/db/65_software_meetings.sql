-- Software section (migration 1042): the software team is a CRM team, and projects have meetings.
begin;
select tests.logout();
create temp table r (p uuid, m uuid, t uuid);
insert into r default values;
grant all on r to public;

-- nobody is in yet
select tests.login('mgr_a');
select tests.eq((select count(*) from public.my_software_companies()), 0::bigint, 'before the team is chosen the manager has no access');
select tests.throws($q$select public.set_software_team(tests.ref('alpha'), null)$q$, 'auth.forbidden', 'only an admin chooses the team');

-- the admin picks Alpha Team 2 (member agent_a2)
select tests.login('admin_a');
update r set t = (select id from public.teams where company_id = tests.ref('alpha') and name = 'Alpha Team 2');
select tests.throws($q$select public.set_software_team(tests.ref('alpha'), tests.ref('team_b'))$q$, 'software.invalid', 'a team of another company is refused');
select public.set_software_team(tests.ref('alpha'), (select t from r));
update r set p = public.save_software_project(null, tests.ref('alpha'), '{"client_name":"Gulf Co"}'::jsonb);

select tests.login('agent_a2');
select tests.eq((select is_team from public.my_software_companies()), true, 'a member of the chosen team gets in, as software team');
select tests.eq((select count(*) from public.software_projects), 1::bigint, 'and sees the projects');
select tests.login('agent_a1');
select tests.eq((select count(*) from public.my_software_companies()), 0::bigint, 'someone outside the team is still out');
select tests.login('admin_a');
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true, false);
select tests.login('agent_a1');
select tests.eq((select is_team from public.my_software_companies()), false, 'a listed salesperson is in, not as team');

-- meetings: a salesperson adds, the software team reads
update r set m = public.save_software_meeting(null, (select p from r), '2026-12-30 10:00+00'::timestamptz, 'Asia/Qatar', 'Kick-off', 'on Zoom', 'planned');
select tests.eq((select count(*) from public.software_meetings), 1::bigint, 'a salesperson adds a meeting');
select public.save_software_meeting(null, (select p from r), '2027-01-02 09:00+00'::timestamptz, 'Asia/Qatar', null, null, 'planned');
select tests.eq((select count(*) from public.software_meetings), 2::bigint, 'and a second one');
select tests.throws($q$select public.save_software_meeting(null, (select p from r), now(), 'Mars/Base', null, null, 'planned')$q$, 'software.invalid', 'a time zone must exist');
select tests.throws($q$select public.save_software_meeting(null, (select p from r), now(), 'Asia/Qatar', null, null, 'nope')$q$, 'software.invalid', 'the status is checked');
select public.save_software_meeting((select m from r), null, '2026-12-30 11:00+00'::timestamptz, 'Asia/Qatar', 'Kick-off', 'moved', 'planned');
select tests.eq((select starts_at from public.software_meetings where id = (select m from r)), '2026-12-30 11:00+00'::timestamptz, 'a meeting is moved');
select tests.login('agent_a2');
select tests.eq((select count(*) from public.software_meetings), 2::bigint, 'the software team sees them');
select tests.login('mgr_a');
select tests.eq((select count(*) from public.software_meetings), 0::bigint, 'an unlisted colleague sees none');
select tests.throws($q$select public.save_software_meeting(null, (select p from r), now(), 'Asia/Qatar', null, null, 'planned')$q$, 'auth.forbidden', 'nor adds');
select tests.login('admin_b');
select tests.throws($q$select public.delete_software_meeting((select m from r))$q$, 'auth.forbidden', 'another company cannot delete');
select tests.login('agent_a1');
select public.delete_software_meeting((select m from r));
select tests.eq((select count(*) from public.software_meetings), 1::bigint, 'a meeting is deleted');
rollback;
