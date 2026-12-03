-- 20261104001027 - The sales team's performance follows the DAY OF THE BOOKING, not the day the payment was typed / paid.
--
-- Until now every figure built on payments (targets, commission, "customers who paid", the dashboard's collected / pending money and its daily
-- revenue chart) placed a payment in the month of payments.paid_on - the date the employee typed for the payment. Now a payment that belongs to a
-- booking counts on the day that booking was MADE (workshop_bookings.created_at, in the company's time zone). A payment with no booking (the old
-- record_payment path) keeps its paid_on.
--  * app.performance_day(company, booking, paid_on) is the one place that defines this rule; every report below calls it.
--  * What counts is unchanged: only CONFIRMED money is "collected" (pending is shown apart, rejected never counts), credited to the booking owner (1022).
--  * Replaced (same signatures, same columns, only the date rule changes): app.collected_in_target_currency, report_monthly_commission,
--    report_target_progress (paid_customers and collected_egp), report_workshop_kpis, report_workshop_breakdown, report_workshop_daily. New: public.performance_payment_ids (the list behind an employee's card, same rule).
--  * Not touched: the payments list and the payment record itself (paid_on stays as the real payment date), the activity logs (daily report,
--    shifts), bookings counts and booked value (they were already by booking date), the deals-based reports.
--  * Consequence to know: a month's collected amount can still grow after the month ends, whenever a payment of one of its bookings is confirmed.
-- Rollback: supabase/rollbacks/20261104001027_performance_by_booking_date.rollback.sql (restores the paid_on rule; no data is touched either way)

create or replace function app.performance_day(p_company_id uuid, p_booking_id uuid, p_paid_on date) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (b.created_at at time zone c.timezone)::date
       from public.workshop_bookings b join public.companies c on c.id = b.company_id
      where b.id = p_booking_id and b.company_id = p_company_id),
    p_paid_on)
$$;
revoke all on function app.performance_day(uuid, uuid, date) from public, anon, authenticated;
grant execute on function app.performance_day(uuid, uuid, date) to service_role;

-- Confirmed (or pending) money of one employee in the company target currency for a period (inclusive dates; a payment counts on the day of its BOOKING, see app.performance_day).
create or replace function app.collected_in_target_currency(p_company_id uuid, p_user_id uuid, p_status text, p_from date, p_to date) returns numeric
language sql stable security definer set search_path = '' as $$
  with cur as (select app.company_target_currency(p_company_id) as c),
  rate as (select case when (select c from cur) = 'EGP' then 1::numeric else (select r.rate_to_egp from public.fx_rates r where r.currency = (select c from cur)) end as r)
  select coalesce(sum(case when p.currency = (select c from cur) then p.amount
                           when (select r from rate) is null then 0
                           else p.amount_egp / (select r from rate) end), 0)::numeric(14, 2)
  from public.payments p
  where p.company_id = p_company_id and p.created_by = p_user_id and p.status = p_status and app.performance_day(p.company_id, p.booking_id, p.paid_on) between p_from and p_to
$$;


create or replace function public.report_monthly_commission(p_company_id uuid, p_month date default current_date)
returns table (user_id uuid, full_name text, target_amount numeric, achieved_amount numeric, pending_amount numeric, amount_attainment numeric,
               target_customers numeric, achieved_customers bigint, customers_attainment numeric, tier_min numeric, rate numeric, commission_egp numeric,
               target_source text, target_currency text)
