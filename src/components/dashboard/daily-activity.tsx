import { createClient } from "@/server/supabase/server";
import { DailyActivityView, DayBar, type DailyProps, type DailyReport } from "@/components/dashboard/daily-activity-view";

/** Loads the admins' daily activity report; the rest of the page still works if it cannot be computed. */
export async function DailyActivity({ companyId, ...props }: DailyProps & { companyId: string }) {
  const supabase = await createClient();
  const [res, work, chats] = await Promise.all([
    supabase.rpc("report_daily_activity", { p_company_id: companyId, p_day: props.day }),
    supabase.rpc("report_whatsapp_work", { p_company_id: companyId, p_from: props.day, p_to: props.day }),
    supabase.rpc("report_whatsapp_work_chats", { p_company_id: companyId, p_from: props.day, p_to: props.day }),
  ]);
  if (res.error || !res.data) {
    console.warn("[dashboard] daily activity unavailable", { code: res.error?.code });
    return <div className="flex flex-col gap-3"><DayBar {...props} /><p className="text-sm text-destructive">{props.t.daily.unavailable}</p></div>;
  }
  // the WhatsApp work (chats by channel, new / follow-up, messages, chat list) comes from its own functions; if they fail the rest of the report still shows (zeros)
  const byUser = new Map((work.data ?? []).map((x) => [x.user_id, x]));
  const report = res.data as unknown as DailyReport;
  report.staff = report.staff.map((s) => ({ ...s, work: byUser.get(s.uid) ?? null }));
  report.work_chats = chats.data ?? [];
  return <DailyActivityView {...props} report={report} />;
}
