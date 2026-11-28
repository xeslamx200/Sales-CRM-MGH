-- Rollback of 20261104001024_daily_activity: the report goes, the old touch_presence comes back, the two usage columns (and their data) are dropped.
drop function public.report_daily_activity(uuid, date);
create or replace function public.touch_presence(p_company_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_tz text;
begin
  if v_uid is null or not app.is_active_user() or not app.has_company_access(p_company_id) then raise exception 'auth.forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.company_memberships m where m.company_id = p_company_id and m.user_id = v_uid and m.is_active) then return; end if;
  select timezone into v_tz from public.companies where id = p_company_id;
  insert into public.user_presence_days as p (company_id, user_id, day, first_seen, last_seen)
  values (p_company_id, v_uid, (now() at time zone v_tz)::date, now(), now())
  on conflict (company_id, user_id, day) do update set last_seen = now()
  where p.last_seen < now() - interval '30 seconds';
end $$;
alter table public.user_presence_days drop column active_seconds, drop column sessions;
