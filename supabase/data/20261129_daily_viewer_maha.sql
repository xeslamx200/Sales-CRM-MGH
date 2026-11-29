-- Data: Maha (sales manager of MGH and NAHJ) may read the day activity report of both companies. Owner's request, 29 Nov 2026.
-- Guarded: exactly her two active sales_manager memberships, otherwise nothing is written. Re-running changes nothing.
-- Undo: delete from public.daily_report_viewers where user_id = '170d98ef-47e8-46fa-828a-e89eafb8c150';
do $$
declare v_user constant uuid := '170d98ef-47e8-46fa-828a-e89eafb8c150'; v_n int;
begin
  select count(*) into v_n from public.company_memberships m join public.companies c on c.id = m.company_id
  where m.user_id = v_user and m.is_active and m.role = 'sales_manager' and c.slug in ('mgh', 'nahj');
  if v_n <> 2 then raise exception 'expected 2 sales_manager memberships, found %', v_n; end if;
  insert into public.daily_report_viewers (company_id, user_id)
  select m.company_id, m.user_id from public.company_memberships m join public.companies c on c.id = m.company_id
  where m.user_id = v_user and m.is_active and c.slug in ('mgh', 'nahj')
  on conflict do nothing;
end $$;
select c.slug, p.full_name from public.daily_report_viewers v join public.companies c on c.id = v.company_id join public.profiles p on p.id = v.user_id order by 1;
