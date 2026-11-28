import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/server/supabase/server";
import { formatCurrency, formatDuration, formatNumber } from "@/lib/format.ts";
import { fmt } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Dictionary, Locale } from "@/i18n";

type Money = Record<string, number | string>;
type Summary = Record<
  "new_chats" | "whatsapp_leads" | "other_leads" | "customers_wrote" | "customers_answered" | "customers_waiting" | "unassigned_wrote" | "inbound_messages"
  | "outbound_crm" | "outbound_phone" | "turns_answered_crm" | "turns_answered_phone" | "turns_unanswered" | "followups_due" | "followups_due_done"
  | "tasks_completed" | "tasks_overdue" | "status_changes" | "bookings", number>
  & { avg_reply_seconds: number | null; median_reply_seconds: number | null; bookings_amounts: Money; collected_confirmed: Money; collected_pending: Money };
type Staff = Record<
  "actions" | "new_chats" | "customers_wrote" | "customers_replied" | "customers_waiting" | "messages_sent" | "turns_answered" | "leads_received" | "leads_created"
  | "status_changes" | "interested" | "calls" | "other_activities" | "tasks_created" | "tasks_completed" | "tasks_overdue" | "bookings" | "payments", number>
  & {
    uid: string; name: string; role: string | null; first_seen: string | null; last_seen: string | null; active_seconds: number | null; sessions: number | null;
    first_action: string | null; last_action: string | null; avg_reply_seconds: number | null; median_reply_seconds: number | null;
    bookings_amounts: Money; collected_confirmed: Money; collected_pending: Money;
  };
type Waiting = { conversation_id: string; customer: string; last_at: string; owner: string | null };
type Event = {
  user_id: string; ts: string; kind: string; lead_id: string | null; booking_id: string | null; conversation_id: string | null; contact_id: string | null; customer: string | null;
  meta: { count?: number; from?: string; to?: string; type?: string; note?: string | null; title?: string; amount?: number; currency?: string; reason?: string };
};
type Report = { summary: Summary; staff: Staff[]; waiting: Waiting[]; timeline: Event[] };

const card = "rounded-2xl bg-card shadow-sm ring-1 ring-foreground/5";

function shift(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
}

