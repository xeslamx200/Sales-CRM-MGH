-- Removes the ready messages feature (1037). Refuses while any ready message exists, so nothing is lost by accident: delete them in the CRM first.
do $$
begin
  if exists (select 1 from public.quick_replies) then
    raise exception 'quick_replies is not empty: delete the ready messages first';
  end if;
end $$;
drop function if exists public.delete_quick_reply(uuid);
drop function if exists public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean);
drop table if exists public.quick_replies;
