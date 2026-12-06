-- The full WhatsApp work of each employee: chats by channel (system / phone / both), new vs follow-up, messages (migration 1033).
begin;
select tests.logout();
do $$
declare a uuid; c uuid; v uuid; d date; tz text; noon timestamptz; k text;
begin
  select timezone into tz from public.companies where id = tests.ref('alpha');
  d := (now() at time zone tz)::date;
  noon := (d::timestamp + interval '12 hours') at time zone tz;
  select id into a from public.whatsapp_accounts where default_company_id = tests.ref('alpha') limit 1;
  if a is null then raise exception 'fixture: no WhatsApp account'; end if;
  -- A new / system only (2 CRM)   B new / phone only (1)   C new / both (1 CRM + 2 phone)
  -- D old / system only (1 CRM)   E old / phone only (3)    F old / both (1 CRM + 1 phone)
  -- G failed message only: nothing   H owned by agent 2 but agent 1 wrote from the CRM: not agent 1's   I only the customer wrote: nothing
  foreach k in array array['A','B','C','D','E','F','G','H','I'] loop
    insert into public.contacts (full_name, phone_e164) values ('Work ' || k, '+2010666' || lpad((ascii(k))::text, 5, '0')) returning id into c;
    insert into public.contact_companies (contact_id, company_id) values (c, tests.ref('alpha'));
    insert into public.conversations (whatsapp_account_id, company_id, contact_id, customer_wa_id, owner_id)
    values (a, tests.ref('alpha'), c, '2010666' || lpad((ascii(k))::text, 5, '0'), case when k = 'H' then tests.uid('agent_a2') else tests.uid('agent_a1') end) returning id into v;
    if k in ('D', 'E', 'F') then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'inbound', 'text', 'old', 'received', noon - interval '30 days', 'w-old-' || k);
    end if;
    insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'inbound', 'text', 'hi', 'received', noon - interval '3 hours', 'w-in-' || k);
    if k = 'A' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values
        (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon, 'w-' || k || '1'), (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon + interval '1 minute', 'w-' || k || '2');
    elsif k = 'B' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', noon, 'w-' || k || '1');
    elsif k = 'C' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon, 'w-' || k || '1');
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', noon + interval '1 minute', 'w-' || k || '2'), (v, 'outbound', 'text', 'x', 'sent', noon + interval '2 minutes', 'w-' || k || '3');
    elsif k = 'D' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon, 'w-' || k || '1');
    elsif k = 'E' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values
        (v, 'outbound', 'text', 'x', 'sent', noon, 'w-' || k || '1'), (v, 'outbound', 'text', 'x', 'sent', noon + interval '1 minute', 'w-' || k || '2'), (v, 'outbound', 'text', 'x', 'sent', noon + interval '2 minutes', 'w-' || k || '3');
    elsif k = 'F' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon, 'w-' || k || '1');
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', noon + interval '1 minute', 'w-' || k || '2');
    elsif k = 'G' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'failed', tests.uid('agent_a1'), noon, 'w-' || k || '1');
    elsif k = 'H' then
      insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, wa_message_id) values (v, 'outbound', 'text', 'x', 'sent', tests.uid('agent_a1'), noon, 'w-' || k || '1');
    end if;
  end loop;
end $$;
create temp table r (d date);
insert into r select (now() at time zone timezone)::date from public.companies where id = tests.ref('alpha');
grant all on r to public;

select tests.login('admin_a');
create temp view w as select * from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r)) where user_id = tests.uid('agent_a1');
grant select on w to public;
select tests.eq((select chats from w), 6::bigint, 'six chats of the employee were handled (failed-only, someone else''s and customer-only chats do not count)');
select tests.eq((select new_chats || '/' || follow_ups from w), '3/3', 'three new people and three follow-ups');
select tests.eq((select crm_only || '/' || phone_only || '/' || both_ways from w), '2/2/2', 'by channel: system only / phone only / both');
select tests.eq((select new_crm_only || '/' || new_phone_only || '/' || new_both from w), '1/1/1', 'new people by channel');
select tests.eq((select fu_crm_only || '/' || fu_phone_only || '/' || fu_both from w), '1/1/1', 'follow-ups by channel');
select tests.eq((select msgs_crm || '/' || msgs_phone from w), '5/7', 'messages sent: 5 from the system, 7 from the phone');
select tests.eq((select customer_msgs from w), 6::bigint, 'and the six messages the customers wrote that day');
select tests.ok((select first_at < last_at from w), 'first and last message times');
select tests.eq((select count(*) from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r))), 1::bigint, 'only the employee with work has a row');

-- the detail list
select tests.eq((select count(*) from public.report_whatsapp_work_chats(tests.ref('alpha'), (select d from r), (select d from r)) where user_id = tests.uid('agent_a1')), 6::bigint, 'the list has the six chats');
select tests.eq((select count(*) from public.report_whatsapp_work_chats(tests.ref('alpha'), (select d from r), (select d from r)) where user_id = tests.uid('agent_a1') and is_new), 3::bigint, 'three of them new');
select tests.eq((select customer from public.report_whatsapp_work_chats(tests.ref('alpha'), (select d from r), (select d from r)) where msgs_phone = 3 and msgs_crm = 0), 'Work E', 'with the customer name');

-- who sees what
select tests.login('agent_a1');
select tests.eq((select chats from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r))), 6::bigint, 'the employee reads his own figures');
select tests.login('agent_a2');
select tests.eq((select count(*) from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r))), 0::bigint, 'another employee sees nobody else');
select tests.eq((select count(*) from public.report_whatsapp_work_chats(tests.ref('alpha'), (select d from r), (select d from r))), 0::bigint, 'nor the list');
select tests.login('admin_b');
select tests.throws($q$select * from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r))$q$, 'auth.forbidden', 'the admin of another company cannot');
select tests.throws($q$select * from public.report_whatsapp_work_chats(tests.ref('alpha'), (select d from r), (select d from r))$q$, 'auth.forbidden', 'nor the list');
select tests.login('agent_a1');
select tests.throws($q$select * from app.whatsapp_work_rows(tests.ref('alpha'), (select d from r), (select d from r))$q$, 'permission denied', 'the shared calculation is not open to the app roles');
select tests.login('admin_a');
select tests.throws($q$select * from public.report_whatsapp_work(tests.ref('alpha'), (select d from r), (select d from r) - 1)$q$, 'report.invalid_period', 'a backwards period is refused');
rollback;
