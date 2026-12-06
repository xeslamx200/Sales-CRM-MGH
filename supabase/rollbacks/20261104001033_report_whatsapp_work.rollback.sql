-- Rollback of 20261104001033_report_whatsapp_work: the three read-only functions go away (nothing depends on them but the pages that call them).
drop function public.report_whatsapp_work_chats(uuid, date, date);
drop function public.report_whatsapp_work(uuid, date, date);
drop function app.whatsapp_work_rows(uuid, date, date);
