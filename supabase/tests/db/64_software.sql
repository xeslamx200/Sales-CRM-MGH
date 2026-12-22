-- Software section (migration 1040): the owner picks who sees it; those people manage projects, stages and files; others see nothing.
begin;
select tests.logout();
create temp table r (p uuid, d uuid, f uuid);
insert into r default values;
grant all on r to public;

-- before being listed, a salesperson sees nothing and cannot create
select tests.login('agent_a1');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"X"}'::jsonb)$q$, 'auth.forbidden', 'an unlisted salesperson cannot create');
select tests.eq((select count(*) from public.software_projects), 0::bigint, 'and sees nothing');

-- only an admin lists people
select tests.throws($q$select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true)$q$, 'auth.forbidden', 'a salesperson cannot list herself');
select tests.login('mgr_a');
select tests.throws($q$select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true)$q$, 'auth.forbidden', 'a manager cannot list people either');
select tests.login('admin_a');
select tests.throws($q$insert into public.software_members (company_id, user_id) values (tests.ref('alpha'), tests.uid('agent_a1'))$q$, 'permission denied', 'no direct insert');
select tests.throws($q$select public.set_software_member(tests.ref('alpha'), tests.uid('agent_b'), true)$q$, 'software.invalid_member', 'only members of the company can be listed');
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true);
select tests.eq((select count(*) from public.software_members), 1::bigint, 'the admin lists one person');

-- admin creates a project: six default stages come with it
update r set p = public.save_software_project(null, tests.ref('alpha'),
  '{"client_name":"  Acme  ","website":"https://acme.test","staff_count":25,"whatsapp_numbers":2,"instagram_accounts":1,"messenger_pages":0,"other_channels":"Telegram"}'::jsonb);
select tests.eq((select client_name from public.software_projects where id = (select p from r)), 'Acme', 'the name is trimmed');
select tests.eq((select count(*) from public.software_deliverables where project_id = (select p from r)), 6::bigint, 'six default stages');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"   "}'::jsonb)$q$, 'software.invalid', 'a name is required');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"A","status":"nope"}'::jsonb)$q$, 'software.invalid', 'status is checked');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"A","whatsapp_numbers":-1}'::jsonb)$q$, 'software.invalid', 'counts cannot be negative');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), jsonb_build_object('client_name','A','owner_id', tests.uid('agent_b')))$q$, 'software.invalid_owner', 'the owner must belong to the company');

-- the listed salesperson works on it
select tests.login('agent_a1');
select tests.eq((select count(*) from public.software_projects), 1::bigint, 'the listed salesperson sees it');
select public.save_software_project((select p from r), null, '{"status":"in_progress","staff_count":40}'::jsonb);
select tests.eq((select staff_count from public.software_projects where id = (select p from r)), 40, 'an edit changes the given field');
select tests.eq((select website from public.software_projects where id = (select p from r)), 'https://acme.test', 'and keeps the others');
update r set d = (select id from public.software_deliverables where project_id = (select p from r) and stage = 'proposal');
-- listed as sales (not team): sees the stages read-only, never the files
select tests.eq((select count(*) from public.software_deliverables where project_id = (select p from r)), 6::bigint, 'a salesperson sees the stages');
select tests.throws($q$select public.set_software_deliverable((select d from r), true, null)$q$, 'auth.forbidden', 'but cannot mark one delivered');
select tests.throws($q$select public.add_software_deliverable((select p from r), 'development', 'x')$q$, 'auth.forbidden', 'or add one');
select tests.throws($q$select public.add_software_file((select p from r), null, 'proposal', 'Link', null, 'https://a.test/x', null, null)$q$, 'auth.forbidden', 'or attach a file or link');
select tests.login('admin_a');
select public.add_software_file((select p from r), null, 'spec', 'Admin spec', null, 'https://a.test/spec', null, null);
select tests.login('agent_a1');
select tests.eq((select count(*) from public.software_files), 1::bigint, 'a salesperson sees and can download the files (migration 1043)');
select tests.login('admin_a');
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), true, true);
select tests.login('agent_a1');
select tests.eq((select count(*) from public.software_files), 1::bigint, 'a software-team member sees the files');
select public.set_software_deliverable((select d from r), true, 'sent by email');
select tests.ok((select is_delivered and delivered_at is not null and delivered_by is not null from public.software_deliverables where id = (select d from r)), 'a stage is marked delivered');
select public.set_software_deliverable((select d from r), false, null);
select tests.ok((select not is_delivered and delivered_at is null from public.software_deliverables where id = (select d from r)), 'and can be reopened');
select public.add_software_deliverable((select p from r), 'development', 'Reports module');
select tests.eq((select count(*) from public.software_deliverables where project_id = (select p from r)), 7::bigint, 'a custom item is added');
select tests.throws($q$select public.add_software_deliverable((select p from r), 'bogus', 'x')$q$, 'software.invalid', 'the stage is checked');

-- files and links
select tests.throws($q$select public.add_software_file((select p from r), null, 'proposal', 'Bad', 'software/x/y/z/f.pdf', null, 'application/pdf', 10)$q$, 'software.invalid_file', 'an upload outside the project folder is refused');
select tests.throws($q$select public.add_software_file((select p from r), null, 'proposal', 'Both', null, null, null, null)$q$, 'software.invalid_file', 'a file or a link is needed');
select tests.throws($q$select public.add_software_file((select p from r), null, 'proposal', 'Bad link', null, 'javascript:alert(1)', null, null)$q$, 'software.invalid_file', 'only http(s) links');
update r set f = public.add_software_file((select p from r), null, 'proposal', 'Proposal v1',
  'software/' || tests.ref('alpha') || '/' || (select p from r) || '/abc123/proposal.pdf', null, 'application/pdf', 5000);
select public.add_software_file((select p from r), null, 'spec', 'Spec doc', null, 'https://docs.example.com/spec', null, null);
select tests.eq((select count(*) from public.software_files where project_id = (select p from r)), 3::bigint, 'a file and a link are attached');

-- another company, and an unlisted colleague, see nothing and cannot touch it
select tests.login('admin_b');
select tests.eq((select count(*) from public.software_projects), 0::bigint, 'another company sees nothing');
select tests.throws($q$select public.set_software_deliverable((select d from r), true, null)$q$, 'auth.forbidden', 'and cannot edit');
select tests.throws($q$select public.delete_software_project((select p from r))$q$, 'auth.forbidden', 'or delete');
select tests.login('agent_a2');
select tests.eq((select count(*) from public.software_projects), 0::bigint, 'an unlisted colleague sees nothing');

-- delete: not the listed salesperson, but the admin; storage paths come back
select tests.login('agent_a1');
select tests.throws($q$select public.delete_software_project((select p from r))$q$, 'auth.forbidden', 'a listed salesperson cannot delete a project');
select public.delete_software_file((select f from r));
select tests.eq((select count(*) from public.software_files), 2::bigint, 'she can remove a file');
select tests.login('admin_a');
select tests.eq(public.delete_software_project((select p from r)), '[]'::jsonb, 'the admin deletes it (no uploads left)');
select tests.eq((select count(*) from public.software_deliverables), 0::bigint, 'its stages go with it');

-- unlisting removes access
select public.set_software_member(tests.ref('alpha'), tests.uid('agent_a1'), false);
select tests.login('agent_a1');
select tests.throws($q$select public.save_software_project(null, tests.ref('alpha'), '{"client_name":"X"}'::jsonb)$q$, 'auth.forbidden', 'unlisted again, she cannot create');
rollback;
