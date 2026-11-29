-- Chosen people (not only admins) may read the day activity report (migration 1026).
begin;
select tests.logout();
create temp table r (d date);
insert into r select (now() at time zone timezone)::date from public.companies where id = tests.ref('alpha');
grant select on r to public;

select tests.login('mgr_a');
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'a sales manager without a grant cannot');
select tests.throws($q$insert into public.daily_report_viewers (company_id, user_id) values (tests.ref('alpha'), tests.uid('mgr_a'))$q$, 'permission denied', 'nobody grants it to themselves');

select tests.logout();
insert into public.daily_report_viewers (company_id, user_id) values (tests.ref('alpha'), tests.uid('mgr_a'));

select tests.login('mgr_a');
select tests.ok((select public.report_daily_activity(tests.ref('alpha'), d) ? 'summary' from r), 'with a grant the manager reads the report');
select tests.throws($q$select public.report_daily_activity(tests.ref('beta'), (select d from r))$q$, 'auth.forbidden', 'only for the company of the grant');
select tests.eq((select count(*) from public.daily_report_viewers), 1::bigint, 'the manager sees their own grant');
select tests.login('agent_a1');
select tests.eq((select count(*) from public.daily_report_viewers), 0::bigint, 'a colleague does not see it');
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'and cannot read the report');
select tests.login('admin_a');
select tests.eq((select count(*) from public.daily_report_viewers), 1::bigint, 'the company admin sees who has it');
select tests.ok((select public.report_daily_activity(tests.ref('alpha'), d) ? 'staff' from r), 'admins still read it without a grant');
select tests.login('admin_b');
select tests.eq((select count(*) from public.daily_report_viewers), 0::bigint, 'the admin of another company sees nothing');

-- the grant stops counting when the membership is switched off
select tests.logout();
update public.company_memberships set is_active = false where company_id = tests.ref('alpha') and user_id = tests.uid('mgr_a');
select tests.login('mgr_a');
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'an inactive member cannot, grant or not');
rollback;
