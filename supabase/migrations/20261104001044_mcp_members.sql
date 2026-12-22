-- 20261104001044 - Claude connector: people the owner lets in besides the managers.
-- The connector serves company admins and sales managers (without a custom role). A company admin can also list other members by hand here;
-- a listed person reaches, through Claude, exactly what they reach in the CRM itself (the connector runs every query with their own token,
-- so row security decides), and Claude still never sends WhatsApp messages.
-- Additive: one table and one function. Rollback: supabase/rollbacks/20261104001044_mcp_members.rollback.sql
create table public.mcp_members (
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
alter table public.mcp_members enable row level security;
revoke all on public.mcp_members from public, anon, authenticated;
grant select on public.mcp_members to authenticated;
grant all on public.mcp_members to service_role;
create policy mcp_members_select on public.mcp_members for select to authenticated
  using (user_id = auth.uid() or app.is_company_admin(company_id));

create or replace function public.set_mcp_member(p_company_id uuid, p_user_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_active_user() then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not (app.is_super_admin() or app.is_company_admin(p_company_id)) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if coalesce(p_enabled, false) then
    if not exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = p_user_id and m.is_active) then
      raise exception 'software.invalid_member' using errcode = '23514';
    end if;
    insert into public.mcp_members (company_id, user_id, granted_by) values (p_company_id, p_user_id, auth.uid()) on conflict do nothing;
  else
    delete from public.mcp_members where company_id = p_company_id and user_id = p_user_id;
  end if;
  perform app.write_audit(p_company_id, case when coalesce(p_enabled, false) then 'mcp_member.added' else 'mcp_member.removed' end, 'user', p_user_id, '{}'::jsonb);
end $$;
revoke all on function public.set_mcp_member(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_mcp_member(uuid, uuid, boolean) to authenticated, service_role;
