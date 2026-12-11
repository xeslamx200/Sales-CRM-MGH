-- 20261104001037 - Ready messages ("quick replies"): a company's prepared messages (text and/or files) that any salesperson can pick and send.
-- Purely additive: one table and two functions. Nothing existing changes.
--  * quick_replies: one row per ready message of a company. Every member of the company reads the ACTIVE ones; managers (company admin / sales
--    manager / super admin) also read the switched-off ones. Nobody writes the table directly.
--  * save_quick_reply / delete_quick_reply: managers only, validated here (title, text length, at most 10 files, every file path must be
--    under quick-replies/<company>/), audited. The files themselves live in the existing private whatsapp-media bucket under that prefix; the
--    server uploads them with the service role after checking the same manager right.
-- Rollback: supabase/rollbacks/20261104001037_quick_replies.rollback.sql (refuses while any row exists)

create table public.quick_replies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  body text not null default '' check (length(body) <= 4096),
  -- [{ "storage_path": "quick-replies/<company>/<random>/<file>", "mime_type": "...", "filename": "...", "size": 123 }]
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 10),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (btrim(body) <> '' or jsonb_array_length(attachments) > 0)
);
create unique index quick_replies_title_uidx on public.quick_replies (company_id, lower(btrim(title)));
create index quick_replies_company_idx on public.quick_replies (company_id, is_active, title);
create trigger set_updated_at before update on public.quick_replies for each row execute function app.set_updated_at();

alter table public.quick_replies enable row level security;
revoke all on public.quick_replies from public, anon, authenticated;
grant select on public.quick_replies to authenticated;
grant all on public.quick_replies to service_role;
create policy quick_replies_select on public.quick_replies for select to authenticated
  using (app.has_company_access(company_id) and (is_active or app.is_company_manager(company_id)));

-- Create (p_id null) or update a ready message. Returns its id.
create or replace function public.save_quick_reply(p_id uuid, p_company_id uuid, p_title text, p_body text, p_attachments jsonb, p_is_active boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_att jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_company uuid := p_company_id;
  v_id uuid := p_id;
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
    insert into public.quick_replies (company_id, title, body, attachments, is_active, created_by, updated_by)
    values (v_company, v_title, v_body, v_att, coalesce(p_is_active, true), auth.uid(), auth.uid()) returning id into v_id;
  else
    update public.quick_replies set title = v_title, body = v_body, attachments = v_att, is_active = coalesce(p_is_active, is_active), updated_by = auth.uid()
    where id = p_id;
  end if;
  perform app.write_audit(v_company, case when p_id is null then 'quick_reply.created' else 'quick_reply.updated' end, 'quick_reply', v_id,
    jsonb_build_object('title', v_title, 'files', jsonb_array_length(v_att), 'active', coalesce(p_is_active, true)));
  return v_id;
end $$;

-- Delete a ready message. Returns its files so the server can remove them from Storage.
create or replace function public.delete_quick_reply(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q public.quick_replies;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into q from public.quick_replies where id = p_id for update;
  if not found then raise exception 'quick_reply.not_found' using errcode = 'P0002'; end if;
  if not app.is_company_manager(q.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.quick_replies where id = p_id;
  perform app.write_audit(q.company_id, 'quick_reply.deleted', 'quick_reply', p_id, jsonb_build_object('title', q.title));
  return q.attachments;
end $$;

revoke all on function public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean) from public, anon;
grant execute on function public.save_quick_reply(uuid, uuid, text, text, jsonb, boolean) to authenticated, service_role;
revoke all on function public.delete_quick_reply(uuid) from public, anon;
grant execute on function public.delete_quick_reply(uuid) to authenticated, service_role;
