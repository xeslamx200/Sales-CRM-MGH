-- 20261104001024 - The admins' daily activity report: everything that happened in one company on one day, per employee.
--
--  * user_presence_days gains active_seconds (time between "I am here" signals at most 5 minutes apart) and sessions (1, plus one every time the
--    employee comes back after 30 minutes or more). touch_presence keeps both. Days recorded before this migration have 0 seconds.
--  * public.report_daily_activity(company, day) -> jsonb {summary, staff, timeline}: super admin or the company's admin only. Read-only.
--      - a customer "turn" and its answer are defined as in report_response_log (1005): the first later outbound message that did not fail; answered
--        from the CRM (sent_by set) or from the phone (an echo with no sender).
--      - "waiting" = the customer wrote that day and the last message of the conversation, up to the end of that day, is still the customer's.
--      - the timeline lists what employees did in the CRM (messages grouped per conversation, lead status changes, calls / notes, tasks created, and
--        every audited action with an actor), newest first, at most 1500 rows.
-- Rollback: supabase/rollbacks/20261104001024_daily_activity.rollback.sql

alter table public.user_presence_days
  add column active_seconds int not null default 0 check (active_seconds >= 0),
  add column sessions int not null default 1 check (sessions >= 1);

create or replace function public.touch_presence(p_company_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_tz text;
begin
  if v_uid is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = v_uid and m.is_active) then return; end if;
  select timezone into v_tz from public.companies where id = p_company_id;
  insert into public.user_presence_days as p (company_id, user_id, day, first_seen, last_seen)
  values (p_company_id, v_uid, (now() at time zone v_tz)::date, now(), now())
  on conflict (company_id, user_id, day) do update set
    active_seconds = p.active_seconds + case when now() - p.last_seen <= interval '5 minutes' then greatest(0, extract(epoch from now() - p.last_seen))::int else 0 end,
    sessions = p.sessions + case when now() - p.last_seen >= interval '30 minutes' then 1 else 0 end,
    last_seen = now()
  where p.last_seen < now() - interval '30 seconds';
end $$;

