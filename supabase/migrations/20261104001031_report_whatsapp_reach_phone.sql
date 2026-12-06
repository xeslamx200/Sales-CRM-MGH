-- 20261104001031 - New people / follow-ups on WhatsApp: messages typed on the PHONE count for the owner of the conversation.
--
--  Until now (1030) only messages sent from the CRM (messages.sent_by) were credited, so a conversation the employee handled from the phone / WhatsApp
--  Business app (an echo: outbound, no sender) was left out and the figure was lower than the number of customers the employee really talked to.
--  Now a conversation counts for its CURRENT OWNER when, inside the period, either the owner sent a message from the CRM or a message was sent from the
--  phone (no sender). A message sent from the CRM by somebody else still does not count for the owner. NEW / FOLLOW-UP are decided exactly as before
--  (no earlier message at all = new). Same signature, same visibility rule, still read-only.
-- Rollback: supabase/rollbacks/20261104001031_report_whatsapp_reach_phone.rollback.sql (puts the 1030 version back)

create or replace function public.report_whatsapp_reach(p_company_id uuid, p_from date, p_to date)
returns table (user_id uuid, new_chats bigint, follow_ups bigint)
language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; v_scope record;
begin
  if auth.uid() is null or not app.is_active_user() or not app.has_company_access(p_company_id) then
    raise exception 'auth.forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'report.invalid_period' using errcode = '22023';
  end if;
  select * into v_scope from app.report_scope() s where s.company_id = p_company_id;
  if not found then return; end if;
  t0 := app.period_start(p_company_id, p_from);
  t1 := app.period_start(p_company_id, p_to + 1);
  return query
  with handled as (   -- one row per (owner, conversation) with an outbound message in the period: sent by the owner from the CRM, or typed on the phone
    select distinct c.owner_id as uid, c.id as cid
    from public.conversations c
    join public.messages m on m.conversation_id = c.id
    where c.company_id = p_company_id and c.owner_id is not null and not c.is_simulated and not m.is_simulated
      and m.direction = 'outbound' and m.status <> 'failed' and (m.sent_by = c.owner_id or m.sent_by is null)
      and m.sent_at >= t0 and m.sent_at < t1
      and (v_scope.see_all or c.owner_id = auth.uid() or c.owner_id = any (v_scope.owners))
  ), kinds as (
    select h.uid,
      not exists (select 1 from public.messages e where e.conversation_id = h.cid and not e.is_simulated and e.status <> 'failed' and e.sent_at < t0) as is_new
    from handled h
  )
  select k.uid, count(*) filter (where k.is_new), count(*) filter (where not k.is_new) from kinds k group by k.uid;
end $$;
