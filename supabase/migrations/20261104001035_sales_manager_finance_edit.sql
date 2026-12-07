-- 20261104001035 - The company's sales manager can also correct a booking (price, currency, payment mode, reminder day) and a payment's amount, and read
-- the booking's correction history (asked for Maha Sami, the sales manager of MGH and NAHJ).
--
--  * app.can_correct_finance(company): active super admin, or active company admin / sales manager of that company (app.is_company_manager).
--  * edit_workshop_booking (as in 1034), edit_payment_amount (as in 1023) and booking_edit_history (as in 1021) use it instead of the admin-only check.
--  * Moving a booking to another employee (reassign_booking_owner, booking_reassign_options) stays with app.can_edit_finance: super admin / company admin.
-- Rollback: supabase/rollbacks/20261104001035_sales_manager_finance_edit.rollback.sql (restores the three functions; drops the helper).

create or replace function app.can_correct_finance(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and app.is_active_user() and app.is_company_manager(p_company_id)
$$;
revoke all on function app.can_correct_finance(uuid) from public, anon;
grant execute on function app.can_correct_finance(uuid) to authenticated, service_role;

create or replace function public.edit_workshop_booking(p_id uuid, p_price numeric, p_currency text, p_payment_mode text, p_remind_on date, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  b public.workshop_bookings; v_uid uuid := auth.uid(); v_cur text := upper(btrim(coalesce(p_currency, '')));
  v_mode text := lower(btrim(coalesce(p_payment_mode, 'full'))); v_reason text := btrim(coalesce(p_reason, ''));
  v_tz text; v_today date; v_damt numeric := 0; v_final numeric;
  v_rate numeric; v_fetched timestamptz; v_pay record; v_moved int := 0;
begin
  if v_uid is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into b from public.workshop_bookings where id = p_id for update;
  if not found then raise exception 'booking.not_found' using errcode = 'P0002'; end if;
  if not app.can_correct_finance(b.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if b.status not in ('booked', 'pending_approval') then raise exception 'booking.invalid_transition' using errcode = '23514'; end if;
  if length(v_reason) < 3 or length(v_reason) > 300 then raise exception 'booking.edit_reason_required' using errcode = '23514'; end if;
  if p_price is null or p_price <= 0 or p_price > 1000000000 or p_price <> round(p_price, 2) or v_cur !~ '^[A-Z]{3}$' then raise exception 'booking.invalid_price' using errcode = '23514'; end if;
  if v_mode not in ('full', 'deposit') then raise exception 'booking.invalid_value' using errcode = '23514'; end if;
  select c.timezone into v_tz from public.companies c where c.id = b.company_id;
  v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  if v_mode = 'deposit' then
    if p_remind_on is null or (p_remind_on is distinct from b.remind_on and (p_remind_on <= v_today or p_remind_on > v_today + 365)) then
      raise exception 'booking.invalid_reminder' using errcode = '23514';
    end if;
  elsif p_remind_on is not null then raise exception 'booking.invalid_value' using errcode = '23514'; end if;
  -- a currency correction carries the booking's payments with it: same amounts, the new currency, today's rate of that currency to EGP
  if v_cur <> b.currency then
    if v_cur = 'EGP' then v_rate := 1; v_fetched := null;
    else
      select r.rate_to_egp, r.fetched_at into v_rate, v_fetched from public.fx_rates r where r.currency = v_cur;
      if exists (select 1 from public.payments x where x.booking_id = b.id) then
        if v_rate is null then raise exception 'payment.rate_unavailable' using errcode = '23514'; end if;
        if v_fetched < now() - interval '48 hours' then raise exception 'payment.rate_stale' using errcode = '23514'; end if;
      end if;
    end if;
  end if;
  if exists (select 1 from public.booking_discount_requests r where r.booking_id = b.id and r.status = 'pending') then
    raise exception 'booking.edit_pending_discount' using errcode = '23514';
  end if;
  if b.discount_type <> 'none' then
    v_damt := app.discount_amount_for(b.discount_type, b.discount_value, p_price);
    if v_damt <= 0 or v_damt >= p_price then raise exception 'booking.invalid_discount' using errcode = '23514'; end if;
  end if;
  v_final := p_price - v_damt;
  perform set_config('app.booking_edit', 'on', true);
  update public.workshop_bookings set currency = v_cur, list_price = p_price, discount_amount = v_damt, final_price = v_final, payment_mode = v_mode,
    remind_on = case when v_mode = 'deposit' then p_remind_on end,
    reminder_sent_at = case when v_mode = 'deposit' and p_remind_on is not distinct from b.remind_on then b.reminder_sent_at end
  where id = b.id;
  perform set_config('app.booking_edit', '', true);
  insert into public.finance_edits (company_id, entity_type, entity_id, booking_id, edited_by, reason, old_values, new_values)
  values (b.company_id, 'booking', b.id, b.id, v_uid, v_reason,
          jsonb_build_object('list_price', b.list_price, 'final_price', b.final_price, 'currency', b.currency, 'payment_mode', b.payment_mode, 'remind_on', b.remind_on),
          jsonb_build_object('list_price', p_price, 'final_price', v_final, 'currency', v_cur, 'payment_mode', v_mode, 'remind_on', case when v_mode = 'deposit' then p_remind_on end));
  if v_cur <> b.currency then
    perform set_config('app.payment_currency', 'on', true);
    for v_pay in select x.id, x.amount, x.amount_egp, x.currency, x.status from public.payments x where x.booking_id = b.id order by x.created_at for update loop
      update public.payments set currency = v_cur, fx_rate_to_egp = v_rate, fx_source = case when v_cur = 'EGP' then 'egp' else 'auto' end, fx_fetched_at = v_fetched
      where id = v_pay.id;
      insert into public.finance_edits (company_id, entity_type, entity_id, booking_id, edited_by, reason, old_values, new_values)
      values (b.company_id, 'payment', v_pay.id, b.id, v_uid, v_reason,
              jsonb_build_object('amount', v_pay.amount, 'amount_egp', v_pay.amount_egp, 'currency', v_pay.currency, 'status', v_pay.status),
              jsonb_build_object('amount', v_pay.amount, 'amount_egp', (select x.amount_egp from public.payments x where x.id = v_pay.id), 'currency', v_cur, 'status', v_pay.status));
      v_moved := v_moved + 1;
    end loop;
    perform set_config('app.payment_currency', '', true);
  end if;
  perform app.write_audit(b.company_id, 'booking.edited', 'workshop_booking', b.id,
    jsonb_build_object('reason', v_reason, 'old_final_price', b.final_price, 'new_final_price', v_final, 'old_currency', b.currency, 'new_currency', v_cur,
                       'old_payment_mode', b.payment_mode, 'new_payment_mode', v_mode, 'new_remind_on', case when v_mode = 'deposit' then p_remind_on end,
                       'payments_currency_changed', v_moved));
end $$;

create or replace function public.edit_payment_amount(p_payment_id uuid, p_amount numeric, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payments; v_uid uuid := auth.uid(); v_reason text := btrim(coalesce(p_reason, '')); v_new_egp numeric;
begin
  if v_uid is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'payment.not_found' using errcode = 'P0002'; end if;
  if not app.can_correct_finance(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p.status not in ('pending', 'confirmed') then raise exception 'payment.edit_not_allowed' using errcode = '23514'; end if;
  if length(v_reason) < 3 or length(v_reason) > 300 then raise exception 'booking.edit_reason_required' using errcode = '23514'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 or p_amount <> round(p_amount, 2) then raise exception 'payment.invalid_amount' using errcode = '23514'; end if;
  perform set_config('app.payment_edit', 'on', true);
  update public.payments set amount = p_amount where id = p.id returning amount_egp into v_new_egp;
  perform set_config('app.payment_edit', '', true);
  insert into public.finance_edits (company_id, entity_type, entity_id, booking_id, edited_by, reason, old_values, new_values)
  values (p.company_id, 'payment', p.id, p.booking_id, v_uid, v_reason,
          jsonb_build_object('amount', p.amount, 'amount_egp', p.amount_egp, 'currency', p.currency, 'status', p.status),
          jsonb_build_object('amount', p_amount, 'amount_egp', v_new_egp, 'currency', p.currency, 'status', p.status));
  perform app.write_audit(p.company_id, 'payment.edited', 'payment', p.id,
    jsonb_build_object('reason', v_reason, 'old_amount', p.amount, 'new_amount', p_amount, 'booking_id', p.booking_id));
end $$;

create or replace function public.booking_edit_history(p_booking_id uuid)
returns table (id bigint, entity_type text, entity_id uuid, edited_at timestamptz, edited_by_name text, reason text, old_values jsonb, new_values jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare b public.workshop_bookings;
begin
  select * into b from public.workshop_bookings where workshop_bookings.id = p_booking_id;
  if not found or not app.can_see_booking(b) or not app.can_correct_finance(b.company_id) then raise exception 'booking.not_found' using errcode = 'P0002'; end if;
  return query
  select f.id, f.entity_type, f.entity_id, f.edited_at, app.user_display_name(f.edited_by), f.reason, f.old_values, f.new_values
  from public.finance_edits f where f.booking_id = p_booking_id order by f.edited_at desc, f.id desc;
end $$;
