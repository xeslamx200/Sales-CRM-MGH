-- The admins' daily activity report and the usage time of employees (migration 1024).
begin;
select tests.logout();

do $$
declare w uuid; g uuid; c uuid;
begin
  insert into public.company_offerings (company_id, name, kind) values (tests.ref('alpha'), 'Day W', 'workshop') returning id into w;
  insert into public.workshop_groups (company_id, offering_id, name, sessions, starts_on, ends_on) values
    (tests.ref('alpha'), w, 'DG1', array[current_date + 20], current_date + 20, current_date + 20) returning id into g;
  insert into tests.refs values ('dg1', g);
  insert into public.contacts (full_name, phone_e164, email) values ('Day 1', '+2010888' || '00001', 'day1@example.test') returning id into c;
  insert into public.contact_companies (contact_id, company_id, owner_id) values (c, tests.ref('alpha'), tests.uid('agent_a1'));
  insert into tests.refs values ('d1', c);
end $$;
create temp table r (b uuid, j jsonb, d date);
insert into r (d) select (now() at time zone timezone)::date from public.companies where id = tests.ref('alpha');
grant all on r to public;

-- usage time
select tests.login('agent_a1');
select public.touch_presence(tests.ref('alpha'));
select tests.logout();
select tests.eq((select active_seconds || '/' || sessions from public.user_presence_days where user_id = tests.uid('agent_a1')), '0/1', 'first signal: no time yet, one session');
update public.user_presence_days set first_seen = now() - interval '2 minutes', last_seen = now() - interval '2 minutes' where user_id = tests.uid('agent_a1');
select tests.login('agent_a1');
select public.touch_presence(tests.ref('alpha'));
select tests.logout();
select tests.eq((select (active_seconds between 119 and 125)::text || '/' || sessions from public.user_presence_days where user_id = tests.uid('agent_a1')), 'true/1', 'two minutes later: the time is added');
update public.user_presence_days set first_seen = now() - interval '2 hours', last_seen = now() - interval '1 hour' where user_id = tests.uid('agent_a1');
select tests.login('agent_a1');
select public.touch_presence(tests.ref('alpha'));
select tests.logout();
select tests.eq((select (active_seconds between 119 and 125)::text || '/' || sessions from public.user_presence_days where user_id = tests.uid('agent_a1')), 'true/2', 'back after an hour: a new session, the gap is not counted');

-- work of the day
select tests.login('agent_a1');
update r set b = public.create_workshop_booking(p_contact_id := tests.ref('d1'), p_group_id := tests.ref('dg1'), p_country := 'EG', p_attendance := 'online', p_price := 1000, p_currency := 'EGP');
select public.record_booking_payment((select b from r), 400);
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'an employee cannot read the report');
select tests.login('mgr_a');
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'a sales manager cannot');
select tests.login('admin_b');
select tests.throws($q$select public.report_daily_activity(tests.ref('alpha'), (select d from r))$q$, 'auth.forbidden', 'the admin of another company cannot');

select tests.login('admin_a');
update r set j = public.report_daily_activity(tests.ref('alpha'), d);
create temp view me as select s.* from r, jsonb_array_elements(r.j->'staff') s(v) where (s.v->>'uid')::uuid = tests.uid('agent_a1');
grant select on me to public;
select tests.eq((select v->>'bookings' from me), '1', 'the booking is counted for the employee');
select tests.eq((select v->'collected_pending'->>'EGP' from me), '400.00', 'and the pending money');
select tests.eq((select v->>'sessions' from me), '2', 'with the sessions of the day');
select tests.ok((select (v->>'first_action') is not null and (v->>'actions')::int >= 2 from me), 'and the actions of the day');
select tests.eq((select count(*) from r, jsonb_array_elements(r.j->'timeline') e where e->>'kind' = 'booking.created' and e->>'customer' = 'Day 1'), 1::bigint, 'the timeline names the customer');
select tests.ok((select (j->'summary'->>'bookings')::int >= 1 from r), 'the company summary counts it');
select tests.eq((select count(*) from r, jsonb_array_elements(r.j->'staff') s(v) where (s.v->>'uid')::uuid = tests.uid('agent_b')), 0::bigint, 'nobody from another company');
select tests.eq((select public.report_daily_activity(tests.ref('alpha'), d - 40)->'summary'->>'bookings' from r), '0', 'another day is empty');
rollback;