language plpgsql stable security definer set search_path = '' as $$
declare v_d0 date; v_d1 date; v_scope record; v_cur text;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then
    raise exception 'auth.forbidden' using errcode = '42501';
  end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found then return; end if;
  v_cur := app.company_target_currency(p_company_id);
  v_d0 := date_trunc('month', coalesce(p_month, current_date))::date;
  v_d1 := (v_d0 + interval '1 month' - interval '1 day')::date;
  return query
  with people as (
    select cm.user_id as uid from public.company_memberships cm
      where cm.company_id = p_company_id and cm.is_active and cm.role in ('sales_agent', 'cs_agent', 'sales_manager')
    union select st.user_id from public.sales_targets st
      where st.company_id = p_company_id and st.user_id is not null and st.metric in ('collected_egp', 'paid_customers')
        and st.period_start = v_d0 and st.period_end = v_d1
    union select d.user_id from public.monthly_target_defaults d where d.company_id = p_company_id and d.user_id is not null
    union select p.created_by from public.payments p
      where p.company_id = p_company_id and app.performance_day(p.company_id, p.booking_id, p.paid_on) between v_d0 and v_d1 and p.status in ('confirmed', 'pending')
  ), visible as (
    select pe.uid from people pe where (v_scope.see_all or pe.uid = auth.uid() or pe.uid = any (v_scope.owners))
      and not exists (select 1 from public.performance_exclusions x where x.company_id = p_company_id and x.user_id = pe.uid)
  ), base as (
    select v.uid,
      (select st.target_value from public.sales_targets st where st.company_id = p_company_id and st.user_id = v.uid
         and st.metric = 'collected_egp' and st.period_start = v_d0 and st.period_end = v_d1) as t_month,
      (select d.amount_egp from public.monthly_target_defaults d where d.company_id = p_company_id and d.user_id = v.uid) as t_user,
      (select d.amount_egp from public.monthly_target_defaults d where d.company_id = p_company_id and d.user_id is null
         and exists (select 1 from public.company_memberships cm where cm.company_id = p_company_id and cm.user_id = v.uid and cm.is_active and cm.role = 'sales_agent')) as t_company,
      (select st.target_value from public.sales_targets st where st.company_id = p_company_id and st.user_id = v.uid
         and st.metric = 'paid_customers' and st.period_start = v_d0 and st.period_end = v_d1) as t_cus,
      app.collected_in_target_currency(p_company_id, v.uid, 'confirmed', v_d0, v_d1) as a_amt,
      app.collected_in_target_currency(p_company_id, v.uid, 'pending', v_d0, v_d1) as pend,
      (select count(distinct p.contact_id) from public.payments p where p.company_id = p_company_id and p.created_by = v.uid
         and p.status = 'confirmed' and app.performance_day(p.company_id, p.booking_id, p.paid_on) between v_d0 and v_d1) as a_cus
    from visible v
  ), att as (
    select b.*, coalesce(b.t_month, b.t_user, b.t_company) as t_amt,
           case when b.t_month is not null then 'month' when b.t_user is not null then 'user_default' when b.t_company is not null then 'company_default' end as src
    from base b
  ), att2 as (
    select a.*, case when a.t_amt > 0 then trunc(a.a_amt / a.t_amt, 4) end as att_amt,
           case when a.t_cus > 0 then trunc(a.a_cus::numeric / a.t_cus, 4) end as att_cus
    from att a
  )
  select a.uid, coalesce(nullif(btrim(pr.full_name), ''), pr.email), a.t_amt, a.a_amt, a.pend, a.att_amt, a.t_cus, a.a_cus, a.att_cus,
         tier.min_attainment, coalesce(tier.rate, 0), round(a.a_amt * coalesce(tier.rate, 0), 2), a.src, v_cur
  from att2 a
  join public.profiles pr on pr.id = a.uid
  left join lateral (
    select ct.min_attainment, ct.rate from public.commission_tiers ct
    where ct.company_id = p_company_id and a.t_amt > 0 and a.a_amt >= ct.min_attainment * a.t_amt
    order by ct.min_attainment desc limit 1
  ) tier on true
  order by a.a_amt desc, 2;
end $$;


