-- 20261104001033 - The full WhatsApp work of every employee in a period: how many chats, from the system or from the phone, new vs follow-up, messages.
--
--  Everything is counted over the conversations ASSIGNED (owner_id) to the employee NOW, and only conversations in which an outbound message was sent
--  inside the period by the employee from the CRM (messages.sent_by = owner) or typed on the phone (outbound, no sender: a WhatsApp Business app echo).
--  Failed and simulated messages and simulated conversations are ignored. A conversation counts once per period.
--    - NEW chat   : no earlier message at all (before the period): its first message is inside the period.   FOLLOW-UP: it already had messages.
--    - channel    : "system" = only CRM messages, "phone" = only phone messages, "both" = the employee used both in that conversation.
--  Functions (read-only; who sees whom = the people allowed the daily report see everyone, otherwise the report scope: self / own team):
--    * public.report_whatsapp_work(company, from, to)        -> one row per employee: totals, the channel split of all / new / follow-up chats, message counts.
--    * public.report_whatsapp_work_chats(company, from, to)  -> one row per (employee, conversation) for the detail list (newest first, at most 3000).
--    * app.whatsapp_work_rows(...)                           -> the shared per-conversation calculation (not callable by the app roles).
--  report_whatsapp_reach (1030/1031) is untouched and keeps feeding the monthly performance cards.
-- Rollback: supabase/rollbacks/20261104001033_report_whatsapp_work.rollback.sql

create or replace function app.whatsapp_work_rows(p_company_id uuid, p_from date, p_to date)
returns table (uid uuid, cid uuid, contact_id uuid, is_new boolean, msgs_crm bigint, msgs_phone bigint, inbound bigint, first_at timestamptz, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; v_scope record; v_all boolean; v_owners uuid[] := array[]::uuid[];
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then
    raise exception 'auth.forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'report.invalid_period' using errcode = '22023';
  end if;
  v_all := app.can_see_daily_activity(p_company_id);
  if not v_all then
    select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
    if not found then return; end if;
    v_all := v_scope.see_all; v_owners := v_scope.owners;
  end if;
  t0 := app.period_start(p_company_id, p_from);
  t1 := app.period_start(p_company_id, p_to + 1);
  return query
  with mine as (
    select c.owner_id as u, c.id as k, c.contact_id as ct,
      count(*) filter (where m.direction = 'outbound' and m.sent_by = c.owner_id) as mc,
      count(*) filter (where m.direction = 'outbound' and m.sent_by is null) as mp,
      count(*) filter (where m.direction = 'inbound') as mi,
      min(m.sent_at) filter (where m.direction = 'outbound' and (m.sent_by = c.owner_id or m.sent_by is null)) as f,
      max(m.sent_at) filter (where m.direction = 'outbound' and (m.sent_by = c.owner_id or m.sent_by is null)) as l
    from public.conversations c
    join public.messages m on m.conversation_id = c.id
    where c.company_id = p_company_id and c.owner_id is not null and not c.is_simulated and not m.is_simulated and m.status <> 'failed'
      and m.sent_at >= t0 and m.sent_at < t1
      and (v_all or c.owner_id = auth.uid() or c.owner_id = any (v_owners))
    group by c.owner_id, c.id, c.contact_id
  )
  select x.u, x.k, x.ct,
    not exists (select 1 from public.messages e where e.conversation_id = x.k and not e.is_simulated and e.status <> 'failed' and e.sent_at < t0),
    x.mc, x.mp, x.mi, x.f, x.l
  from mine x where x.mc + x.mp > 0;
end $$;
revoke all on function app.whatsapp_work_rows(uuid, date, date) from public, anon, authenticated;
grant execute on function app.whatsapp_work_rows(uuid, date, date) to service_role;

create or replace function public.report_whatsapp_work(p_company_id uuid, p_from date, p_to date)
returns table (user_id uuid, chats bigint, new_chats bigint, follow_ups bigint,
  crm_only bigint, phone_only bigint, both_ways bigint,
  new_crm_only bigint, new_phone_only bigint, new_both bigint,
  fu_crm_only bigint, fu_phone_only bigint, fu_both bigint,
  msgs_crm bigint, msgs_phone bigint, customer_msgs bigint, first_at timestamptz, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.uid, count(*), count(*) filter (where r.is_new), count(*) filter (where not r.is_new),
    count(*) filter (where r.msgs_crm > 0 and r.msgs_phone = 0), count(*) filter (where r.msgs_crm = 0 and r.msgs_phone > 0), count(*) filter (where r.msgs_crm > 0 and r.msgs_phone > 0),
    count(*) filter (where r.is_new and r.msgs_crm > 0 and r.msgs_phone = 0), count(*) filter (where r.is_new and r.msgs_crm = 0 and r.msgs_phone > 0), count(*) filter (where r.is_new and r.msgs_crm > 0 and r.msgs_phone > 0),
    count(*) filter (where not r.is_new and r.msgs_crm > 0 and r.msgs_phone = 0), count(*) filter (where not r.is_new and r.msgs_crm = 0 and r.msgs_phone > 0), count(*) filter (where not r.is_new and r.msgs_crm > 0 and r.msgs_phone > 0),
    sum(r.msgs_crm)::bigint, sum(r.msgs_phone)::bigint, sum(r.inbound)::bigint, min(r.first_at), max(r.last_at)
  from app.whatsapp_work_rows(p_company_id, p_from, p_to) r
  group by r.uid
$$;
revoke all on function public.report_whatsapp_work(uuid, date, date) from public, anon;
grant execute on function public.report_whatsapp_work(uuid, date, date) to authenticated, service_role;

create or replace function public.report_whatsapp_work_chats(p_company_id uuid, p_from date, p_to date)
returns table (user_id uuid, conversation_id uuid, customer text, is_new boolean, msgs_crm bigint, msgs_phone bigint, customer_msgs bigint, first_at timestamptz, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.uid, r.cid, coalesce(nullif(btrim(ct.full_name), ''), ct.phone_e164, '—'), r.is_new, r.msgs_crm, r.msgs_phone, r.inbound, r.first_at, r.last_at
  from app.whatsapp_work_rows(p_company_id, p_from, p_to) r
  left join public.contacts ct on ct.id = r.contact_id
  order by r.last_at desc
  limit 3000
$$;
revoke all on function public.report_whatsapp_work_chats(uuid, date, date) from public, anon;
grant execute on function public.report_whatsapp_work_chats(uuid, date, date) to authenticated, service_role;
