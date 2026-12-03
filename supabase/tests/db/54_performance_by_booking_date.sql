-- The sales team's performance follows the day of the BOOKING, not the day the payment was typed (migration 1027).
-- A booking made last month and paid this month counts in LAST month: commission, targets, "customers who paid", dashboard collected / pending / daily chart.
begin;
select tests.logout();

do $$
declare w uuid; g uuid; c uuid; c2 uuid;
begin
  insert into public.company_offerings (company_id, name, kind) values (tests.ref('alpha'), 'Perf W', 'workshop') returning id into w;
  insert into public.workshop_groups (company_id, offering_id, name, sessions, starts_on, ends_on) values
    (tests.ref('alpha'), w, 'PG1', array[(current_date + 30)], current_date + 30, current_date + 30) returning id into g;
  insert into tests.refs values ('pw', w), ('pg1', g);
  insert into public.contacts (full_name, phone_e164, email) values ('Perf 1', '+2010777' || '00001', 'perf1@example.test') returning id into c;
  insert into public.contacts (full_name, phone_e164, email) values ('Perf 2', '+2010777' || '00002', 'perf2@example.test') returning id into c2;
  insert into public.contact_companies (contact_id, company_id, owner_id) values (c, tests.ref('alpha'), tests.uid('agent_a1')), (c2, tests.ref('alpha'), tests.uid('agent_a1'));
  insert into tests.refs values ('pc1', c), ('pc2', c2);
end $$;
create temp table r (b uuid, p1 uuid, p2 uuid, p3 uuid, booked date, m0 date, m1 date, m1end date, cur0 date);
insert into r default values;
grant all on r to public;
-- m0 = first day of LAST month (the booking month), m1 = first day of THIS month (the payment month)
update r set m0 = (date_trunc('month', current_date) - interval '1 month')::date, m1 = date_trunc('month', current_date)::date;
update r set booked = m0 + 14, m1end = (m1 + interval '1 month' - interval '1 day')::date, cur0 = m1;

-- a booking made on the 15th of last month; two payments typed today (this month): one confirmed, one still pending
select tests.login('agent_a1');
update r set b = public.create_workshop_booking(p_contact_id := tests.ref('pc1'), p_group_id := tests.ref('pg1'), p_country := 'EG', p_attendance := 'online',
                                                p_price := 1000, p_currency := 'EGP', p_booked_on := (select booked from r));
update r set p1 = public.record_booking_payment((select b from r), 100, current_date);
update r set p2 = public.record_booking_payment((select b from r), 50, current_date);
-- a booking made by an employee waits for the company admin; only then can its payments be confirmed
select tests.login('admin_a');
select public.approve_workshop_booking((select b from r));
select tests.login('mgr_a');
select public.review_payment((select p1 from r), 'confirmed');
select tests.logout();

select tests.eq(app.performance_day(tests.ref('alpha'), (select b from r), current_date), (select booked from r), 'a payment of a booking counts on the booking day');
select tests.eq(app.performance_day(tests.ref('alpha'), null, date '2026-02-10'), date '2026-02-10', 'a payment with no booking keeps its own date');

