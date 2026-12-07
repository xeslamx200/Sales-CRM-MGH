-- 20261104001034 - The currency of a booking that already has payments can be CORRECTED (a currency typed by mistake).
--
--  * public.edit_workshop_booking: changing the currency is no longer refused when payments exist. The booking's payments (every status) move with it:
--    SAME amounts, the new currency, and today's rate of that currency to EGP (public.fx_rates, at most 48 hours old; 1 for EGP), so amount_egp follows.
--    It is a correction, not a conversion: 2,500 QAR becomes 2,500 EGP. One finance_edits row per payment (before / after) besides the booking's row, and
--    the audit row says how many payments moved. Who may do it, the reason, open bookings only, the pending-discount block: unchanged (1023).
--  * app.guard_payment: a payment's currency / rate columns can change only under the new flag app.payment_currency, which only that function sets in its own
--    transaction. Everything else as in 1022.
-- Rollback: supabase/rollbacks/20261104001034_booking_currency_correction.rollback.sql (puts the 1022 guard and the 1023 function back; payments already
-- corrected keep their new currency).

create or replace function app.guard_payment() returns trigger
language plpgsql set search_path = '' as $$
declare v_cur_fix boolean := coalesce(current_setting('app.payment_currency', true), '') = 'on';
begin
  if tg_op = 'DELETE' then raise exception 'payment.immutable' using errcode = '42501'; end if;
  if (new.company_id, new.contact_id, new.offering_id, new.kind, new.paid_on, new.note, new.created_at, new.booking_id)
     is distinct from
     (old.company_id, old.contact_id, old.offering_id, old.kind, old.paid_on, old.note, old.created_at, old.booking_id) then
    raise exception 'payment.immutable' using errcode = '42501';
  end if;
  -- the currency (and its exchange rate) changes only with its booking's currency (edit_workshop_booking sets this flag in its own transaction)
  if (new.currency, new.fx_rate_to_egp, new.fx_source, new.fx_fetched_at) is distinct from (old.currency, old.fx_rate_to_egp, old.fx_source, old.fx_fetched_at)
     and not v_cur_fix then
    raise exception 'payment.immutable' using errcode = '42501';
  end if;
  -- the employee a payment is credited to (created_by) changes only through a correction that sets the same flag
  if new.created_by is distinct from old.created_by and coalesce(current_setting('app.payment_edit', true), '') <> 'on' then
    raise exception 'payment.immutable' using errcode = '42501';
  end if;
  -- the amount changes only through edit_payment_amount (a super admin's correction, flag set in its own transaction)
  if new.amount is distinct from old.amount and coalesce(current_setting('app.payment_edit', true), '') <> 'on' then
    raise exception 'payment.immutable' using errcode = '42501';
  end if;
  if coalesce(current_setting('app.payment_review', true), '') <> 'on' and coalesce(current_setting('app.payment_edit', true), '') <> 'on' and not v_cur_fix then
    raise exception 'payment.immutable' using errcode = '42501';
  end if;
  return new;
end $$;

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
  if not app.can_edit_finance(b.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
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
