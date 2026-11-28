import { createClient } from "@/server/supabase/server";
import { DailyActivityView, DayBar, type DailyProps, type DailyReport } from "@/components/dashboard/daily-activity-view";

/** Loads the admins' daily activity report; the rest of the page still works if it cannot be computed. */
export async function DailyActivity({ companyId, ...props }: DailyProps & { companyId: string }) {
  const supabase = await createClient();
  const res = await supabase.rpc("report_daily_activity", { p_company_id: companyId, p_day: props.day });
  if (res.error || !res.data) {
    console.warn("[dashboard] daily activity unavailable", { code: res.error?.code });
    return <div className="flex flex-col gap-3"><DayBar {...props} /><p className="text-sm text-destructive">{props.t.daily.unavailable}</p></div>;
  }
  return <DailyActivityView {...props} report={res.data as unknown as DailyReport} />;
}
