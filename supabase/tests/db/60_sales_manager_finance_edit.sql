-- The company's sales manager corrects a booking and a payment and reads the history; moving a booking stays with admins (migration 1035).
begin;
select tests.logout();
do $$
declare w uuid; g uuid; c uuid;
begin
  insert into public.company_offerings (company_id, name, kind) values (tests.ref('alpha'), 'Mgr W', 'workshop') returning id into w;
  insert into public.workshop_groups (company_id, offering_id, name, sessions, starts_on, ends_on) values
    (tests.ref('alpha'), w, 'MG1', array[date '2026-12-06'], date '2026-12-06', date '2026-12-06') returning id into g;
  insert into tests.refs values ('mg1', g);
  insert into public.contacts (full_name, phone_e164) values ('Mgr 1', '+2010888' || '00001') returning id into c;
  insert into public.contact_companies (contact_id, company_id, owner_id) values (c, tests.ref('alpha'), tests.uid('agent_a1'));
  insert into tests.refs values ('mc1', c);
end $$;
create temp table r (b uuid, p uuid);
insert into r default values;
grant all on r to public;

select tests.login('admin_a');
update r set b = public.create_workshop_booking(p_contact_id := tests.ref('mc1'), p_group_id := tests.ref('mg1'), p_country := 'EG', p_attendance := 'online', p_price := 1000, p_currency := 'EGP');
update r set p = public.record_booking_payment((select b from r), 300);

select tests.login('mgr_a');
select public.edit_workshop_booking((select b from r), 1100, 'EGP', 'full', null, 'price fixed by the sales manager');
select tests.eq((select list_price::text from public.workshop_bookings where id = (select b from r)), '1100.00', 'the sales manager corrects the price');
select public.edit_payment_amount((select p from r), 350, 'receipt says 350');
select tests.eq((select amount::text from public.payments where id = (select p from r)), '350.00', 'and a payment amount');
select tests.eq((select count(*) from public.booking_edit_history((select b from r))), 2::bigint, 'and reads the history');
select tests.throws($q$select public.reassign_booking_owner((select b from r), tests.uid('agent_a2'), 'moving it')$q$, 'auth.forbidden', 'but cannot move the booking to another employee');
select tests.eq((select count(*) from public.booking_reassign_options(tests.ref('alpha'))), 0::bigint, 'nor list who it could move to');

-- the admin of another company and employees still cannot
select tests.login('admin_b');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 1200, 'EGP', 'full', null, 'other company')$q$, 'auth.forbidden', 'another company cannot');
select tests.login('agent_a1');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 1200, 'EGP', 'full', null, 'an employee')$q$, 'auth.forbidden', 'an employee cannot');
select tests.throws($q$select public.edit_payment_amount((select p from r), 400, 'an employee')$q$, 'auth.forbidden', 'nor edit a payment');
select tests.throws($q$select * from public.booking_edit_history((select b from r))$q$, 'booking.not_found', 'nor read the history');
rollback;
