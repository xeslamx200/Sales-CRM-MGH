-- The AI agent (migration 1038): who it may answer, what it may queue, when it steps back, who may configure it.
begin;
select tests.logout();
create temp table r (acc uuid, c_test uuid, c_other uuid, trig uuid, trig2 uuid, run uuid, msg uuid, k uuid);
insert into r default values;
grant all on r to public;

do $$
declare v_acc uuid; v_ct1 uuid; v_ct2 uuid; v_c1 uuid; v_c2 uuid; v_m1 uuid; v_m2 uuid;
begin
  insert into public.whatsapp_accounts (default_company_id, display_name, phone_e164, phone_number_id, waba_id, provider, environment, connection_mode, status, outbound_enabled)
    values (tests.ref('alpha'), 'AI63', '+971500000963', '963000000000001', '963000000000002', 'kapso', 'production', 'coexistence', 'active', true) returning id into v_acc;
  insert into public.whatsapp_account_access (whatsapp_account_id, user_id, can_reply) values (v_acc, tests.uid('mgr_a'), true), (v_acc, tests.uid('agent_a1'), true);
  insert into public.contacts (full_name) values ('AI63 test chat') returning id into v_ct1;
  insert into public.contacts (full_name) values ('AI63 real customer') returning id into v_ct2;
  alter table public.conversations disable trigger user;
  insert into public.conversations (whatsapp_account_id, company_id, contact_id, customer_wa_id, customer_bsuid) values (v_acc, tests.ref('alpha'), v_ct1, null, 'QA.963000000000001') returning id into v_c1;
  insert into public.conversations (whatsapp_account_id, company_id, contact_id, customer_wa_id, customer_bsuid) values (v_acc, tests.ref('alpha'), v_ct2, '971500000964', null) returning id into v_c2;
  alter table public.conversations enable trigger user;
  insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id)
    values (v_c1, 'inbound', 'text', 'what is the price?', 'received', now() - interval '2 minutes', 'wamid.963.1') returning id into v_m1;
  insert into public.messages (conversation_id, direction, message_type, body, status, sent_at, wa_message_id)
    values (v_c2, 'inbound', 'text', 'hello', 'received', now() - interval '2 minutes', 'wamid.963.2') returning id into v_m2;
  update r set acc = v_acc, c_test = v_c1, c_other = v_c2, trig = v_m1, trig2 = v_m2;
end $$;

-- nothing is switched on: nothing is a candidate
select tests.service();
select tests.eq((select count(*) from public.ai_agent_candidates(10)), 0::bigint, 'with no switch on, nobody is a candidate');

-- who may configure
select tests.login('agent_a1');
select tests.throws($q$select public.set_ai_agent_account((select acc from r), true, true)$q$, 'auth.forbidden', 'a salesperson cannot switch the agent on');
select tests.login('mgr_a');
select public.set_ai_agent_account((select acc from r), true, true);
select tests.throws($q$select public.set_ai_agent_account((select acc from r), true, false)$q$, 'auth.forbidden', 'a manager cannot take it out of test mode');
select tests.eq((select count(*) from public.ai_agent_accounts), 1::bigint, 'a manager reads the settings');
select tests.eq((select count(*) from public.ai_agent_numbers() where id = (select acc from r) and enabled and test_mode), 1::bigint, 'a manager lists the number with its setting');
select tests.login('agent_a1');
select tests.eq((select count(*) from public.ai_agent_numbers()), 0::bigint, 'a salesperson lists no numbers');
select tests.login('mgr_a');
select tests.login('admin_b');
select tests.throws($q$select public.set_ai_agent_account((select acc from r), true, true)$q$, 'auth.forbidden', 'another company cannot touch the number');
select tests.eq((select count(*) from public.ai_agent_accounts), 0::bigint, 'nor read the settings');
select tests.login('admin_a');
select public.set_ai_agent_account((select acc from r), true, false);
select tests.login('mgr_a');
select public.set_ai_agent_account((select acc from r), false, false);
select tests.eq((select enabled from public.ai_agent_accounts), false, 'a manager can always switch a live agent off');
select tests.throws($q$select public.set_ai_agent_account((select acc from r), true, false)$q$, 'auth.forbidden', 'but only an admin switches it on for real customers');
select tests.login('admin_a');
select public.set_ai_agent_account((select acc from r), true, true);
select public.set_ai_test_conversation((select c_test from r), true);
select tests.login('agent_a1');
select tests.eq((select count(*) from public.ai_agent_test_conversations), 0::bigint, 'a salesperson does not see the test list');
select tests.throws($q$select public.ai_agent_candidates(5)$q$, 'permission denied', 'the worker functions are not callable by a user');

-- test mode: only the test conversation is a candidate
select tests.service();
select tests.eq((select count(*) from public.ai_agent_candidates(10)), 1::bigint, 'in test mode one conversation is a candidate');
select tests.eq((select conversation_id from public.ai_agent_candidates(10)), (select c_test from r), 'and it is the test conversation');
select tests.throws($q$select * from public.ai_agent_queue_message((select c_other from r), (select trig2 from r), gen_random_uuid(), 'text', 'hi', null)$q$, 'not_a_test_conversation', 'a real customer cannot be answered in test mode');

