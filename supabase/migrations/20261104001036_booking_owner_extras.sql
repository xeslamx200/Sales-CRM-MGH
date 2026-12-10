-- 20261104001036 - A booking can also be moved to people outside the sales roles who were named for it (for example an admin who sells).
--
--  * company_memberships.can_own_bookings (default false): that person is offered in "change booking owner" for that company, whatever their role.
--    It gives no other right. Sales agents and sales managers are offered as before.
--  * reassign_booking_owner and booking_reassign_options read it; nothing else in them changes (1023 bodies). Who may move a booking is unchanged.
--  * Which people get the flag is data, set per company, not part of this migration.
-- Rollback: supabase/rollbacks/20261104001036_booking_owner_extras.rollback.sql

alter table public.company_memberships add column can_own_bookings boolean not null default false;

create or replace function public.reassign_booking_owner(p_booking_id uuid, p_new_owner uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  b public.workshop_bookings; v_uid uuid := auth.uid(); v_reason text := btrim(coalesce(p_reason, ''));
  v_old_name text; v_new_name text; r record; v_n int := 0;
begin
  if v_uid is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into b from public.workshop_bookings where id = p_booking_id for update;
  if not found then raise exception 'booking.not_found' using errcode = 'P0002'; end if;
  if not app.can_edit_finance(b.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if b.status not in ('booked', 'pending_approval') then raise exception 'booking.invalid_transition' using errcode = '23514'; end if;
  if length(v_reason) < 3 or length(v_reason) > 300 then raise exception 'booking.edit_reason_required' using errcode = '23514'; end if;
  if p_new_owner is null or p_new_owner = b.created_by then raise exception 'booking.invalid_value' using errcode = '23514'; end if;
  if not exists (select 1 from public.company_memberships m join public.profiles p on p.id = m.user_id and p.is_active
                 where m.company_id = b.company_id and m.user_id = p_new_owner and m.is_active and (m.role in ('sales_agent', 'sales_manager') or m.can_own_bookings)) then
    raise exception 'booking.owner_not_allowed' using errcode = '42501';
  end if;
  v_old_name := app.user_display_name(b.created_by); v_new_name := app.user_display_name(p_new_owner);
  perform set_config('app.booking_owner', 'on', true);
  update public.workshop_bookings set created_by = p_new_owner where id = b.id;
  perform set_config('app.booking_owner', '', true);
  -- the payments follow the booking (performance, commission and targets read payments.created_by); rejected ones are not counted anywhere
  for r in select p.id, p.amount, p.amount_egp, p.currency, p.status from public.payments p where p.booking_id = b.id and p.status <> 'rejected' for update of p
  loop
    perform set_config('app.payment_edit', 'on', true);
    update public.payments set created_by = p_new_owner where id = r.id;
    perform set_config('app.payment_edit', '', true);
    insert into public.finance_edits (company_id, entity_type, entity_id, booking_id, edited_by, reason, old_values, new_values)
    values (b.company_id, 'payment', r.id, b.id, v_uid, v_reason,
            jsonb_build_object('amount', r.amount, 'amount_egp', r.amount_egp, 'currency', r.currency, 'status', r.status, 'credited_to', v_old_name),
            jsonb_build_object('amount', r.amount, 'amount_egp', r.amount_egp, 'currency', r.currency, 'status', r.status, 'credited_to', v_new_name));
    v_n := v_n + 1;
  end loop;
  insert into public.finance_edits (company_id, entity_type, entity_id, booking_id, edited_by, reason, old_values, new_values)
  values (b.company_id, 'booking', b.id, b.id, v_uid, v_reason,
          jsonb_build_object('list_price', b.list_price, 'final_price', b.final_price, 'currency', b.currency, 'payment_mode', b.payment_mode, 'remind_on', b.remind_on, 'credited_to', v_old_name),
          jsonb_build_object('list_price', b.list_price, 'final_price', b.final_price, 'currency', b.currency, 'payment_mode', b.payment_mode, 'remind_on', b.remind_on, 'credited_to', v_new_name));
  perform app.write_audit(b.company_id, 'booking.owner_changed', 'workshop_booking', b.id,
    jsonb_build_object('reason', v_reason, 'from', b.created_by, 'to', p_new_owner, 'payments_moved', v_n));
end $$;

-- The employees a booking can be moved to (active sales agents and managers of its company): super admin and the company's admins.
create or replace function public.booking_reassign_options(p_company_id uuid) returns table (user_id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, p.full_name
  from public.company_memberships m join public.profiles p on p.id = m.user_id and p.is_active
  where m.company_id = p_company_id and m.is_active and (m.role in ('sales_agent', 'sales_manager') or m.can_own_bookings) and app.can_edit_finance(p_company_id)
  order by p.full_name
$$;
