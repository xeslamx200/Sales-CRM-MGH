-- 20261104001040 - Software section: the company's software projects (client details, channels, deliverables, files), for the people the owner chooses.
-- Purely additive: 4 tables and 8 functions. Nothing existing changes.
--  * software_members     : who may open the section besides the company's admins (the owner picks them).
--  * software_projects    : one row per client project (client, site, staff and channel counts, status, the salesperson who owns it).
--  * software_deliverables: the stages of a project (proposal, documentation, design, development, testing, delivery) and custom items,
--                           each delivered or not. title NULL = the stage's standard name (the screen names it in the viewer's language).
--  * software_files       : proposal / documentation / spec / other: an uploaded file (private Storage, under software/<company>/<project>/) or a link.
-- Nobody writes the tables directly: every change goes through the functions below, which check the right, validate and audit.
-- Rollback: supabase/rollbacks/20261104001040_software_section.rollback.sql (refuses while any project exists)

create table public.software_members (
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

-- May the current person open the software section of this company: super admin, company admin, or someone the owner listed.
create or replace function app.software_access(p_company_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_active_user() and (
    app.is_super_admin() or app.is_company_admin(p_company_id)
    or (app.has_company_access(p_company_id) and exists (select 1 from public.software_members m where m.company_id = p_company_id and m.user_id = auth.uid()))
  )
$$;

create table public.software_projects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  client_name text not null check (length(btrim(client_name)) between 1 and 200),
  contact_id uuid references public.contacts (id) on delete set null,
  website text check (website is null or length(website) <= 300),
  staff_count int check (staff_count is null or staff_count between 0 and 100000),
  whatsapp_numbers int not null default 0 check (whatsapp_numbers between 0 and 1000),
  instagram_accounts int not null default 0 check (instagram_accounts between 0 and 1000),
  messenger_pages int not null default 0 check (messenger_pages between 0 and 1000),
  other_channels text check (other_channels is null or length(other_channels) <= 500),
  requirements text check (requirements is null or length(requirements) <= 4000),
  status text not null default 'new' check (status in ('new', 'proposal_sent', 'in_progress', 'delivered', 'on_hold', 'canceled')),
  owner_id uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index software_projects_company_idx on public.software_projects (company_id, status, created_at desc);
create trigger set_updated_at before update on public.software_projects for each row execute function app.set_updated_at();

create table public.software_deliverables (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.software_projects (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  stage text not null check (stage in ('proposal', 'documentation', 'design', 'development', 'testing', 'delivery')),
  title text check (title is null or length(btrim(title)) between 1 and 200),
  is_delivered boolean not null default false,
  delivered_at timestamptz,
  delivered_by uuid references public.profiles (id) on delete set null,
  note text check (note is null or length(note) <= 1000),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index software_deliverables_project_idx on public.software_deliverables (project_id, sort_order);

create table public.software_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.software_projects (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  deliverable_id uuid references public.software_deliverables (id) on delete set null,
  kind text not null check (kind in ('proposal', 'documentation', 'spec', 'other')),
  title text not null check (length(btrim(title)) between 1 and 200),
  storage_path text,
  url text check (url is null or (url ~ '^https?://[^\s]+$' and length(url) <= 1000)),
  mime_type text check (mime_type is null or length(mime_type) <= 120),
  size bigint check (size is null or size > 0),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((storage_path is null) <> (url is null))
);
create index software_files_project_idx on public.software_files (project_id, created_at);

alter table public.software_members enable row level security;
alter table public.software_projects enable row level security;
alter table public.software_deliverables enable row level security;
alter table public.software_files enable row level security;
revoke all on public.software_members, public.software_projects, public.software_deliverables, public.software_files from public, anon, authenticated;
grant select on public.software_members, public.software_projects, public.software_deliverables, public.software_files to authenticated;
grant all on public.software_members, public.software_projects, public.software_deliverables, public.software_files to service_role;
create policy software_members_select on public.software_members for select to authenticated
  using (app.is_company_admin(company_id) or user_id = auth.uid());
create policy software_projects_select on public.software_projects for select to authenticated using (app.software_access(company_id));
create policy software_deliverables_select on public.software_deliverables for select to authenticated using (app.software_access(company_id));
create policy software_files_select on public.software_files for select to authenticated using (app.software_access(company_id));

-- Create (p_id null) or edit a project. p_data keys: client_name, contact_id, website, staff_count, whatsapp_numbers, instagram_accounts,
-- messenger_pages, other_channels, requirements, status, owner_id. A key that is absent keeps the current value (edit) or the default (create).
create or replace function public.save_software_project(p_id uuid, p_company_id uuid, p_data jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := p_company_id;
  v_id uuid := p_id;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  cur public.software_projects;
  v_name text; v_site text; v_status text; v_owner uuid; v_contact uuid;
  v_staff int; v_wa int; v_ig int; v_ms int; v_other text; v_req text;
  st text;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null then
    select * into cur from public.software_projects where id = p_id for update;
    if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
    v_company := cur.company_id;
  end if;
  if v_company is null or not app.software_access(v_company) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_id is not null and p_company_id is not null and p_company_id <> v_company then raise exception 'software.invalid' using errcode = '23514'; end if;

  begin
    v_name := case when d ? 'client_name' then btrim(coalesce(d ->> 'client_name', '')) else cur.client_name end;
    v_site := case when d ? 'website' then nullif(btrim(coalesce(d ->> 'website', '')), '') else cur.website end;
    v_other := case when d ? 'other_channels' then nullif(btrim(coalesce(d ->> 'other_channels', '')), '') else cur.other_channels end;
    v_req := case when d ? 'requirements' then nullif(btrim(coalesce(d ->> 'requirements', '')), '') else cur.requirements end;
    v_staff := case when d ? 'staff_count' then nullif(d ->> 'staff_count', '')::int else cur.staff_count end;
    v_wa := case when d ? 'whatsapp_numbers' then coalesce(nullif(d ->> 'whatsapp_numbers', '')::int, 0) else coalesce(cur.whatsapp_numbers, 0) end;
    v_ig := case when d ? 'instagram_accounts' then coalesce(nullif(d ->> 'instagram_accounts', '')::int, 0) else coalesce(cur.instagram_accounts, 0) end;
    v_ms := case when d ? 'messenger_pages' then coalesce(nullif(d ->> 'messenger_pages', '')::int, 0) else coalesce(cur.messenger_pages, 0) end;
    v_contact := case when d ? 'contact_id' then nullif(d ->> 'contact_id', '')::uuid else cur.contact_id end;
    v_owner := case when d ? 'owner_id' then nullif(d ->> 'owner_id', '')::uuid else coalesce(cur.owner_id, case when p_id is null then auth.uid() end) end;
  exception when others then
    raise exception 'software.invalid' using errcode = '23514';
  end;
  v_status := case when d ? 'status' then d ->> 'status' else coalesce(cur.status, 'new') end;
  if length(v_name) < 1 or length(v_name) > 200 or v_status not in ('new', 'proposal_sent', 'in_progress', 'delivered', 'on_hold', 'canceled') then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if v_site is not null and (length(v_site) > 300) then raise exception 'software.invalid' using errcode = '23514'; end if;
  if v_wa not between 0 and 1000 or v_ig not between 0 and 1000 or v_ms not between 0 and 1000 or v_staff not between 0 and 100000
     or length(coalesce(v_other, '')) > 500 or length(coalesce(v_req, '')) > 4000 then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if v_owner is not null and not exists (
    select 1 from public.company_memberships m where m.company_id = v_company and m.user_id = v_owner and m.is_active
  ) and not exists (select 1 from public.profiles p where p.id = v_owner and p.is_super_admin) then
    raise exception 'software.invalid_owner' using errcode = '23514';
  end if;
  if v_contact is not null and not exists (select 1 from public.contacts c where c.id = v_contact) then
    raise exception 'software.invalid' using errcode = '23514';
  end if;

  if p_id is null then
    insert into public.software_projects (company_id, client_name, contact_id, website, staff_count, whatsapp_numbers, instagram_accounts, messenger_pages,
      other_channels, requirements, status, owner_id, created_by, updated_by)
    values (v_company, v_name, v_contact, v_site, v_staff, v_wa, v_ig, v_ms, v_other, v_req, v_status, v_owner, auth.uid(), auth.uid())
    returning id into v_id;
    foreach st in array array['proposal', 'documentation', 'design', 'development', 'testing', 'delivery'] loop
      insert into public.software_deliverables (project_id, company_id, stage, sort_order)
      values (v_id, v_company, st, array_position(array['proposal', 'documentation', 'design', 'development', 'testing', 'delivery'], st) * 100);
    end loop;
  else
    update public.software_projects set client_name = v_name, contact_id = v_contact, website = v_site, staff_count = v_staff, whatsapp_numbers = v_wa,
      instagram_accounts = v_ig, messenger_pages = v_ms, other_channels = v_other, requirements = v_req, status = v_status, owner_id = v_owner,
      updated_by = auth.uid()
    where id = p_id;
  end if;
  perform app.write_audit(v_company, case when p_id is null then 'software_project.created' else 'software_project.updated' end, 'software_project', v_id,
    jsonb_build_object('client', v_name, 'status', v_status));
  return v_id;
end $$;

-- Delete a project (company admins only). Returns its uploaded files so the server can remove them from Storage.
create or replace function public.delete_software_project(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_paths jsonb;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not (app.is_super_admin() or app.is_company_admin(p.company_id)) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(f.storage_path), '[]'::jsonb) into v_paths from public.software_files f where f.project_id = p_id and f.storage_path is not null;
  delete from public.software_projects where id = p_id;
  perform app.write_audit(p.company_id, 'software_project.deleted', 'software_project', p_id, jsonb_build_object('client', p.client_name));
  return v_paths;
end $$;

-- Mark a deliverable delivered / not delivered (with an optional note).
create or replace function public.set_software_deliverable(p_id uuid, p_delivered boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.software_deliverables;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into x from public.software_deliverables where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(x.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'software.invalid' using errcode = '23514'; end if;
  update public.software_deliverables set is_delivered = coalesce(p_delivered, false),
    delivered_at = case when coalesce(p_delivered, false) then coalesce(delivered_at, now()) else null end,
    delivered_by = case when coalesce(p_delivered, false) then coalesce(delivered_by, auth.uid()) else null end,
    note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_id;
  update public.software_projects set updated_by = auth.uid(), updated_at = now() where id = x.project_id;
  perform app.write_audit(x.company_id, case when coalesce(p_delivered, false) then 'software_deliverable.delivered' else 'software_deliverable.reopened' end,
    'software_deliverable', p_id, jsonb_build_object('project_id', x.project_id, 'stage', x.stage));
end $$;

create or replace function public.add_software_deliverable(p_project_id uuid, p_stage text, p_title text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_id uuid; v_title text := btrim(coalesce(p_title, ''));
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_project_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_stage not in ('proposal', 'documentation', 'design', 'development', 'testing', 'delivery') or length(v_title) < 1 or length(v_title) > 200 then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if (select count(*) from public.software_deliverables where project_id = p_project_id) >= 100 then raise exception 'software.too_many' using errcode = '23514'; end if;
  insert into public.software_deliverables (project_id, company_id, stage, title, sort_order)
  values (p_project_id, p.company_id, p_stage, v_title,
    coalesce((select max(sort_order) from public.software_deliverables where project_id = p_project_id and stage = p_stage), array_position(array['proposal', 'documentation', 'design', 'development', 'testing', 'delivery'], p_stage) * 100) + 1)
  returning id into v_id;
  perform app.write_audit(p.company_id, 'software_deliverable.added', 'software_deliverable', v_id, jsonb_build_object('project_id', p_project_id, 'stage', p_stage));
  return v_id;
end $$;

create or replace function public.delete_software_deliverable(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.software_deliverables;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into x from public.software_deliverables where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(x.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.software_deliverables where id = p_id;
  perform app.write_audit(x.company_id, 'software_deliverable.deleted', 'software_deliverable', p_id, jsonb_build_object('project_id', x.project_id, 'stage', x.stage));
end $$;

-- Attach a file (already uploaded under software/<company>/<project>/...) or a link to a project.
create or replace function public.add_software_file(
  p_project_id uuid, p_deliverable_id uuid, p_kind text, p_title text, p_storage_path text, p_url text, p_mime_type text, p_size bigint
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.software_projects; v_id uuid; v_title text := btrim(coalesce(p_title, ''));
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into p from public.software_projects where id = p_project_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(p.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if p_kind not in ('proposal', 'documentation', 'spec', 'other') or length(v_title) < 1 or length(v_title) > 200 then raise exception 'software.invalid' using errcode = '23514'; end if;
  if (p_storage_path is null) = (p_url is null) then raise exception 'software.invalid_file' using errcode = '23514'; end if;
  if p_storage_path is not null and (p_storage_path !~ ('^software/' || p.company_id || '/' || p.id || '/[A-Za-z0-9._-]+/[^/]{1,200}$') or coalesce(p_size, 0) <= 0) then
    raise exception 'software.invalid_file' using errcode = '23514';
  end if;
  if p_url is not null and (p_url !~ '^https?://[^\s]+$' or length(p_url) > 1000) then raise exception 'software.invalid_file' using errcode = '23514'; end if;
  if p_deliverable_id is not null and not exists (select 1 from public.software_deliverables x where x.id = p_deliverable_id and x.project_id = p_project_id) then
    raise exception 'software.invalid' using errcode = '23514';
  end if;
  if (select count(*) from public.software_files where project_id = p_project_id) >= 200 then raise exception 'software.too_many' using errcode = '23514'; end if;
  insert into public.software_files (project_id, company_id, deliverable_id, kind, title, storage_path, url, mime_type, size, created_by)
  values (p_project_id, p.company_id, p_deliverable_id, p_kind, v_title, p_storage_path, p_url, left(p_mime_type, 120), case when p_storage_path is null then null else p_size end, auth.uid())
  returning id into v_id;
  update public.software_projects set updated_by = auth.uid(), updated_at = now() where id = p_project_id;
  perform app.write_audit(p.company_id, 'software_file.added', 'software_file', v_id, jsonb_build_object('project_id', p_project_id, 'kind', p_kind));
  return v_id;
end $$;

-- Remove a file / link. Returns its Storage path (or null for a link) so the server can delete the object.
create or replace function public.delete_software_file(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare f public.software_files;
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  select * into f from public.software_files where id = p_id for update;
  if not found then raise exception 'software.not_found' using errcode = 'P0002'; end if;
  if not app.software_access(f.company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  delete from public.software_files where id = p_id;
  perform app.write_audit(f.company_id, 'software_file.deleted', 'software_file', p_id, jsonb_build_object('project_id', f.project_id, 'kind', f.kind));
  return f.storage_path;
end $$;

-- The owner (company admin) decides who may open the section.
create or replace function public.set_software_member(p_company_id uuid, p_user_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not (app.is_super_admin() or app.is_company_admin(p_company_id)) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if coalesce(p_enabled, false) then
    if not exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = p_user_id and m.is_active)
       and not exists (select 1 from public.profiles p where p.id = p_user_id and p.is_super_admin) then
      raise exception 'software.invalid_member' using errcode = '23514';
    end if;
    insert into public.software_members (company_id, user_id, granted_by) values (p_company_id, p_user_id, auth.uid()) on conflict do nothing;
  else
    delete from public.software_members where company_id = p_company_id and user_id = p_user_id;
  end if;
  perform app.write_audit(p_company_id, case when coalesce(p_enabled, false) then 'software_member.added' else 'software_member.removed' end, 'user', p_user_id, '{}'::jsonb);
end $$;

revoke all on function public.save_software_project(uuid, uuid, jsonb), public.delete_software_project(uuid), public.set_software_deliverable(uuid, boolean, text),
  public.add_software_deliverable(uuid, text, text), public.delete_software_deliverable(uuid),
  public.add_software_file(uuid, uuid, text, text, text, text, text, bigint), public.delete_software_file(uuid),
  public.set_software_member(uuid, uuid, boolean) from public, anon;
grant execute on function public.save_software_project(uuid, uuid, jsonb), public.delete_software_project(uuid), public.set_software_deliverable(uuid, boolean, text),
  public.add_software_deliverable(uuid, text, text), public.delete_software_deliverable(uuid),
  public.add_software_file(uuid, uuid, text, text, text, text, text, bigint), public.delete_software_file(uuid),
  public.set_software_member(uuid, uuid, boolean) to authenticated, service_role;
revoke all on function app.software_access(uuid) from public, anon;
grant execute on function app.software_access(uuid) to authenticated, service_role;