function Stat({ label, value, tone, hint }: { label: string; value: React.ReactNode; tone?: "warn" | "good"; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border bg-background px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("ltr-nums text-lg font-semibold leading-tight", tone === "warn" && "text-amber-800", tone === "good" && "text-emerald-700")}>{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** Everything that happened in the company on one day, for its admins (public.report_daily_activity; nothing is recomputed here). */
export async function DailyActivity({ companyId, day, today, tz, t, locale }: { companyId: string; day: string; today: string; tz: string; t: Dictionary; locale: Locale }) {
  const d = t.daily;
  const supabase = await createClient();
  const res = await supabase.rpc("report_daily_activity", { p_company_id: companyId, p_day: day });
  const n = (v: number) => formatNumber(v, locale);
  const dur = (v: number | null) => formatDuration(v, locale);
  const time = (v: string | null | undefined) => (v ? new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(v)) : "—");
  const money = (j: Money) => {
    const e = Object.entries(j ?? {});
    return e.length === 0 ? "—" : e.map(([cur, amt]) => <span key={cur} className="block whitespace-nowrap">{formatCurrency(Number(amt), cur, locale)}</span>);
  };
  const dayLabel = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${day}T12:00:00Z`));

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold">{d.title}</h2>
        <p className="text-sm text-muted-foreground">{dayLabel}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button asChild variant="outline" size="icon-sm" aria-label={d.prevDay}><Link href={`/?day=${shift(day, -1)}`} scroll={false}><ChevronRight className="ltr:rotate-180" /></Link></Button>
        <form action="/" className="flex items-center gap-1">
          <input type="date" name="day" defaultValue={day} max={today} key={day} aria-label={d.pickDay} className="h-8 rounded-md border bg-background px-2 text-sm" />
          <Button type="submit" size="sm" variant="outline">{d.show}</Button>
        </form>
        {day < today && <Button asChild variant="outline" size="icon-sm" aria-label={d.nextDay}><Link href={`/?day=${shift(day, 1)}`} scroll={false}><ChevronLeft className="ltr:rotate-180" /></Link></Button>}
        {day !== today && <Button asChild size="sm" variant="ghost"><Link href="/" scroll={false}>{d.today}</Link></Button>}
      </div>
    </div>
  );
  // the rest of the dashboard still loads if this report cannot be computed
  if (res.error || !res.data) {
    console.warn("[dashboard] daily activity unavailable", { code: res.error?.code });
    return <section className={cn(card, "flex flex-col gap-3 p-4")}>{header}<p className="text-sm text-destructive">{d.unavailable}</p></section>;
  }
  const r = res.data as unknown as Report;
  const s = r.summary;
  const byUser = new Map<string, Event[]>();
  for (const e of r.timeline) byUser.set(e.user_id, [...(byUser.get(e.user_id) ?? []), e]);
  const labels = d.events as Record<string, string>;
  const leadStatus = t.enums.leadStatus as Record<string, string>;
  const activity = t.enums.activityType as Record<string, string>;

  const describe = (e: Event) => {
    if (e.kind === "messages") return fmt(d.sentMessages, { count: n(e.meta.count ?? 0) });
    if (e.kind === "lead_status") return `${d.leadStatusChanged}: ${leadStatus[e.meta.from ?? ""] ?? e.meta.from} → ${leadStatus[e.meta.to ?? ""] ?? e.meta.to}`;
    if (e.kind === "activity") return `${activity[e.meta.type ?? ""] ?? e.meta.type}${e.meta.note ? `: ${e.meta.note}` : ""}`;
    const base = labels[e.kind.replaceAll(".", "_")] ?? e.kind;
    const extra = [e.meta.title, e.meta.amount != null && e.meta.currency ? formatCurrency(Number(e.meta.amount), e.meta.currency, locale) : null, e.meta.reason].filter(Boolean).join(" · ");
    return extra ? `${base}: ${extra}` : base;
  };
  const href = (e: Event) => (e.booking_id ? `/bookings/${e.booking_id}` : e.lead_id ? `/leads/${e.lead_id}` : e.conversation_id ? `/inbox?c=${e.conversation_id}` : e.contact_id ? `/contacts/${e.contact_id}` : null);

  return (
    <section className={cn(card, "flex flex-col gap-4 p-4")} data-testid="daily-activity">
      {header}

      <div>
        <h3 className="mb-2 text-sm font-semibold">{d.whatsapp}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label={d.newChats} value={n(s.new_chats)} />
          <Stat label={d.whatsappLeads} value={n(s.whatsapp_leads)} tone="good" hint={s.other_leads > 0 ? fmt(d.otherLeads, { count: n(s.other_leads) }) : undefined} />
          <Stat label={d.customersWrote} value={n(s.customers_wrote)} hint={s.unassigned_wrote > 0 ? fmt(d.unassigned, { count: n(s.unassigned_wrote) }) : undefined} />
          <Stat label={d.customersAnswered} value={n(s.customers_answered)} tone="good" />
          <Stat label={d.customersWaiting} value={n(s.customers_waiting)} tone={s.customers_waiting > 0 ? "warn" : undefined} />
          <Stat label={d.avgReply} value={dur(s.avg_reply_seconds)} hint={`${d.medianReply}: ${dur(s.median_reply_seconds)}`} />
          <Stat label={d.messagesIn} value={n(s.inbound_messages)} />
          <Stat label={d.messagesOut} value={n(s.outbound_crm + s.outbound_phone)} hint={fmt(d.outSplit, { crm: n(s.outbound_crm), phone: n(s.outbound_phone) })} />
        </div>
        {s.outbound_phone > 0 && <p className="mt-2 rounded-md bg-warning/10 px-3 py-2 text-xs">{d.phoneNote}</p>}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">{d.salesAndFollowUp}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label={d.followupsDue} value={`${n(s.followups_due_done)} / ${n(s.followups_due)}`} hint={d.followupsHint} />
          <Stat label={d.tasksCompleted} value={n(s.tasks_completed)} />
          <Stat label={d.tasksOverdue} value={n(s.tasks_overdue)} tone={s.tasks_overdue > 0 ? "warn" : undefined} />
          <Stat label={d.statusChanges} value={n(s.status_changes)} />
          <Stat label={d.bookings} value={n(s.bookings)} />
          <Stat label={d.bookingsValue} value={money(s.bookings_amounts)} />
          <Stat label={d.collectedConfirmed} value={money(s.collected_confirmed)} tone="good" />
          <Stat label={d.collectedPending} value={money(s.collected_pending)} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{d.staff}</h3>
        <p className="text-xs text-muted-foreground">{d.staffHint}</p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>{[d.employee, d.firstSeen, d.lastSeen, d.activeTime, d.sessions, d.customersWrote, d.customersReplied, d.customersWaiting, d.avgReply, d.actions, d.collected].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y">
              {r.staff.map((p) => (
                <tr key={p.uid}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium"><a href={`#emp-${p.uid}`} className="hover:text-primary hover:underline">{p.name}</a></td>
                  <td className="ltr-nums whitespace-nowrap px-3 py-2">{time(p.first_seen)}</td>
                  <td className="ltr-nums whitespace-nowrap px-3 py-2">{time(p.last_seen)}</td>
                  <td className="ltr-nums whitespace-nowrap px-3 py-2">{p.first_seen ? dur(p.active_seconds) : "—"}</td>
                  <td className="ltr-nums px-3 py-2">{p.sessions == null ? "—" : n(p.sessions)}</td>
                  <td className="ltr-nums px-3 py-2">{n(p.customers_wrote)}</td>
                  <td className="ltr-nums px-3 py-2">{n(p.customers_replied)}</td>
                  <td className={cn("ltr-nums px-3 py-2", p.customers_waiting > 0 && "font-semibold text-amber-800")}>{n(p.customers_waiting)}</td>
                  <td className="ltr-nums whitespace-nowrap px-3 py-2">{dur(p.avg_reply_seconds)}</td>
                  <td className="ltr-nums px-3 py-2">{n(p.actions)}</td>
                  <td className="ltr-nums px-3 py-2">{money(p.collected_confirmed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {r.staff.map((p) => {
          const events = byUser.get(p.uid) ?? [];
          return (
            <details key={p.uid} id={`emp-${p.uid}`} className="rounded-xl border bg-background">
              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <span className="font-semibold">{p.name}{p.role && <span className="ms-2 text-xs font-normal text-muted-foreground">{(t.enums.role as Record<string, string>)[p.role] ?? p.role}</span>}</span>
                <span className="text-xs text-muted-foreground">{p.actions === 0 && !p.first_seen ? d.noActivity : fmt(d.summaryLine, { actions: n(p.actions), from: time(p.first_seen ?? p.first_action), to: time(p.last_seen ?? p.last_action) })}</span>
              </summary>
              <div className="flex flex-col gap-3 border-t p-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  <Stat label={d.firstSeen} value={time(p.first_seen)} />
                  <Stat label={d.lastSeen} value={time(p.last_seen)} />
                  <Stat label={d.activeTime} value={p.first_seen ? dur(p.active_seconds) : "—"} hint={p.sessions == null ? undefined : `${d.sessions}: ${n(p.sessions)}`} />
                  <Stat label={d.firstLastAction} value={`${time(p.first_action)} – ${time(p.last_action)}`} />
                  <Stat label={d.newChatsOwned} value={n(p.new_chats)} />
                  <Stat label={d.customersWrote} value={n(p.customers_wrote)} />
                  <Stat label={d.customersReplied} value={n(p.customers_replied)} tone="good" />
                  <Stat label={d.customersWaiting} value={n(p.customers_waiting)} tone={p.customers_waiting > 0 ? "warn" : undefined} />
                  <Stat label={d.messagesSent} value={n(p.messages_sent)} />
                  <Stat label={d.avgReply} value={dur(p.avg_reply_seconds)} hint={`${d.medianReply}: ${dur(p.median_reply_seconds)}`} />
                  <Stat label={d.leadsReceived} value={n(p.leads_received)} hint={p.leads_created > 0 ? fmt(d.leadsCreated, { count: n(p.leads_created) }) : undefined} />
                  <Stat label={d.statusChanges} value={n(p.status_changes)} hint={p.interested > 0 ? fmt(d.interested, { count: n(p.interested) }) : undefined} />
                  <Stat label={d.calls} value={n(p.calls)} hint={p.other_activities > 0 ? fmt(d.otherActivities, { count: n(p.other_activities) }) : undefined} />
                  <Stat label={d.tasksDone} value={n(p.tasks_completed)} hint={fmt(d.tasksCreated, { count: n(p.tasks_created) })} />
                  <Stat label={d.tasksOverdue} value={n(p.tasks_overdue)} tone={p.tasks_overdue > 0 ? "warn" : undefined} />
                  <Stat label={d.bookings} value={n(p.bookings)} hint={undefined} />
                  <Stat label={d.bookingsValue} value={money(p.bookings_amounts)} />
                  <Stat label={d.collectedConfirmed} value={money(p.collected_confirmed)} tone="good" />
                  <Stat label={d.collectedPending} value={money(p.collected_pending)} />
                </div>
                <h4 className="text-sm font-semibold">{d.timeline}</h4>
                {events.length === 0 ? <p className="text-sm text-muted-foreground">{d.noEvents}</p> : (
                  <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border text-sm">
                    {events.map((e, i) => {
                      const link = href(e);
                      return (
                        <li key={`${e.ts}-${i}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2">
                          <span className="ltr-nums w-20 shrink-0 text-xs text-muted-foreground">{time(e.ts)}</span>
                          <span dir="auto" className="min-w-0 flex-1">{describe(e)}</span>
                          {link ? <Link href={link} className="text-xs text-primary hover:underline">{e.customer ?? d.open}</Link> : e.customer && <span className="text-xs text-muted-foreground">{e.customer}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </details>
          );
        })}
      </div>

      <details className="rounded-xl border bg-background">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold">{d.waitingList} <span className="ltr-nums text-muted-foreground">({n(r.waiting.length)})</span></summary>
        {r.waiting.length === 0 ? <p className="border-t p-3 text-sm text-muted-foreground">{d.noWaiting}</p> : (
          <ul className="max-h-96 divide-y overflow-y-auto border-t text-sm">
            {r.waiting.map((w) => (
              <li key={w.conversation_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <Link href={`/inbox?c=${w.conversation_id}`} className="font-medium hover:text-primary hover:underline">{w.customer}</Link>
                <span className="text-xs text-muted-foreground">{d.owner}: {w.owner ?? d.noOwner} · {d.lastMessageAt} <span className="ltr-nums">{time(w.last_at)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </details>
      <p className="text-xs text-muted-foreground">{d.definitions}</p>
    </section>
  );
}
