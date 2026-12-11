-- 20261104001038 - The AI agent: answers customers on a WhatsApp number when the team is away, from knowledge the managers give it.
-- Purely additive (plus one widened CHECK). Nothing existing changes behaviour: with no row in ai_agent_accounts nothing runs.
--  * messages.provider_origin also accepts 'ai_agent', so what the agent sent is told apart from what a person sent.
--  * ai_agent_accounts: one row per WhatsApp number: enabled (the switch) and test_mode (default ON: the agent answers ONLY the conversations in
--    ai_agent_test_conversations). Going live (test_mode off) is a company admin's decision.
--  * ai_agent_test_conversations: the conversations the agent may answer while a number is in test mode.
--  * ai_agent_knowledge: what managers teach it (info = facts, rule = how to behave), per company.
--  * ai_agent_state: a conversation the agent handed to a person stays quiet until someone resumes it.
--  * ai_agent_runs: one row per customer message it looked at (what it did, tokens, errors): the log and the "never answer twice" lock.
--  * Service-role functions: ai_agent_candidates (who is waiting for an answer), ai_agent_claim / ai_agent_finish (run bookkeeping),
--    ai_agent_queue_message (queues the agent's message with EVERY guard repeated here, because rows without sent_by skip the send-guard trigger),
--    ai_agent_handoff (pause + notify the owner or the managers).
--  * Manager functions: set_ai_agent_account, save_ai_knowledge, delete_ai_knowledge, resume_ai_agent, set_ai_test_conversation.
-- Rollback: supabase/rollbacks/20261104001038_ai_agent.rollback.sql

-- 1. a message can be marked as sent by the agent (NOT VALID first, then validated: no long lock on the busy messages table)
alter table public.messages drop constraint messages_provider_origin_check;
alter table public.messages add constraint messages_provider_origin_check
  check (provider_origin is null or provider_origin in ('cloud_api', 'business_app', 'other_app', 'meta_business_agent', 'ai_agent')) not valid;
alter table public.messages validate constraint messages_provider_origin_check;

-- 2. tables
create table public.ai_agent_accounts (
  whatsapp_account_id uuid primary key references public.whatsapp_accounts (id) on delete cascade,
  enabled boolean not null default false,
  test_mode boolean not null default true,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create table public.ai_agent_test_conversations (
  conversation_id uuid primary key references public.conversations (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.ai_agent_knowledge (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  content text not null check (length(btrim(content)) between 1 and 6000),
  kind text not null default 'info' check (kind in ('info', 'rule')),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ai_agent_knowledge_title_uidx on public.ai_agent_knowledge (company_id, lower(btrim(title)));
create trigger set_updated_at before update on public.ai_agent_knowledge for each row execute function app.set_updated_at();
create table public.ai_agent_state (
  conversation_id uuid primary key references public.conversations (id) on delete cascade,
  paused boolean not null default true,
  reason text check (reason is null or length(reason) <= 300),
  paused_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create table public.ai_agent_runs (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  trigger_message_id uuid not null references public.messages (id) on delete cascade,
  status text not null check (status in ('running', 'replied', 'handoff', 'skipped', 'error')),
  attempts int not null default 1,
  model text check (model is null or length(model) <= 100),
  tokens_in int, tokens_out int,
  reply_preview text check (reply_preview is null or length(reply_preview) <= 400),
  error_code text check (error_code is null or length(error_code) <= 100),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (conversation_id, trigger_message_id)
);
create index ai_agent_runs_created_idx on public.ai_agent_runs (created_at desc);
create index ai_agent_runs_conv_idx on public.ai_agent_runs (conversation_id, created_at desc);

-- 3. access: managers read the configuration and the log; whoever can see a conversation sees whether the agent paused it; nobody writes directly
do $$
declare t text;
begin
  foreach t in array array['ai_agent_accounts', 'ai_agent_test_conversations', 'ai_agent_knowledge', 'ai_agent_state', 'ai_agent_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
-- (the company of a number / of a conversation is read with definer rights: a manager may manage the agent of a number they have no reply grant on)
create or replace function app.account_company(p_account_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select default_company_id from public.whatsapp_accounts where id = p_account_id $$;
create or replace function app.conversation_company(p_conversation_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select company_id from public.conversations where id = p_conversation_id $$;
create policy ai_agent_accounts_select on public.ai_agent_accounts for select to authenticated
  using (app.is_company_manager(app.account_company(whatsapp_account_id)));
create policy ai_agent_test_conversations_select on public.ai_agent_test_conversations for select to authenticated
  using (app.is_company_manager(app.conversation_company(conversation_id)));
create policy ai_agent_knowledge_select on public.ai_agent_knowledge for select to authenticated using (app.is_company_manager(company_id));
create policy ai_agent_state_select on public.ai_agent_state for select to authenticated using (app.can_access_conversation(conversation_id));
create policy ai_agent_runs_select on public.ai_agent_runs for select to authenticated
  using (app.is_company_manager(app.conversation_company(conversation_id)));

-- 4. manager functions
create or replace function public.set_ai_agent_account(p_account_id uuid, p_enabled boolean, p_test_mode boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.whatsapp_accounts;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into a from public.whatsapp_accounts where id = p_account_id;
  if not found or not app.is_company_manager(a.default_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  -- answering real customers (switched on with test mode off) is decided by a company admin only; switching it off is always allowed to a manager
  if coalesce(p_enabled, false) and not coalesce(p_test_mode, true) and not app.is_company_admin(a.default_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  insert into public.ai_agent_accounts (whatsapp_account_id, enabled, test_mode, updated_by)
  values (p_account_id, coalesce(p_enabled, false), coalesce(p_test_mode, true), auth.uid())
  on conflict (whatsapp_account_id) do update set enabled = excluded.enabled, test_mode = excluded.test_mode, updated_by = excluded.updated_by, updated_at = now();
  perform app.write_audit(a.default_company_id, 'ai_agent.account_set', 'whatsapp_account', p_account_id,
    jsonb_build_object('enabled', coalesce(p_enabled, false), 'test_mode', coalesce(p_test_mode, true)));
end $$;

-- The numbers a manager can set the agent up on (read with definer rights: a manager may have no reply grant on a number), with their current setting.
create or replace function public.ai_agent_numbers()
returns table (id uuid, display_name text, phone_e164 text, company_id uuid, enabled boolean, test_mode boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.display_name, a.phone_e164, a.default_company_id, coalesce(s.enabled, false), coalesce(s.test_mode, true)
  from public.whatsapp_accounts a left join public.ai_agent_accounts s on s.whatsapp_account_id = a.id
  where a.provider = 'kapso' and a.environment = 'production' and a.status = 'active' and app.is_company_manager(a.default_company_id)
  order by a.display_name
$$;

create or replace function public.set_ai_test_conversation(p_conversation_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conversation_id;
  if not found or not app.is_company_admin(c.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_on then
    insert into public.ai_agent_test_conversations (conversation_id, added_by) values (p_conversation_id, auth.uid()) on conflict do nothing;
  else
    delete from public.ai_agent_test_conversations where conversation_id = p_conversation_id;
  end if;
  perform app.write_audit(c.company_id, 'ai_agent.test_conversation', 'conversation', p_conversation_id, jsonb_build_object('on', p_on));
end $$;

create or replace function public.save_ai_knowledge(p_id uuid, p_company_id uuid, p_title text, p_content text, p_kind text, p_is_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_company uuid := p_company_id; v_id uuid := p_id; v_title text := btrim(coalesce(p_title, '')); v_content text := btrim(coalesce(p_content, ''));
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null then
    select company_id into v_company from public.ai_agent_knowledge where id = p_id for update;
    if not found then raise exception 'ai_agent.not_found' using errcode = 'P0002'; end if;
  end if;
  if v_company is null or not app.is_company_manager(v_company) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if length(v_title) not between 1 and 120 or length(v_content) not between 1 and 6000 or coalesce(p_kind, '') not in ('info', 'rule') then
    raise exception 'ai_agent.invalid' using errcode = '23514';
  end if;
  if exists (select 1 from public.ai_agent_knowledge k where k.company_id = v_company and lower(btrim(k.title)) = lower(v_title) and k.id is distinct from p_id) then
    raise exception 'ai_agent.title_taken' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.ai_agent_knowledge (company_id, title, content, kind, is_active, created_by, updated_by)
    values (v_company, v_title, v_content, p_kind, coalesce(p_is_active, true), auth.uid(), auth.uid()) returning id into v_id;
  else
    update public.ai_agent_knowledge set title = v_title, content = v_content, kind = p_kind, is_active = coalesce(p_is_active, is_active), updated_by = auth.uid() where id = p_id;
  end if;
  perform app.write_audit(v_company, case when p_id is null then 'ai_agent.knowledge_created' else 'ai_agent.knowledge_updated' end, 'ai_agent_knowledge', v_id,
    jsonb_build_object('title', v_title, 'kind', p_kind));
  return v_id;
end $$;

create or replace function public.delete_ai_knowledge(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare k public.ai_agent_knowledge;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into k from public.ai_agent_knowledge where id = p_id for update;
  if not found then raise exception 'ai_agent.not_found' using errcode = 'P0002'; end if;
  if not app.is_company_manager(k.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.ai_agent_knowledge where id = p_id;
  perform app.write_audit(k.company_id, 'ai_agent.knowledge_deleted', 'ai_agent_knowledge', p_id, jsonb_build_object('title', k.title));
end $$;

-- A person takes the conversation back from the pause (the agent answers it again from the next customer message).
create or replace function public.resume_ai_agent(p_conversation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conversation_id;
  if not found or not app.can_access_conversation(p_conversation_id) then raise exception 'conversation.not_found' using errcode = 'P0002'; end if;
  if not app.is_company_manager(c.company_id) and c.owner_id is distinct from auth.uid() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  update public.ai_agent_state set paused = false, updated_by = auth.uid() where conversation_id = p_conversation_id;
  perform app.write_audit(c.company_id, 'ai_agent.resumed', 'conversation', p_conversation_id, '{}'::jsonb);
end $$;

-- 5. service-role functions (the agent's worker)
create or replace function public.ai_agent_candidates(p_limit int)
returns table (conversation_id uuid, trigger_message_id uuid, company_id uuid, whatsapp_account_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service_context() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  return query
  select c.id, m.id, c.company_id, c.whatsapp_account_id
  from public.conversations c
  join public.ai_agent_accounts s on s.whatsapp_account_id = c.whatsapp_account_id and s.enabled
  join public.whatsapp_accounts a on a.id = c.whatsapp_account_id
  join lateral (select x.id from public.messages x where x.conversation_id = c.id and x.direction = 'inbound' order by x.sent_at desc limit 1) m on true
  left join public.ai_agent_runs r on r.conversation_id = c.id and r.trigger_message_id = m.id
  left join public.ai_agent_state st on st.conversation_id = c.id
  where not c.is_sandbox and not c.is_simulated
    and a.provider = 'kapso' and a.environment = 'production' and a.status = 'active' and a.outbound_enabled and c.company_id = a.default_company_id
    and (not s.test_mode or exists (select 1 from public.ai_agent_test_conversations t where t.conversation_id = c.id))
    and coalesce(st.paused, false) = false
    -- the customer is waiting: their last message is recent (not older than an hour), settled (8 s, so a burst is answered once) and unanswered
    and c.last_inbound_at is not null and c.last_inbound_at > now() - interval '60 minutes' and c.last_inbound_at < now() - interval '8 seconds'
    and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
    -- a person has been writing in this conversation in the last 30 minutes: the agent stays out of it
    and not exists (select 1 from public.messages o where o.conversation_id = c.id and o.direction = 'outbound'
                    and o.provider_origin is distinct from 'ai_agent' and o.sent_at > now() - interval '30 minutes')
    -- at most 6 answers an hour in one conversation (a chat with another automatic sender can never loop)
    and (select count(*) from public.ai_agent_runs q where q.conversation_id = c.id and q.status in ('replied', 'handoff') and q.created_at > now() - interval '1 hour') < 6
    and (r.id is null or (r.status = 'error' and r.attempts < 2 and r.finished_at < now() - interval '2 minutes'))
  order by c.last_inbound_at
  limit greatest(1, least(coalesce(p_limit, 5), 20));
end $$;

-- Takes the lock for one customer message: true only for the caller that got it (a second worker, or a message already handled, gets false).
create or replace function public.ai_agent_claim(p_conversation_id uuid, p_trigger_message_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if not app.is_service_context() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  insert into public.ai_agent_runs (conversation_id, trigger_message_id, status) values (p_conversation_id, p_trigger_message_id, 'running')
  on conflict (conversation_id, trigger_message_id) do update set status = 'running', attempts = public.ai_agent_runs.attempts + 1, finished_at = null, error_code = null
    where public.ai_agent_runs.status = 'error' and public.ai_agent_runs.attempts < 2
  returning id into v;
  return v;
end $$;

create or replace function public.ai_agent_finish(p_run_id uuid, p_status text, p_model text, p_tokens_in int, p_tokens_out int, p_reply_preview text, p_error_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service_context() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_status not in ('replied', 'handoff', 'skipped', 'error') then raise exception 'ai_agent.invalid' using errcode = '23514'; end if;
  update public.ai_agent_runs set status = p_status, model = left(p_model, 100), tokens_in = p_tokens_in, tokens_out = p_tokens_out,
    reply_preview = left(p_reply_preview, 400), error_code = left(p_error_code, 100), finished_at = now()
  where id = p_run_id;
end $$;

-- Queue one message of the agent. Every rule of an employee's send is repeated here (the send-guard trigger skips rows without sent_by),
-- plus the agent's own: switched on for the number, in test mode only a test conversation, not paused, no person has answered since the customer wrote.
create or replace function public.ai_agent_queue_message(p_conversation_id uuid, p_trigger_message_id uuid, p_client_request_id uuid, p_message_type text, p_body text, p_media jsonb)
returns table (message_id uuid, already_queued boolean, phone_number_id text, to_wa_id text, to_bsuid text)
language plpgsql security definer set search_path = '' as $$
declare
  v_conv public.conversations; v_acc public.whatsapp_accounts; v_set public.ai_agent_accounts; v_msg uuid; v_body text; v_media jsonb; v_trigger_at timestamptz;
  v_old_conv uuid; v_old_origin text;
begin
  if not app.is_service_context() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_message_type not in ('text', 'image', 'document', 'audio', 'video') then raise exception 'message.invalid_body' using errcode = '23514'; end if;

  select m.id, m.conversation_id, m.provider_origin into v_msg, v_old_conv, v_old_origin from public.messages m where m.client_request_id = p_client_request_id;
  if found then
    if v_old_conv <> p_conversation_id or v_old_origin is distinct from 'ai_agent' then raise exception 'message.request_id_conflict' using errcode = '23514'; end if;
    return query select v_msg, true, a.phone_number_id, c.customer_wa_id, c.customer_bsuid
      from public.conversations c join public.whatsapp_accounts a on a.id = c.whatsapp_account_id where c.id = p_conversation_id;
    return;
  end if;

  select * into v_conv from public.conversations where id = p_conversation_id for update;
  if not found or v_conv.is_sandbox or v_conv.is_simulated then raise exception 'conversation.not_found' using errcode = 'P0002'; end if;
  select * into v_acc from public.whatsapp_accounts where id = v_conv.whatsapp_account_id;
  if v_acc.provider <> 'kapso' or v_acc.environment <> 'production' or v_acc.status <> 'active' or not v_acc.outbound_enabled then
    raise exception 'whatsapp.outbound_disabled' using errcode = '23514';
  end if;
  if v_conv.company_id is distinct from v_acc.default_company_id then raise exception 'whatsapp.account_company_mismatch' using errcode = '42501'; end if;
  select * into v_set from public.ai_agent_accounts where whatsapp_account_id = v_acc.id;
  if not found or not v_set.enabled then raise exception 'ai_agent.disabled' using errcode = '23514'; end if;
  if v_set.test_mode and not exists (select 1 from public.ai_agent_test_conversations t where t.conversation_id = v_conv.id) then
    raise exception 'ai_agent.not_a_test_conversation' using errcode = '23514';
  end if;
  if exists (select 1 from public.ai_agent_state st where st.conversation_id = v_conv.id and st.paused) then raise exception 'ai_agent.paused' using errcode = '23514'; end if;
  if v_conv.last_inbound_at is null or v_conv.last_inbound_at < now() - interval '24 hours' then raise exception 'whatsapp.outside_service_window' using errcode = '23514'; end if;
  -- a person answered while the agent was thinking: the agent steps back
  select sent_at into v_trigger_at from public.messages where id = p_trigger_message_id and conversation_id = v_conv.id and direction = 'inbound';
  if v_trigger_at is null then raise exception 'ai_agent.invalid' using errcode = '23514'; end if;
  if exists (select 1 from public.messages o where o.conversation_id = v_conv.id and o.direction = 'outbound' and o.provider_origin is distinct from 'ai_agent' and o.sent_at > v_trigger_at) then
    raise exception 'ai_agent.person_answered' using errcode = '23514';
  end if;
  -- no phone: only a BSUID customer of a production Kapso account may get these types (same rule as the send guard)
  if v_conv.customer_wa_id is null and v_conv.customer_bsuid is null then raise exception 'whatsapp.recipient_phone_unknown' using errcode = '23514'; end if;

  if p_message_type = 'text' then
    if p_body is null or btrim(p_body) = '' or length(p_body) > 4096 then raise exception 'message.invalid_body' using errcode = '23514'; end if;
    v_body := p_body;
  else
    if p_media is null or coalesce(p_media ->> 'storage_path', '') !~ ('^outbound/' || v_conv.id || '/[A-Za-z0-9._-]+/[^/]{1,200}$')
       or coalesce(p_media ->> 'mime_type', '') = '' or length(coalesce(p_body, '')) > 1024 or (p_message_type = 'audio' and btrim(coalesce(p_body, '')) <> '') then
      raise exception 'message.invalid_media' using errcode = '23514';
    end if;
    v_body := nullif(btrim(coalesce(p_body, '')), '');
    v_media := jsonb_build_object('storage_path', p_media ->> 'storage_path', 'mime_type', p_media ->> 'mime_type',
      'filename', left(coalesce(p_media ->> 'filename', ''), 200), 'size', (p_media ->> 'size')::bigint);
  end if;

  insert into public.messages (conversation_id, direction, message_type, body, media, status, sent_by, client_request_id, sent_at, is_simulated, provider_origin)
  values (v_conv.id, 'outbound', p_message_type, v_body, v_media, 'queued', null, p_client_request_id, now(), false, 'ai_agent')
  returning id into v_msg;
  return query select v_msg, false, v_acc.phone_number_id, v_conv.customer_wa_id, v_conv.customer_bsuid;
end $$;

-- The agent hands the conversation to a person: it stays quiet until someone resumes it, and the owner (or, with no owner, the managers) is told.
create or replace function public.ai_agent_handoff(p_conversation_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; v_reason text := left(btrim(coalesce(p_reason, '')), 300); u record;
begin
  if not app.is_service_context() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conversation_id;
  if not found then raise exception 'conversation.not_found' using errcode = 'P0002'; end if;
  insert into public.ai_agent_state (conversation_id, paused, reason, paused_at) values (p_conversation_id, true, nullif(v_reason, ''), now())
  on conflict (conversation_id) do update set paused = true, reason = excluded.reason, paused_at = now();
  perform app.write_audit(c.company_id, 'ai_agent.handoff', 'conversation', p_conversation_id, jsonb_build_object('reason', v_reason));
  if c.owner_id is not null then
    perform app.notify(c.owner_id, c.company_id, 'ai_handoff', 'المساعد الآلي سلّم لك محادثة', nullif(v_reason, ''), 'conversation', c.id,
                       'ai_handoff:' || c.id || ':' || to_char(now(), 'YYYYMMDDHH24'));
  else
    for u in select m.user_id from public.company_memberships m join public.profiles p on p.id = m.user_id and p.is_active
             where m.company_id = c.company_id and m.is_active and m.role in ('company_admin', 'sales_manager') loop
      perform app.notify(u.user_id, c.company_id, 'ai_handoff', 'المساعد الآلي سلّم محادثة بدون مسؤول', nullif(v_reason, ''), 'conversation', c.id,
                         'ai_handoff:' || c.id || ':' || to_char(now(), 'YYYYMMDDHH24'));
    end loop;
  end if;
end $$;

-- 6. grants
revoke all on function public.set_ai_agent_account(uuid, boolean, boolean) from public, anon;
revoke all on function public.set_ai_test_conversation(uuid, boolean) from public, anon;
revoke all on function public.save_ai_knowledge(uuid, uuid, text, text, text, boolean) from public, anon;
revoke all on function public.delete_ai_knowledge(uuid) from public, anon;
revoke all on function public.resume_ai_agent(uuid) from public, anon;
revoke all on function public.ai_agent_numbers() from public, anon;
grant execute on function public.ai_agent_numbers() to authenticated, service_role;
grant execute on function public.set_ai_agent_account(uuid, boolean, boolean), public.set_ai_test_conversation(uuid, boolean),
  public.save_ai_knowledge(uuid, uuid, text, text, text, boolean), public.delete_ai_knowledge(uuid), public.resume_ai_agent(uuid) to authenticated, service_role;
revoke all on function public.ai_agent_candidates(int) from public, anon, authenticated;
revoke all on function public.ai_agent_claim(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ai_agent_finish(uuid, text, text, int, int, text, text) from public, anon, authenticated;
revoke all on function public.ai_agent_queue_message(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.ai_agent_handoff(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_agent_candidates(int), public.ai_agent_claim(uuid, uuid), public.ai_agent_finish(uuid, text, text, int, int, text, text),
  public.ai_agent_queue_message(uuid, uuid, uuid, text, text, jsonb), public.ai_agent_handoff(uuid, text) to service_role;
