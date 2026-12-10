-- A person named with can_own_bookings is offered as a booking owner in that company, whatever their role (migration 1036).
begin;
select tests.logout();
do $$
declare w uuid; g uuid; c uuid;
begin
  insert into public.company_offerings (company_id, name, kind) values (tests.ref('alpha'), 'Own W', 'workshop') returning id into w;
  insert into public.workshop_groups (company_id, offering_id, name, sessions, starts_on, ends_on) values
    (tests.ref('alpha'), w, 'OW1', array[date '2026-12-06'], date '2026-12-06', date '2026-12-06') returning id into g;
  insert into tests.refs values ('ow1', g);
  insert into public.contacts (full_name, phone_e164) values ('Own 1', '+2010999' || '00001') returning id into c;
  insert into public.contact_companies (contact_id, company_id, owner_id) values (c, tests.ref('alpha'), tests.uid('agent_a1'));
  insert into tests.refs values ('oc1', c);
end $$;
create temp table r (b uuid, p uuid);
insert into r default values;
grant all on r to public;

select tests.login('admin_a');
update r set b = public.create_workshop_booking(p_contact_id := tests.ref('oc1'), p_group_id := tests.ref('ow1'), p_country := 'EG', p_attendance := 'online', p_price := 1000, p_currency := 'EGP');
update r set p = public.record_booking_payment((select b from r), 300);
select public.reassign_booking_owner((select b from r), tests.uid('agent_a1'), 'start with the agent');
select tests.eq((select count(*) from public.booking_reassign_options(tests.ref('alpha')) where user_id = tests.uid('admin_a')), 0::bigint, 'an admin is not offered by default');
select tests.throws($q$select public.reassign_booking_owner((select b from r), tests.uid('admin_a'), 'not named yet')$q$, 'booking.owner_not_allowed', 'and cannot be chosen');

select tests.logout();
update public.company_memberships set can_own_bookings = true where company_id = tests.ref('alpha') and user_id = tests.uid('admin_a');

select tests.login('admin_a');
select tests.eq((select count(*) from public.booking_reassign_options(tests.ref('alpha')) where user_id = tests.uid('admin_a')), 1::bigint, 'once named, they are offered');
select tests.eq((select count(*) from public.booking_reassign_options(tests.ref('alpha')) where user_id = tests.uid('agent_a2')), 1::bigint, 'the sales people are still offered');
select public.reassign_booking_owner((select b from r), tests.uid('admin_a'), 'the admin made this sale');
select tests.eq((select created_by from public.workshop_bookings where id = (select b from r)), tests.uid('admin_a'), 'the booking moves to them');
select tests.eq((select created_by from public.payments where id = (select p from r)), tests.uid('admin_a'), 'and its payment with it');
select tests.throws($q$select public.reassign_booking_owner((select b from r), tests.uid('agent_b'), 'other company')$q$, 'booking.owner_not_allowed', 'someone of another company is still refused');

-- being named gives no right to move bookings
select tests.login('mgr_a');
select tests.throws($q$select public.reassign_booking_owner((select b from r), tests.uid('agent_a2'), 'moving it')$q$, 'auth.forbidden', 'who may move a booking is unchanged');
rollback;
