-- Correcting the currency of a booking that has payments (migration 1034): same amounts, new currency, today's rate; history per payment.
begin;
select tests.logout();
select tests.service();
select public.upsert_fx_rates('{"USD": 50, "QAR": 13.5}'::jsonb, 'test-source');
select tests.logout();

do $$
declare w uuid; g uuid; c uuid;
begin
  insert into public.company_offerings (company_id, name, kind) values (tests.ref('alpha'), 'Cur W', 'workshop') returning id into w;
  insert into public.workshop_groups (company_id, offering_id, name, sessions, starts_on, ends_on) values
    (tests.ref('alpha'), w, 'CG1', array[date '2026-12-06'], date '2026-12-06', date '2026-12-06') returning id into g;
  insert into tests.refs values ('cg1', g);
  insert into public.contacts (full_name, phone_e164) values ('Cur 1', '+2010777' || '00001') returning id into c;
  insert into public.contact_companies (contact_id, company_id, owner_id) values (c, tests.ref('alpha'), tests.uid('agent_a1'));
  insert into tests.refs values ('cur1', c);
end $$;
create temp table r (b uuid, p1 uuid, p2 uuid);
insert into r default values;
grant all on r to public;

-- a booking typed in QAR by mistake, with two payments (one confirmed, one pending)
select tests.login('admin_a');
update r set b = public.create_workshop_booking(p_contact_id := tests.ref('cur1'), p_group_id := tests.ref('cg1'), p_country := 'EG', p_attendance := 'online', p_price := 2500, p_currency := 'QAR');
update r set p1 = public.record_booking_payment((select b from r), 1000);
select public.review_payment((select p1 from r), 'confirmed', 'ok');
update r set p2 = public.record_booking_payment((select b from r), 500);
select tests.eq((select string_agg(currency || ' ' || amount_egp, ',' order by amount desc) from public.payments where booking_id = (select b from r)), 'QAR 13500.00,QAR 6750.00', 'payments start in QAR');

-- employees and other companies' admins still cannot
select tests.login('agent_a1');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 2500, 'EGP', 'full', null, 'currency typo')$q$, 'auth.forbidden', 'an employee cannot correct the currency');
select tests.login('admin_b');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 2500, 'EGP', 'full', null, 'currency typo')$q$, 'auth.forbidden', 'the admin of another company cannot');

-- a currency with no rate, or a stale one, is refused when payments exist
select tests.login('admin_a');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 2500, 'EUR', 'full', null, 'currency typo')$q$, 'payment.rate_unavailable', 'no rate for the new currency: refused');
select tests.logout();
update public.fx_rates set fetched_at = now() - interval '3 days' where currency = 'USD';
select tests.login('admin_a');
select tests.throws($q$select public.edit_workshop_booking((select b from r), 2500, 'USD', 'full', null, 'currency typo')$q$, 'payment.rate_stale', 'a stale rate: refused');

-- the correction to EGP: same numbers, rate 1
select public.edit_workshop_booking((select b from r), 2500, 'EGP', 'full', null, 'currency typo: it was EGP');
select tests.eq((select currency || ' ' || final_price from public.workshop_bookings where id = (select b from r)), 'EGP 2500.00', 'the booking is in EGP');
select tests.eq((select string_agg(currency || ' ' || amount || ' ' || amount_egp || ' ' || fx_rate_to_egp::numeric(6,2) || ' ' || fx_source || ' ' || (fx_fetched_at is null)::text || ' ' || status, ',' order by amount desc)
                 from public.payments where booking_id = (select b from r)),
  'EGP 1000.00 1000.00 1.00 egp true confirmed,EGP 500.00 500.00 1.00 egp true pending', 'payments keep their amounts and status, now in EGP');
select tests.eq((select count(*) from public.booking_edit_history((select b from r)) h where h.entity_type = 'payment'), 2::bigint, 'one history row per payment');
select tests.eq((select (h.old_values->>'currency') || ' ' || (h.old_values->>'amount_egp') || '>' || (h.new_values->>'currency') || ' ' || (h.new_values->>'amount_egp')
                 from public.booking_edit_history((select b from r)) h where h.entity_type = 'payment' and h.entity_id = (select p1 from r)),
  'QAR 13500.00>EGP 1000.00', 'before and after are kept');
select tests.eq((select (metadata->>'payments_currency_changed') from public.audit_logs where action = 'booking.edited' and entity_id = (select b from r)), '2', 'the audit row counts the moved payments');

-- and to another currency with a fresh rate
select public.edit_workshop_booking((select b from r), 2500, 'QAR', 'full', null, 'it was QAR after all');
select tests.eq((select string_agg(currency || ' ' || amount_egp || ' ' || fx_source || ' ' || (fx_fetched_at is not null)::text, ',' order by amount desc) from public.payments where booking_id = (select b from r)),
  'QAR 13500.00 auto true,QAR 6750.00 auto true', 'back to QAR at the stored rate');

-- a price-only edit leaves payments alone
select public.edit_workshop_booking((select b from r), 2600, 'QAR', 'full', null, 'price fix only');
select tests.eq((select count(*) from public.booking_edit_history((select b from r)) h where h.entity_type = 'payment'), 4::bigint, 'no payment rows for a price-only edit');

-- a direct currency update of a payment is still refused
select tests.logout();
select tests.throws($q$update public.payments set currency = 'EGP', fx_rate_to_egp = 1, fx_source = 'egp', fx_fetched_at = null where id = (select p2 from r)$q$, 'payment.immutable', 'a direct currency update is refused');
select tests.throws($q$select set_config('app.payment_currency', 'on', true); update public.payments set amount = 1 where id = (select p2 from r)$q$, 'payment.immutable', 'the currency flag does not unlock the amount');
rollback;
