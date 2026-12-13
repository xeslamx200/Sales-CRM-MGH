-- 20261104001039 - Ready messages: each one says where its text goes relative to its files.
--   'caption' (default, as before) : under the first file, when that file can carry it
--   'before'                       : the text as its own message, then the files
--   'after'                        : the files, then the text as its own message
-- One new column; save_quick_reply gets one optional 7th argument (null = unchanged), so callers passing six keep working.
-- Rollback: supabase/rollbacks/20261104001039_quick_reply_text_position.rollback.sql

alter table public.quick_replies
  add column text_position text not null default 'caption' check (text_position in ('caption', 'before', 'after'));

drop function public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean);

-- Create (p_id null) or update a ready message. Returns its id.
create or replace function public.save_quick_reply(p_id uuid, p_company_id uuid, p_title text, p_body text, p_attachments jsonb, p_is_active boolean, p_text_position text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_att jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_company uuid := p_company_id;
  v_id uuid := p_id;
  v_pos text := p_text_position;   -- null = leave as it is (a new message: 'caption')
  a jsonb;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null then
    select company_id into v_company from public.quick_replies where id = p_id for update;
    if not found then raise exception 'quick_reply.not_found' using errcode = 'P0002'; end if;
  end if;
  if v_company is null or not app.is_company_manager(v_company) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null and p_company_id is not null and p_company_id <> v_company then raise exception 'quick_reply.invalid' using errcode = '23514'; end if;
  if length(v_title) < 1 or length(v_title) > 80 or length(v_body) > 4096 then raise exception 'quick_reply.invalid' using errcode = '23514'; end if;
  if v_pos is not null and v_pos not in ('caption', 'before', 'after') then raise exception 'quick_reply.invalid' using errcode = '23514'; end if;
  if jsonb_typeof(v_att) <> 'array' or jsonb_array_length(v_att) > 10 then raise exception 'quick_reply.invalid_attachment' using errcode = '23514'; end if;
  for a in select * from jsonb_array_elements(v_att) loop
    if jsonb_typeof(a) <> 'object'
       or coalesce(a ->> 'storage_path', '') !~ ('^quick-replies/' || v_company || '/[A-Za-z0-9._-]+/[^/]{1,200}$')
       or coalesce(a ->> 'mime_type', '') = '' or length(a ->> 'mime_type') > 120
       or coalesce(a ->> 'filename', '') = '' or length(a ->> 'filename') > 200
       or coalesce(a ->> 'size', '') !~ '^[0-9]{1,10}$' then
      raise exception 'quick_reply.invalid_attachment' using errcode = '23514';
    end if;
  end loop;
  if v_body = '' and jsonb_array_length(v_att) = 0 then raise exception 'quick_reply.empty' using errcode = '23514'; end if;
  if exists (select 1 from public.quick_replies q where q.company_id = v_company and lower(btrim(q.title)) = lower(v_title) and q.id is distinct from p_id) then
    raise exception 'quick_reply.title_taken' using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.quick_replies (company_id, title, body, attachments, is_active, text_position, created_by, updated_by)
    values (v_company, v_title, v_body, v_att, coalesce(p_is_active, true), coalesce(v_pos, 'caption'), auth.uid(), auth.uid()) returning id into v_id;
  else
    update public.quick_replies set title = v_title, body = v_body, attachments = v_att, is_active = coalesce(p_is_active, is_active),
      text_position = coalesce(v_pos, text_position), updated_by = auth.uid()
    where id = p_id;
  end if;
  perform app.write_audit(v_company, case when p_id is null then 'quick_reply.created' else 'quick_reply.updated' end, 'quick_reply', v_id,
    jsonb_build_object('title', v_title, 'files', jsonb_array_length(v_att), 'active', coalesce(p_is_active, true)));
  return v_id;
end $$;

revoke all on function public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean, text) from public, anon;
grant execute on function public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean, text) to authenticated, service_role;
