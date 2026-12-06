-- Rollback of 20261104001031_report_whatsapp_reach_phone: the 1030 version comes back (only messages sent from the CRM are credited).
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
  with handled as (   -- one row per (employee, conversation) with an outbound CRM message in the period, on a conversation the employee owns
    select distinct m.sent_by as uid, c.id as cid
    from public.messages m
    join public.conversations c on c.id = m.conversation_id and c.owner_id = m.sent_by
    where c.company_id = p_company_id and not c.is_simulated and not m.is_simulated
      and m.direction = 'outbound' and m.sent_by is not null and m.status <> 'failed'
      and m.sent_at >= t0 and m.sent_at < t1
      and (v_scope.see_all or m.sent_by = auth.uid() or m.sent_by = any (v_scope.owners))
  ), kinds as (
    select h.uid,
      not exists (select 1 from public.messages e where e.conversation_id = h.cid and not e.is_simulated and e.status <> 'failed' and e.sent_at < t0) as is_new
    from handled h
  )
  select k.uid, count(*) filter (where k.is_new), count(*) filter (where not k.is_new) from kinds k group by k.uid;
end $$;
