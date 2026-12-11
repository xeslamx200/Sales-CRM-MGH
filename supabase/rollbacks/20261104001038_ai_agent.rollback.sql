-- Removes the AI agent (1038). Refuses while the agent has a log or any knowledge, so nothing is lost by accident.
do $$
begin
  if exists (select 1 from public.ai_agent_runs) or exists (select 1 from public.ai_agent_knowledge) then
    raise exception 'the AI agent still has runs or knowledge: export and delete them first';
  end if;
  if exists (select 1 from public.messages where provider_origin = 'ai_agent') then
    raise exception 'messages sent by the AI agent exist: they would violate the old check';
  end if;
end $$;
drop function if exists public.ai_agent_handoff(uuid, text);
drop function if exists public.ai_agent_queue_message(uuid, uuid, uuid, text, text, jsonb);
drop function if exists public.ai_agent_finish(uuid, text, text, int, int, text, text);
drop function if exists public.ai_agent_claim(uuid, uuid);
drop function if exists public.ai_agent_candidates(int);
drop function if exists public.resume_ai_agent(uuid);
drop function if exists public.ai_agent_numbers();
drop function if exists public.delete_ai_knowledge(uuid);
drop function if exists public.save_ai_knowledge(uuid, uuid, text, text, text, boolean);
drop function if exists public.set_ai_test_conversation(uuid, boolean);
drop function if exists public.set_ai_agent_account(uuid, boolean, boolean);
drop table if exists public.ai_agent_runs;
drop table if exists public.ai_agent_state;
drop table if exists public.ai_agent_knowledge;
drop table if exists public.ai_agent_test_conversations;
drop table if exists public.ai_agent_accounts;
drop function if exists app.conversation_company(uuid);
drop function if exists app.account_company(uuid);
alter table public.messages drop constraint messages_provider_origin_check;
alter table public.messages add constraint messages_provider_origin_check
  check (provider_origin is null or provider_origin in ('cloud_api', 'business_app', 'other_app', 'meta_business_agent')) not valid;
alter table public.messages validate constraint messages_provider_origin_check;