create or replace function public.report_target_progress(p_company_id uuid, p_on date default current_date)
returns table (target_id uuid, metric public.target_metric, user_id uuid, team_id uuid,
               period_start date, period_end date, target_value numeric, actual_value numeric, attainment numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_scope record;
begin
  if auth.uid() is null or not app.has_company_access(p_company_id) then
    raise exception 'auth.forbidden' using errcode = '42501';
  end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  return query
  with tg as (
    select st.*, app.period_start(st.company_id, st.period_start) as t0,
           app.period_start(st.company_id, st.period_end + 1) as t1,
           -- Actuals are shown only when everyone counted is within the
           -- caller's report scope (same rule as the other reports).
           coalesce(v_scope.see_all
            or st.user_id = any (v_scope.owners)
            or (st.team_id is not null and app.manages_team(p_company_id, st.team_id)), false) as in_scope
    from public.sales_targets st
    where st.company_id = p_company_id and p_on between st.period_start and st.period_end
      and (v_scope.see_all
           or st.user_id = any (v_scope.owners)
           or (st.user_id is null and st.team_id is null)
           or (st.team_id is not null and (app.manages_team(p_company_id, st.team_id) or exists (
               select 1 from public.team_memberships tm where tm.team_id = st.team_id and tm.user_id = auth.uid()))))
  ),
  people as (
    select tg.id as tid, x.uid
    from tg cross join lateral (
      select tg.user_id as uid where tg.user_id is not null
      union all select tm.user_id from public.team_memberships tm where tm.team_id = tg.team_id
      union all select m.user_id from public.company_memberships m
                where tg.user_id is null and tg.team_id is null and m.company_id = p_company_id
    ) x
    where tg.in_scope
  ),
  actual as (
    select tg.id as tid,
      case when not tg.in_scope then null else
      case tg.metric
        when 'won_revenue' then (select coalesce(sum(d.amount), 0) from public.deals d
          where d.company_id = p_company_id and d.status = 'won' and d.archived_at is null
            and d.won_at >= tg.t0 and d.won_at < tg.t1 and d.owner_id in (select uid from people where tid = tg.id))
        when 'deals_won' then (select count(*) from public.deals d
          where d.company_id = p_company_id and d.status = 'won' and d.archived_at is null
            and d.won_at >= tg.t0 and d.won_at < tg.t1 and d.owner_id in (select uid from people where tid = tg.id))
        when 'leads_created' then (select count(*) from public.leads l
          where l.company_id = p_company_id and l.created_at >= tg.t0 and l.created_at < tg.t1
            and l.created_by in (select uid from people where tid = tg.id))
        when 'leads_contacted' then (select count(distinct a.lead_id) from public.activities a
          where a.company_id = p_company_id and a.lead_id is not null and a.type in ('call', 'meeting', 'email', 'whatsapp')
            and a.occurred_at >= tg.t0 and a.occurred_at < tg.t1 and a.actor_id in (select uid from people where tid = tg.id))
        when 'calls_logged' then (select count(*) from public.activities a
          where a.company_id = p_company_id and a.type = 'call'
            and a.occurred_at >= tg.t0 and a.occurred_at < tg.t1 and a.actor_id in (select uid from people where tid = tg.id))
        when 'meetings_logged' then (select count(*) from public.activities a
          where a.company_id = p_company_id and a.type = 'meeting'
            and a.occurred_at >= tg.t0 and a.occurred_at < tg.t1 and a.actor_id in (select uid from people where tid = tg.id))
        when 'tasks_completed' then (select count(*) from public.tasks t
          where t.company_id = p_company_id and t.status = 'completed'
            and t.completed_at >= tg.t0 and t.completed_at < tg.t1 and t.completed_by in (select uid from people where tid = tg.id))
        -- in the company's target currency (EGP unless set): payments in that currency count at their own amount, others converted (987)
        when 'collected_egp' then (select coalesce(sum(app.collected_in_target_currency(p_company_id, u.uid, 'confirmed', tg.period_start, tg.period_end)), 0)
          from (select distinct uid from people where tid = tg.id) u)
        when 'paid_customers' then (select count(distinct p.contact_id) from public.payments p
          where p.company_id = p_company_id and p.status = 'confirmed'
            and app.performance_day(p.company_id, p.booking_id, p.paid_on) between tg.period_start and tg.period_end and p.created_by in (select uid from people where tid = tg.id))
      end end::numeric as v
    from tg
  )
  select tg.id, tg.metric, tg.user_id, tg.team_id, tg.period_start, tg.period_end, tg.target_value,
         a.v, case when a.v is null then null else round(a.v / tg.target_value, 4) end
  from tg join actual a on a.tid = tg.id
  order by tg.metric, tg.period_start;
end $$;


create or replace function public.report_workshop_kpis(p_company_id uuid, p_from date, p_to date, p_user_id uuid default null)
returns table (currency text, bookings bigint, cancelled bigint, customers bigint, list_value numeric, discount_total numeric, booked_value numeric,
               collected numeric, pending numeric, remaining numeric, leads_created bigint, leads_booked bigint)
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; v_scope record;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'report.invalid_period' using errcode = '22023'; end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found then return; end if;
  t0 := app.period_start(p_company_id, p_from);
  t1 := app.period_start(p_company_id, p_to + 1);
  return query
  with b as (
    select x.* from public.workshop_bookings x
    where x.company_id = p_company_id and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
  ),
  pay as (
    select x.* from public.payments x
    where x.company_id = p_company_id and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
  ),
  lc as (
    select l.* from public.leads l
    where l.company_id = p_company_id and l.created_at >= t0 and l.created_at < t1
      and (v_scope.see_all or app.can_access_lead(l.id)) and (p_user_id is null or l.created_by = p_user_id)
  ),
  money as (
    select k.cur,
      (select count(*) from b where b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1) as n_book,
      (select coalesce(sum(b.list_price), 0) from b where b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1) as list_v,
      (select coalesce(sum(b.discount_amount), 0) from b where b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1) as disc_v,
      (select coalesce(sum(b.final_price), 0) from b where b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1) as final_v,
      (select coalesce(sum(p.amount), 0) from pay p where p.currency::text = k.cur and p.status = 'confirmed' and app.performance_day(p.company_id, p.booking_id, p.paid_on) between p_from and p_to) as coll,
      (select coalesce(sum(p.amount), 0) from pay p where p.currency::text = k.cur and p.status = 'pending' and app.performance_day(p.company_id, p.booking_id, p.paid_on) between p_from and p_to) as pend,
      (select coalesce(sum(b.final_price - least(coalesce((select sum(p.amount) from public.payments p where p.booking_id = b.id and p.status = 'confirmed'), 0), b.final_price)), 0)
         from b where b.currency::text = k.cur and b.status = 'booked') as rem
    from (select b.currency::text as cur from b union select p.currency::text from pay p) k
  )
  select null::text, (select count(*) from b where b.status = 'booked' and b.created_at >= t0 and b.created_at < t1),
         (select count(*) from b where b.status = 'cancelled' and b.cancelled_at >= t0 and b.cancelled_at < t1),
         (select count(distinct b.contact_id) from b where b.status = 'booked' and b.created_at >= t0 and b.created_at < t1),
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         (select count(*) from lc),
         (select count(*) from lc where exists (select 1 from public.workshop_bookings x where x.contact_id = lc.contact_id and x.company_id = p_company_id and x.status = 'booked'))
  union all
  select m.cur, m.n_book, null::bigint, null::bigint, m.list_v, m.disc_v, m.final_v, m.coll, m.pend, m.rem, null::bigint, null::bigint
  from money m
  order by 1 nulls first;
end $$;


create or replace function public.report_workshop_breakdown(p_company_id uuid, p_from date, p_to date, p_user_id uuid default null)
returns table (offering_id uuid, offering_name text, currency text, bookings bigint, booked_value numeric, collected numeric, remaining numeric)
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; v_scope record;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'report.invalid_period' using errcode = '22023'; end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found then return; end if;
  t0 := app.period_start(p_company_id, p_from);
  t1 := app.period_start(p_company_id, p_to + 1);
  return query
  with b as (
    select x.* from public.workshop_bookings x
    where x.company_id = p_company_id and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
  ),
  pay as (
    select x.* from public.payments x
    where x.company_id = p_company_id and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
  ),
  keys as (select b.offering_id as oid, b.currency::text as cur from b union select p.offering_id, p.currency::text from pay p)
  select k.oid, o.name, k.cur,
    (select count(*) from b where b.offering_id = k.oid and b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1),
    (select coalesce(sum(b.final_price), 0) from b where b.offering_id = k.oid and b.currency::text = k.cur and b.status = 'booked' and b.created_at >= t0 and b.created_at < t1),
    (select coalesce(sum(p.amount), 0) from pay p where p.offering_id = k.oid and p.currency::text = k.cur and p.status = 'confirmed' and app.performance_day(p.company_id, p.booking_id, p.paid_on) between p_from and p_to),
    (select coalesce(sum(b.final_price - least(coalesce((select sum(p.amount) from public.payments p where p.booking_id = b.id and p.status = 'confirmed'), 0), b.final_price)), 0)
       from b where b.offering_id = k.oid and b.currency::text = k.cur and b.status = 'booked')
  from keys k join public.company_offerings o on o.id = k.oid
  order by o.name, k.cur;
end $$;


create or replace function public.report_workshop_daily(p_company_id uuid, p_from date, p_to date, p_user_id uuid default null)
returns table (day date, currency text, bookings bigint, booked_value numeric, collected numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_scope record; v_tz text;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'report.invalid_period' using errcode = '22023'; end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found then return; end if;
  select timezone into v_tz from public.companies where id = p_company_id;
  return query
  with b as (
    select (x.created_at at time zone v_tz)::date as d, x.currency::text as cur, x.final_price from public.workshop_bookings x
    where x.company_id = p_company_id and x.status = 'booked' and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
      and (x.created_at at time zone v_tz)::date between p_from and p_to
  ),
  pay as (
    select app.performance_day(x.company_id, x.booking_id, x.paid_on) as d, x.currency::text as cur, x.amount from public.payments x
    where x.company_id = p_company_id and x.status = 'confirmed' and (v_scope.see_all or x.created_by = any (v_scope.owners)) and (p_user_id is null or x.created_by = p_user_id)
      and app.performance_day(x.company_id, x.booking_id, x.paid_on) between p_from and p_to
  ),
  keys as (select b.d, b.cur from b union select pay.d, pay.cur from pay)
  select k.d, k.cur, (select count(*) from b where b.d = k.d and b.cur = k.cur), (select coalesce(sum(b.final_price), 0) from b where b.d = k.d and b.cur = k.cur),
         (select coalesce(sum(pay.amount), 0) from pay where pay.d = k.d and pay.cur = k.cur)
  from keys k order by k.d, k.cur;
end $$;

-- the public functions keep their grants (create or replace does not change them); restated so the file is self-contained
revoke all on function public.report_monthly_commission(uuid, date), public.report_target_progress(uuid, date), public.report_workshop_kpis(uuid, date, date, uuid),
  public.report_workshop_breakdown(uuid, date, date, uuid), public.report_workshop_daily(uuid, date, date, uuid), app.collected_in_target_currency(uuid, uuid, text, date, date) from public, anon;
grant execute on function public.report_monthly_commission(uuid, date), public.report_target_progress(uuid, date), public.report_workshop_kpis(uuid, date, date, uuid),
  public.report_workshop_breakdown(uuid, date, date, uuid), public.report_workshop_daily(uuid, date, date, uuid) to authenticated, service_role;
grant execute on function app.collected_in_target_currency(uuid, uuid, text, date, date) to service_role;

-- The payments behind one employee's month on the performance page (the drill-down): credited to them, confirmed or pending, counted in that month by
-- the same rule as the card (app.performance_day), so the list always adds up to the card. Visible only for people the viewer's report scope allows.
create or replace function public.performance_payment_ids(p_company_id uuid, p_user_id uuid, p_month date default current_date)
returns table (payment_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare v_scope record; v_d0 date; v_d1 date;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found or not (v_scope.see_all or p_user_id = auth.uid() or p_user_id = any (v_scope.owners)) then return; end if;
  v_d0 := date_trunc('month', coalesce(p_month, current_date))::date;
  v_d1 := (v_d0 + interval '1 month' - interval '1 day')::date;
  return query
  select p.id from public.payments p
  where p.company_id = p_company_id and p.created_by = p_user_id and p.status in ('confirmed', 'pending')
    and app.performance_day(p.company_id, p.booking_id, p.paid_on) between v_d0 and v_d1;
end $$;
revoke all on function public.performance_payment_ids(uuid, uuid, date) from public, anon;
grant execute on function public.performance_payment_ids(uuid, uuid, date) to authenticated, service_role;
