-- New people vs follow-ups per employee on WhatsApp (migrations 1030 + 1031: a message typed on the phone counts for the conversation's owner).
begin;
select tests.logout();
do $$
declare a uuid; c uuid; v uuid; d date; tz text; noon timestamptz; t0 timestamptz;
begin
  select timezone into tz from public.companies where id = tests.ref('alpha');
  d := (now() at time zone tz)::date;
  noon := (d::timestamp + interval '12 hours') at time zone tz;
  select id into a from public.whatsapp_accounts where default_company_id = tests.ref('alpha') limit 1;
  if a is null then raise exception 'fixture: no WhatsApp account'; end if;
  -- 1: new chat of agent_a1 (first message today, a1 answers)      2: old chat of agent_a1 (first message 30 days ago, a1 writes today)
  -- 3: new chat of agent_a1 but written by agent_a2 (not the owner) 4: old chat owned by a2, a1 wrote today (a1 is not the owner)
  -- 5: new chat of agent_a1 where only a failed message was sent    6: new chat of a1 with only a phone echo (no sender): counts for the owner
  -- 7: new chat with NO owner and a phone echo: nobody
  -- 8: old chat owned by a2 with a phone echo today: a follow-up for a2
  for i in 1..8 loop
    insert into public.contacts (full_name, phone_e164) values ('Reach ' || i, '+201077700000' || i) returning id into c;
    insert into public.contact_companies (contact_id, company_id) values (c, tests.ref('alpha'));
    insert into public.conversations (whatsapp_account_id, company_id, contact_id, customer_wa_id, owner_id)
    values (a, tests.ref('alpha'), c, '20107770000' || i, case when i = 7 then null when i in (4, 8) then tests.uid('agent_a2') else tests.uid('agent_a1') end) returning id into v;
    if i in (2, 4, 8) then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'inbound', 'text', 'old', 'received', noon - interval '30 days', 'reach-old-' || i);
    end if;
    insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'inbound', 'text', 'hi', 'received', noon - interval '2 hours', 'reach-in-' || i);
    if i in (1, 2) then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'r1', 'sent', tests.uid('agent_a1'), noon, 'reach-out-' || i);
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'r2', 'sent', tests.uid('agent_a1'), noon + interval '1 minute', 'reach-out2-' || i);
    elsif i = 3 then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'r', 'sent', tests.uid('agent_a2'), noon, 'reach-out-' || i);
    elsif i = 4 then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'r', 'sent', tests.uid('agent_a1'), noon, 'reach-out-' || i);
    elsif i = 5 then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'r', 'failed', tests.uid('agent_a1'), noon, 'reach-out-' || i);
    else
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'outbound', 'text', 'echo', 'sent', noon, 'reach-out-' || i);
    end if;
  end loop;
end $$;
create temp table r (d date);
insert into r select (now() at time zone timezone)::date from public.companies where id = tests.ref('alpha');
grant all on r to public;

select tests.login('admin_a');
create temp view a1 as select * from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r)) where user_id = tests.uid('agent_a1');
grant select on a1 to public;
select tests.eq((select new_chats from a1), 2::bigint, 'agent 1: two new people (a chat he answered from the CRM and one he handled from the phone; a failed message and others'' chats do not count)');
select tests.eq((select follow_ups from a1), 1::bigint, 'agent 1: one follow-up (an old chat of his he wrote in; two messages count once)');
select tests.eq((select (new_chats::text || '/' || follow_ups::text) from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r)) where user_id = tests.uid('agent_a2')), '0/1', 'agent 2: only the phone follow-up of his own chat; the CRM message of agent 1 in his chat is not his');
select tests.eq((select count(*) from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r))), 2::bigint, 'a chat nobody owns credits nobody');
select tests.eq((select new_chats + follow_ups from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r) - 3, (select d from r) - 1) where user_id = tests.uid('agent_a1')), null::bigint, 'another period is empty');
select tests.eq((select (new_chats::text || '/' || follow_ups::text) from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r) - 3, (select d from r) + 3) where user_id = tests.uid('agent_a1')), '2/1', 'a wider period gives the same counts');

-- the day report's "replied to" follows the same idea: CRM answers of the employee + phone answers in his own chats (migration 1032)
select tests.eq((select s->>'customers_replied' from jsonb_array_elements(public.report_daily_activity(tests.ref('alpha'), (select d from r))->'staff') s where (s->>'uid')::uuid = tests.uid('agent_a1')), '4', 'day report: agent 1 replied to 4 (3 of his chats incl. one from the phone, + one CRM answer in a chat of agent 2; the failed one does not count)');
select tests.eq((select s->>'customers_replied' from jsonb_array_elements(public.report_daily_activity(tests.ref('alpha'), (select d from r))->'staff') s where (s->>'uid')::uuid = tests.uid('agent_a2')), '2', 'day report: agent 2 replied to 2 (his CRM answer in agent 1''s chat + the phone answer in his own)');

select tests.login('agent_a1');
select tests.eq((select count(*) from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r))), 1::bigint, 'an employee sees only himself');
select tests.login('agent_a2');
select tests.eq((select user_id from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r))), tests.uid('agent_a2'), 'and the other employee sees only his own row');
select tests.login('admin_b');
select tests.throws($q$select * from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r))$q$, 'auth.forbidden', 'the admin of another company cannot read it');
select tests.login('admin_a');
select tests.throws($q$select * from public.report_whatsapp_reach(tests.ref('alpha'), (select d from r), (select d from r) - 1)$q$, 'report.invalid_period', 'a backwards period is refused');
rollback;