-- commission / target card
select tests.login('admin_a');
select tests.eq((select achieved_amount from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 100::numeric,
  'booking month: the confirmed payment is collected');
select tests.eq((select pending_amount from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 50::numeric,
  'booking month: the pending payment is shown as pending');
select tests.eq((select achieved_customers from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 1::bigint,
  'booking month: one customer paid');
select tests.eq((select achieved_amount from public.report_monthly_commission(tests.ref('alpha'), (select m1 from r)) where user_id = tests.uid('agent_a1')), 0::numeric,
  'payment month: nothing is collected (the money belongs to the booking month)');
select tests.eq((select pending_amount from public.report_monthly_commission(tests.ref('alpha'), (select m1 from r)) where user_id = tests.uid('agent_a1')), 0::numeric, 'payment month: nothing pending');
select tests.eq((select achieved_customers from public.report_monthly_commission(tests.ref('alpha'), (select m1 from r)) where user_id = tests.uid('agent_a1')), 0::bigint, 'payment month: no customer counted');

-- the second payment is confirmed later: the booking month grows, this month still has nothing
select tests.login('mgr_a');
select public.review_payment((select p2 from r), 'confirmed');
select tests.login('admin_a');
select tests.eq((select achieved_amount from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 150::numeric, 'booking month grows when the next payment is confirmed');
select tests.eq((select achieved_amount from public.report_monthly_commission(tests.ref('alpha'), (select m1 from r)) where user_id = tests.uid('agent_a1')), 0::numeric, 'and this month stays empty');

-- targets
select public.set_monthly_target(tests.ref('alpha'), tests.uid('agent_a1'), (select m0 from r) + 3, 1000, 1);
select public.set_monthly_target(tests.ref('alpha'), tests.uid('agent_a1'), (select m1 from r) + 3, 1000, 1);
select tests.eq((select actual_value from public.report_target_progress(tests.ref('alpha'), (select booked from r)) where user_id = tests.uid('agent_a1') and metric::text = 'collected_egp'), 150::numeric,
  'target of the booking month: collected 150');
select tests.eq((select actual_value from public.report_target_progress(tests.ref('alpha'), (select booked from r)) where user_id = tests.uid('agent_a1') and metric::text = 'paid_customers'), 1::numeric,
  'target of the booking month: one paying customer');
select tests.eq((select actual_value from public.report_target_progress(tests.ref('alpha'), current_date) where user_id = tests.uid('agent_a1') and metric::text = 'collected_egp'), 0::numeric,
  'target of the payment month: 0 collected');
select tests.eq((select actual_value from public.report_target_progress(tests.ref('alpha'), current_date) where user_id = tests.uid('agent_a1') and metric::text = 'paid_customers'), 0::numeric,
  'target of the payment month: 0 paying customers');

-- dashboard figures
select tests.eq((select collected from public.report_workshop_kpis(tests.ref('alpha'), (select m0 from r), (select m0 from r) + 27) where currency = 'EGP'), 150::numeric, 'dashboard, booking period: collected 150');
select tests.eq(coalesce((select collected from public.report_workshop_kpis(tests.ref('alpha'), (select m1 from r), current_date) where currency = 'EGP'), 0), 0::numeric, 'dashboard, payment period: collected 0');
select tests.eq((select collected from public.report_workshop_breakdown(tests.ref('alpha'), (select m0 from r), (select m0 from r) + 27) where currency = 'EGP' and offering_id = tests.ref('pw')), 150::numeric,
  'per-workshop breakdown: collected on the booking period');
select tests.eq(coalesce((select sum(collected) from public.report_workshop_breakdown(tests.ref('alpha'), (select m1 from r), current_date) where currency = 'EGP' and offering_id = tests.ref('pw')), 0), 0::numeric,
  'per-workshop breakdown: nothing on the payment period');
select tests.eq((select collected from public.report_workshop_daily(tests.ref('alpha'), (select m0 from r), (select m0 from r) + 27) where day = (select booked from r) and currency = 'EGP'), 150::numeric,
  'daily chart: the money sits on the booking day');
select tests.eq(coalesce((select sum(collected) from public.report_workshop_daily(tests.ref('alpha'), (select m1 from r), current_date) where currency = 'EGP'), 0), 0::numeric,
  'daily chart: no money on the payment day');

-- a payment with no booking (old path) still counts on its own date
select tests.login('agent_a1');
update r set p3 = public.record_payment(tests.ref('pc2'), tests.ref('pw'), 70, 'EGP', 'full', (select m0 from r) + 19, null);
select tests.login('mgr_a');
select public.review_payment((select p3 from r), 'confirmed');
select tests.login('admin_a');
select tests.eq((select achieved_amount from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 220::numeric,
  'a payment without a booking counts on its paid date (150 + 70)');

-- the list behind an employee's card follows the same rule and adds up to it
select tests.eq((select count(*) from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), (select m0 from r))), 3::bigint, 'drill-down, booking month: the three payments');
select tests.eq((select count(*) from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), (select m1 from r))), 0::bigint, 'drill-down, payment month: none');
select tests.eq((select sum(p.amount) from public.payments p where p.id in (select payment_id from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), (select m0 from r)))),
  (select achieved_amount + pending_amount from public.report_monthly_commission(tests.ref('alpha'), (select m0 from r)) where user_id = tests.uid('agent_a1')), 'the list adds up to the card');
select tests.login('agent_a1');
select tests.eq((select count(*) from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), (select m0 from r))), 3::bigint, 'an employee opens their own list');
select tests.login('agent_a2');
select tests.eq((select count(*) from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), (select m0 from r))), 0::bigint, 'another employee gets nothing');
select tests.login('agent_b');
select tests.throws($q$select * from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), current_date)$q$, 'auth.forbidden', 'another company is refused');
select tests.logout();
select tests.throws($q$select * from public.performance_payment_ids(tests.ref('alpha'), tests.uid('agent_a1'), current_date)$q$, 'auth.forbidden', 'no session: refused');
rollback;