create or replace function public.report_daily_activity(p_company_id uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; v jsonb;
begin
  if auth.uid() is null or not app.is_active_user() or not (app.is_super_admin() or app.is_company_admin(p_company_id)) then
    raise exception 'auth.forbidden' using errcode = '42501';
  end if;
  if p_day is null then raise exception 'report.invalid_period' using errcode = '22023'; end if;
  t0 := app.period_start(p_company_id, p_day);
  t1 := app.period_start(p_company_id, p_day + 1);

  with
  day_msgs as (
    select m.id, m.conversation_id as cid, m.direction, m.sent_by, m.sent_at, m.created_at
    from public.messages m join public.conversations c on c.id = m.conversation_id
    where c.company_id = p_company_id and not c.is_simulated and not m.is_simulated and m.status <> 'failed' and m.sent_at >= t0 and m.sent_at < t1
  ),
  wrote as (   -- the customers who wrote that day, and whether their conversation still ends with their message
    select x.cid, c.owner_id, c.contact_id, x.first_in,
           l.direction = 'inbound' as waiting, l.sent_at as last_at
    from (select cid, min(sent_at) as first_in from day_msgs where direction = 'inbound' group by cid) x
    join public.conversations c on c.id = x.cid
    cross join lateral (
      select m.direction, m.sent_at from public.messages m
      where m.conversation_id = x.cid and not m.is_simulated and m.status <> 'failed' and m.sent_at < t1
      order by m.sent_at desc, m.created_at desc, m.id desc limit 1) l
  ),
  turns as (
    select m.cid, m.sent_at as asked from day_msgs m
    left join lateral (
      select p.direction from public.messages p
      where p.conversation_id = m.cid and not p.is_simulated and p.status <> 'failed' and (p.sent_at, p.created_at, p.id) < (m.sent_at, m.created_at, m.id)
      order by p.sent_at desc, p.created_at desc, p.id desc limit 1) pv on true
    where m.direction = 'inbound' and pv.direction is distinct from 'inbound'
  ),
  answered as (
    select t.cid, t.asked, r.sent_at as answered_at, r.sent_by from turns t
    left join lateral (
      select o.sent_at, o.sent_by from public.messages o
      where o.conversation_id = t.cid and not o.is_simulated and o.status <> 'failed' and o.direction = 'outbound' and o.sent_at >= t.asked
      order by o.sent_at, o.created_at, o.id limit 1) r on true
  ),
  new_leads as (select l.id, l.created_by, l.owner_id, l.source::text as source from public.leads l where l.company_id = p_company_id and l.created_at >= t0 and l.created_at < t1),
  status_changes as (
    select h.lead_id, h.changed_by, h.from_status::text as from_status, h.to_status::text as to_status, h.created_at
    from public.lead_status_history h where h.company_id = p_company_id and h.from_status is not null and h.created_at >= t0 and h.created_at < t1
  ),
  acts as (
    select a.actor_id, a.type::text as type, a.contact_id, a.lead_id, a.occurred_at, coalesce(a.outcome, a.body) as note
    from public.activities a where a.company_id = p_company_id and a.occurred_at >= t0 and a.occurred_at < t1
  ),
  bk as (select b.created_by, b.final_price, b.currency::text as currency from public.workshop_bookings b
         where b.company_id = p_company_id and b.status <> 'cancelled' and b.created_at >= t0 and b.created_at < t1),
  pay as (select p.created_by, p.amount, p.currency::text as currency, p.status::text as status from public.payments p
          where p.company_id = p_company_id and p.status <> 'rejected' and p.created_at >= t0 and p.created_at < t1),
  events as (
    select m.sent_by as uid, max(m.sent_at) as ts, 'messages'::text as kind, c.contact_id, null::uuid as lead_id, null::uuid as booking_id, m.cid as conversation_id,
           jsonb_build_object('count', count(*), 'from', min(m.sent_at)) as meta
    from day_msgs m join public.conversations c on c.id = m.cid
    where m.direction = 'outbound' and m.sent_by is not null group by m.sent_by, m.cid, c.contact_id
    union all
    select s.changed_by, s.created_at, 'lead_status', l.contact_id, s.lead_id, null, null, jsonb_build_object('from', s.from_status, 'to', s.to_status)
    from status_changes s join public.leads l on l.id = s.lead_id where s.changed_by is not null
    union all
    select a.actor_id, a.occurred_at, 'activity', a.contact_id, a.lead_id, null, null, jsonb_build_object('type', a.type, 'note', left(a.note, 200)) from acts a
    union all
    select k.created_by, k.created_at, 'task_created', k.contact_id, k.lead_id, null, null, jsonb_build_object('title', k.title, 'due_at', k.due_at)
    from public.tasks k where k.company_id = p_company_id and k.created_at >= t0 and k.created_at < t1
    union all
    select g.actor_id, g.created_at, g.action,
           coalesce(b.contact_id, p.contact_id, l.contact_id, cv.contact_id, k.contact_id),
           l.id, coalesce(b.id, p.booking_id), cv.id,
           jsonb_strip_nulls(jsonb_build_object('amount', coalesce(p.amount, b.final_price), 'currency', coalesce(p.currency, b.currency), 'title', k.title, 'reason', g.metadata->>'reason'))
    from public.audit_logs g
    left join public.workshop_bookings b on b.id = g.entity_id
    left join public.payments p on p.id = g.entity_id
    left join public.leads l on l.id = g.entity_id
    left join public.conversations cv on cv.id = g.entity_id
    left join public.tasks k on k.id = g.entity_id
    where g.company_id = p_company_id and g.actor_id is not null and g.action <> 'conversation.identity_conflict' and g.created_at >= t0 and g.created_at < t1
  ),
  people as (
    select m.user_id as uid, m.role::text as role from public.company_memberships m join public.profiles p on p.id = m.user_id
    where m.company_id = p_company_id and m.is_active and p.is_active
    union
    select e.uid, null from (select distinct uid from events where uid is not null) e
    where not exists (select 1 from public.company_memberships m join public.profiles p on p.id = m.user_id
                      where m.company_id = p_company_id and m.user_id = e.uid and m.is_active and p.is_active)
  ),
  staff as (
    select pe.uid, app.user_display_name(pe.uid) as name, pe.role,
      pr.first_seen, pr.last_seen, pr.active_seconds, pr.sessions,
      (select min(coalesce((e.meta->>'from')::timestamptz, e.ts)) from events e where e.uid = pe.uid) as first_action,
      (select max(e.ts) from events e where e.uid = pe.uid) as last_action,
      (select count(*) from events e where e.uid = pe.uid) as actions,
      (select count(*) from public.conversations c where c.company_id = p_company_id and c.owner_id = pe.uid and not c.is_simulated and c.created_at >= t0 and c.created_at < t1) as new_chats,
      (select count(*) from wrote w where w.owner_id = pe.uid) as customers_wrote,
      (select count(distinct m.cid) from day_msgs m where m.direction = 'outbound' and m.sent_by = pe.uid) as customers_replied,
      (select count(*) from wrote w where w.owner_id = pe.uid and w.waiting) as customers_waiting,
      (select count(*) from day_msgs m where m.direction = 'outbound' and m.sent_by = pe.uid) as messages_sent,
      (select count(*) from answered a where a.sent_by = pe.uid) as turns_answered,
      (select round(avg(extract(epoch from a.answered_at - a.asked))) from answered a where a.sent_by = pe.uid) as avg_reply_seconds,
      (select round((percentile_cont(0.5) within group (order by extract(epoch from a.answered_at - a.asked)))::numeric) from answered a where a.sent_by = pe.uid) as median_reply_seconds,
      (select count(*) from new_leads n where n.owner_id = pe.uid) as leads_received,
      (select count(*) from new_leads n where n.created_by = pe.uid) as leads_created,
      (select count(*) from status_changes s where s.changed_by = pe.uid) as status_changes,
      (select count(distinct s.lead_id) from status_changes s where s.changed_by = pe.uid and s.to_status = 'qualified') as interested,
      (select count(*) from acts a where a.actor_id = pe.uid and a.type = 'call') as calls,
      (select count(*) from acts a where a.actor_id = pe.uid and a.type <> 'call') as other_activities,
      (select count(*) from public.tasks k where k.company_id = p_company_id and k.created_by = pe.uid and k.created_at >= t0 and k.created_at < t1) as tasks_created,
      (select count(*) from public.tasks k where k.company_id = p_company_id and k.completed_by = pe.uid and k.completed_at >= t0 and k.completed_at < t1) as tasks_completed,
      (select count(*) from public.tasks k where k.company_id = p_company_id and k.assigned_to = pe.uid and k.due_at < t1 and k.created_at < t1
         and (k.completed_at is null or k.completed_at >= t1) and (k.canceled_at is null or k.canceled_at >= t1)) as tasks_overdue,
      (select count(*) from bk where bk.created_by = pe.uid) as bookings,
      (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(final_price) as total from bk where bk.created_by = pe.uid group by currency) x) as bookings_amounts,
      (select count(*) from pay where pay.created_by = pe.uid) as payments,
      (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(amount) as total from pay where pay.created_by = pe.uid and status = 'confirmed' group by currency) x) as collected_confirmed,
      (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(amount) as total from pay where pay.created_by = pe.uid and status = 'pending' group by currency) x) as collected_pending
    from people pe
    left join public.user_presence_days pr on pr.company_id = p_company_id and pr.user_id = pe.uid and pr.day = p_day
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'new_chats', (select count(*) from public.conversations c where c.company_id = p_company_id and not c.is_simulated and c.created_at >= t0 and c.created_at < t1),
      'whatsapp_leads', (select count(*) from new_leads where source = 'whatsapp'),
      'other_leads', (select count(*) from new_leads where source <> 'whatsapp'),
      'customers_wrote', (select count(*) from wrote),
      'customers_answered', (select count(*) from wrote where not waiting),
      'customers_waiting', (select count(*) from wrote where waiting),
      'unassigned_wrote', (select count(*) from wrote where owner_id is null),
      'inbound_messages', (select count(*) from day_msgs where direction = 'inbound'),
      'outbound_crm', (select count(*) from day_msgs where direction = 'outbound' and sent_by is not null),
      'outbound_phone', (select count(*) from day_msgs where direction = 'outbound' and sent_by is null),
      'turns_answered_crm', (select count(*) from answered where answered_at is not null and sent_by is not null),
      'turns_answered_phone', (select count(*) from answered where answered_at is not null and sent_by is null),
      'turns_unanswered', (select count(*) from answered where answered_at is null),
      'avg_reply_seconds', (select round(avg(extract(epoch from answered_at - asked))) from answered where answered_at is not null),
      'median_reply_seconds', (select round((percentile_cont(0.5) within group (order by extract(epoch from answered_at - asked)))::numeric) from answered where answered_at is not null),
      'followups_due', (select count(*) from public.tasks k where k.company_id = p_company_id and k.due_at >= t0 and k.due_at < t1 and k.canceled_at is null),
      'followups_due_done', (select count(*) from public.tasks k where k.company_id = p_company_id and k.due_at >= t0 and k.due_at < t1 and k.completed_at is not null),
      'tasks_completed', (select count(*) from public.tasks k where k.company_id = p_company_id and k.completed_at >= t0 and k.completed_at < t1),
      'tasks_overdue', (select count(*) from public.tasks k where k.company_id = p_company_id and k.due_at < t1 and k.created_at < t1
         and (k.completed_at is null or k.completed_at >= t1) and (k.canceled_at is null or k.canceled_at >= t1)),
      'status_changes', (select count(*) from status_changes),
      'bookings', (select count(*) from bk),
      'bookings_amounts', (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(final_price) as total from bk group by currency) x),
      'collected_confirmed', (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(amount) as total from pay where status = 'confirmed' group by currency) x),
      'collected_pending', (select coalesce(jsonb_object_agg(x.currency, x.total), '{}'::jsonb) from (select currency, sum(amount) as total from pay where status = 'pending' group by currency) x)
    ),
    'staff', (select coalesce(jsonb_agg(to_jsonb(s) order by s.actions desc, s.messages_sent desc, s.name), '[]'::jsonb) from staff s),
    'waiting', (select coalesce(jsonb_agg(to_jsonb(q) order by q.last_at), '[]'::jsonb) from (
      select w.cid as conversation_id, coalesce(nullif(btrim(ct.full_name), ''), ct.phone_e164, '—') as customer, w.last_at,
             case when w.owner_id is not null then app.user_display_name(w.owner_id) end as owner
      from wrote w left join public.contacts ct on ct.id = w.contact_id where w.waiting order by w.last_at limit 500) q),
    'timeline', (select coalesce(jsonb_agg(to_jsonb(q) order by q.ts desc), '[]'::jsonb) from (
      select e.uid as user_id, e.ts, e.kind, e.lead_id, e.booking_id, e.conversation_id, e.contact_id, e.meta,
             coalesce(nullif(btrim(ct.full_name), ''), ct.phone_e164) as customer
      from events e left join public.contacts ct on ct.id = e.contact_id where e.uid is not null order by e.ts desc limit 1500) q)
  ) into v;
  return v;
end $$;

revoke all on function public.report_daily_activity(uuid, date) from public, anon;
grant execute on function public.report_daily_activity(uuid, date) to authenticated, service_role;