-- the lock: one worker per customer message
update r set run = public.ai_agent_claim((select c_test from r), (select trig from r));
select tests.ok((select run from r) is not null, 'the first claim gets the lock');
select tests.ok(public.ai_agent_claim((select c_test from r), (select trig from r)) is null, 'a second claim for the same message gets nothing');
select tests.eq((select count(*) from public.ai_agent_candidates(10)), 0::bigint, 'a message being handled is not offered again');

-- queue: text, idempotent, a second message of the same answer
create temp table ids as select gen_random_uuid() as a, gen_random_uuid() as b;
grant all on ids to public;
update r set msg = (select message_id from public.ai_agent_queue_message((select c_test from r), (select trig from r), (select a from ids), 'text', 'the price is 1000', null));
select tests.eq((select sent_by from public.messages where id = (select msg from r)), null::uuid, 'the agent message has no sender');
select tests.eq((select provider_origin from public.messages where id = (select msg from r)), 'ai_agent', 'and is marked as the agent''s');
select tests.eq((select status::text from public.messages where id = (select msg from r)), 'queued', 'and starts queued');
select tests.ok((select already_queued from public.ai_agent_queue_message((select c_test from r), (select trig from r), (select a from ids), 'text', 'the price is 1000', null)), 'the same request id never queues twice');
select tests.ok(not (select already_queued from public.ai_agent_queue_message((select c_test from r), (select trig from r), (select b from ids), 'text', 'a second message of the same answer', null)), 'a second message of the answer is accepted');
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'image', 'x', '{"storage_path":"outbound/other/a/b.jpg","mime_type":"image/jpeg"}'::jsonb)$q$, 'invalid_media', 'a file must come from the conversation''s own folder');
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'template', 'x', null)$q$, 'invalid_body', 'a template is not an agent message');
select public.ai_agent_finish((select run from r), 'replied', 'test-model', 100, 10, 'the price is 1000', null);
select tests.eq((select status from public.ai_agent_runs where id = (select run from r)), 'replied', 'the run is recorded');

-- a person answers while the agent was thinking: it steps back
update r set trig2 = (select id from public.messages where conversation_id = (select c_test from r) and direction = 'inbound' limit 1);
insert into public.messages (conversation_id, direction, message_type, body, status, sent_by, sent_at, client_request_id)
  values ((select c_test from r), 'outbound', 'text', 'I will take it', 'sent', tests.uid('agent_a1'), now(), gen_random_uuid());
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'text', 'late answer', null)$q$, 'person_answered', 'the agent does not talk over a person');

-- hand-over: pause, notify, resume
select public.ai_agent_handoff((select c_test from r), 'asks for a refund');
select tests.ok((select paused from public.ai_agent_state where conversation_id = (select c_test from r)), 'a hand-over pauses the conversation');
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'text', 'x', null)$q$, 'paused', 'a paused conversation is not answered');
select tests.logout();
select tests.ok((select count(*) from public.notifications where type = 'ai_handoff' and entity_id = (select c_test from r)) >= 1, 'the managers are told');
select tests.login('agent_a2');
select tests.throws($q$select public.resume_ai_agent((select c_test from r))$q$, 'conversation.not_found|forbidden', 'someone who cannot see the conversation cannot resume it');
select tests.login('mgr_a');
select tests.ok((select paused from public.ai_agent_state where conversation_id = (select c_test from r)), 'a manager sees the pause');
select public.resume_ai_agent((select c_test from r));
select tests.ok(not (select paused from public.ai_agent_state where conversation_id = (select c_test from r)), 'and can resume it');

-- the 24-hour window
select tests.logout();
update public.conversations set last_inbound_at = now() - interval '30 hours' where id = (select c_test from r);
select tests.service();
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'text', 'x', null)$q$, 'outside_service_window|person_answered', 'nothing goes out after the 24-hour window');

-- switching off stops everything
select tests.login('mgr_a');
select public.set_ai_agent_account((select acc from r), false, true);
select tests.service();
select tests.throws($q$select * from public.ai_agent_queue_message((select c_test from r), (select trig from r), gen_random_uuid(), 'text', 'x', null)$q$, 'disabled', 'a switched-off number queues nothing');

-- knowledge: managers write, salespeople and other companies do not read
select tests.login('mgr_a');
update r set k = public.save_ai_knowledge(null, tests.ref('alpha'), 'Course A', 'It costs 1000 EGP and starts in January', 'info', true);
select tests.throws($q$select public.save_ai_knowledge(null, tests.ref('alpha'), 'course a', 'dup', 'info', true)$q$, 'title_taken', 'titles are unique per company');
select tests.throws($q$select public.save_ai_knowledge(null, tests.ref('alpha'), 'Bad', 'x', 'other', true)$q$, 'invalid', 'the kind is checked');
select tests.login('agent_a1');
select tests.eq((select count(*) from public.ai_agent_knowledge), 0::bigint, 'a salesperson cannot read what the agent knows');
select tests.throws($q$select public.save_ai_knowledge(null, tests.ref('alpha'), 'Mine', 'x', 'info', true)$q$, 'auth.forbidden', 'or add to it');
select tests.login('admin_b');
select tests.eq((select count(*) from public.ai_agent_knowledge), 0::bigint, 'another company cannot read it');
select tests.throws($q$select public.delete_ai_knowledge((select k from r))$q$, 'auth.forbidden', 'or delete it');
select tests.login('mgr_a');
select public.delete_ai_knowledge((select k from r));
select tests.eq((select count(*) from public.ai_agent_knowledge), 0::bigint, 'a manager deletes it');
rollback;
