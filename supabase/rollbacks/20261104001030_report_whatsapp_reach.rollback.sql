-- Rollback of 20261104001030_report_whatsapp_reach: the function goes away (it only read data; nothing else depends on it except the pages that call it).
drop function public.report_whatsapp_reach(uuid, date, date);
