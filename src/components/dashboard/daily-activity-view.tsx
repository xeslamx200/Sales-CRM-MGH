import Link from "next/link";
import { CalendarCheck, ChevronDown, ChevronLeft, ChevronRight, Clock, FileDown, MessageCircle, Sparkles, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDuration, formatNumber } from "@/lib/format.ts";
import { fmt } from "@/i18n";
import { asCallOutcome, type CallOutcome } from "@/lib/calls.ts";
import type { CallLogRow } from "@/server/data/call-log";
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
    work?: Work | null;
    first_action: string | null; last_action: string | null; avg_reply_seconds: number | null; median_reply_seconds: number | null;
    bookings_amounts: Money; collected_confirmed: Money; collected_pending: Money;
  };
type Work = Record<"chats" | "new_chats" | "follow_ups" | "crm_only" | "phone_only" | "both_ways" | "new_crm_only" | "new_phone_only" | "new_both" | "fu_crm_only" | "fu_phone_only" | "fu_both"
  | "msgs_crm" | "msgs_phone" | "customer_msgs", number> & { first_at: string | null; last_at: string | null };
type WorkChat = { user_id: string; conversation_id: string; customer: string; is_new: boolean; msgs_crm: number; msgs_phone: number; customer_msgs: number; first_at: string | null; last_at: string | null };
type Waiting = { conversation_id: string; customer: string; last_at: string; owner: string | null };
type Event = {
  user_id: string; ts: string; kind: string; lead_id: string | null; booking_id: string | null; conversation_id: string | null; contact_id: string | null; customer: string | null;
  meta: { count?: number; from?: string; to?: string; type?: string; note?: string | null; title?: string; amount?: number; currency?: string; reason?: string };
};
export type DailyReport = { summary: Summary; staff: Staff[]; waiting: Waiting[]; timeline: Event[]; work_chats?: WorkChat[] };

export type DailyProps = { day: string; today: string; tz: string; now: string; t: Dictionary; locale: Locale };
/** What the staff cards add to the daily report: the calls with their notes and each person's shift of the day. */
export type DailyExtras = {
  calls: CallLogRow[];
  shift: Record<string, { working: boolean; starts: string; ends: string; inShift: number; outShift: number }>;
  /** people who have a shift at all */
  hasShift: string[];
};

const panel = "rounded-2xl bg-card shadow-[0_1px_2px_rgba(11,31,68,0.06),0_4px_16px_rgba(11,31,68,0.04)] ring-1 ring-foreground/5";
const FIRST_WAITING = 8;
const FIRST_CALLS = 4;
const OUTCOME_TONE: Record<CallOutcome, string> = {
  interested: "border-emerald-200 bg-emerald-50 text-emerald-800",
  answered: "border-sky-200 bg-sky-50 text-sky-800",
  call_back: "border-sky-200 bg-sky-50 text-sky-800",
  no_answer: "border-border bg-muted text-muted-foreground",
  busy: "border-border bg-muted text-muted-foreground",
  wrong_number: "border-border bg-muted text-muted-foreground",
};

function shift(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
}

/** The day being shown, with the previous / next day and a date picker. */
export function DayBar({ day, today, t, locale }: DailyProps) {
  const d = t.daily;
  const dayLabel = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${day}T12:00:00Z`));
  return (
    <div className={cn(panel, "flex flex-wrap items-center justify-between gap-3 px-4 py-3")}>
      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="icon-sm" aria-label={d.prevDay}><Link href={`/?day=${shift(day, -1)}`} scroll={false}><ChevronRight className="ltr:rotate-180" /></Link></Button>
        <div className="min-w-44 text-center">
          <p className="font-semibold">{dayLabel}</p>
          {day === today && <p className="text-xs font-medium text-emerald-700">{d.today}</p>}
        </div>
        {day < today
          ? <Button asChild variant="outline" size="icon-sm" aria-label={d.nextDay}><Link href={`/?day=${shift(day, 1)}`} scroll={false}><ChevronLeft className="ltr:rotate-180" /></Link></Button>
          : <Button variant="outline" size="icon-sm" disabled aria-label={d.nextDay}><ChevronLeft className="ltr:rotate-180" /></Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {day !== today && <Button asChild size="sm" variant="ghost"><Link href="/" scroll={false}>{d.today}</Link></Button>}
        <form action="/" className="flex items-center gap-1">
          <input type="date" name="day" defaultValue={day} max={today} key={day} aria-label={d.pickDay} className="h-8 rounded-md border bg-background px-2 text-sm" />
          <Button type="submit" size="sm" variant="outline">{d.show}</Button>
        </form>
      </div>
    </div>
  );
}

function Kpi({ icon: Icon, chip, label, value, children }: { icon: React.ComponentType<{ className?: string }>; chip: string; label: string; value: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className={cn(panel, "flex flex-col gap-2 p-4")}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{label}</p>
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", chip)}><Icon className="size-4" /></span>
      </div>
      <div className="ltr-nums text-3xl font-semibold leading-none tracking-tight">{value}</div>
      <div className="mt-auto flex flex-col gap-1.5 text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

function Split({ parts, label }: { parts: { value: number; className: string }[]; label: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={label}>
      {total > 0 && parts.map((p, i) => (p.value > 0 ? <div key={i} className={cn("h-full", p.className)} style={{ width: `${(p.value / total) * 100}%` }} /> : null))}
    </div>
  );
}

function Fact({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "warn" | "good" }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("ltr-nums text-end font-semibold", tone === "warn" && "text-amber-800", tone === "good" && "text-emerald-700")}>{value}</dd>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "warn" | "good" }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-background px-2.5 py-2">
      <span className="text-[11px] leading-tight text-muted-foreground">{label}</span>
      <span className={cn("ltr-nums text-lg font-semibold leading-none", tone === "warn" && "text-amber-800", tone === "good" && "text-emerald-700")}>{value}</span>
      {sub && <span className="text-[11px] leading-tight text-muted-foreground">{sub}</span>}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2">
      <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{title}</h4>
      <dl className="divide-y text-sm">{children}</dl>
    </div>
  );
}

/** Everything that happened in the company on one day (public.report_daily_activity; nothing is recomputed here). */
export function DailyActivityView({ report: r, extras, ...props }: DailyProps & { report: DailyReport; extras?: DailyExtras }) {
  const { day, today, tz, now, t, locale } = props;
  const d = t.daily;
  const s = r.summary;
  const n = (v: number) => formatNumber(v, locale);
  // times and durations carry Arabic letters: isolated in the language's own direction, or the left-to-right figures around them scramble the order
  const bidi = (text: string) => <bdi dir={locale === "ar" ? "rtl" : "ltr"}>{text}</bdi>;
  const dur = (v: number | null) => bidi(formatDuration(v, locale));
  const time = (v: string | null | undefined) => bidi(v ? new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(v)) : "—");
  const money = (j: Money) => {
    const e = Object.entries(j ?? {});
    return e.length === 0 ? "—" : e.map(([cur, amt]) => <span key={cur} className="block whitespace-nowrap">{wholeMoney(Number(amt), cur)}</span>);
  };
  // whole amounts without ".00" ("9,500 ج.م." not "9,500.00"), which made thousands read like "9.5"
  const wholeMoney = (amt: number, cur: string) => Number.isInteger(amt)
    ? new Intl.NumberFormat(locale === "ar" ? "ar-u-nu-latn" : "en-u-nu-latn", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(amt)
    : formatCurrency(amt, cur, locale);
  const hasMoney = (j: Money) => Object.keys(j ?? {}).length > 0;
  const chatsBy = new Map<string, WorkChat[]>();
  for (const c of r.work_chats ?? []) chatsBy.set(c.user_id, [...(chatsBy.get(c.user_id) ?? []), c]);
  // "system" = only CRM messages, "phone" = only phone messages, "both" = the employee used both in that chat
  const split = (sys: number, phone: number, both: number) => (
    <>{d.channelSystem} <b className="ltr-nums text-foreground">{n(sys)}</b> · {d.channelPhone} <b className="ltr-nums text-foreground">{n(phone)}</b> · {d.channelBoth} <b className="ltr-nums text-foreground">{n(both)}</b></>
  );
  const callsBy = new Map<string, CallLogRow[]>();
  for (const c of extras?.calls ?? []) callsBy.set(c.actorId, [...(callsBy.get(c.actorId) ?? []), c]);
  const byUser = new Map<string, Event[]>();
  for (const e of r.timeline) byUser.set(e.user_id, [...(byUser.get(e.user_id) ?? []), e]);
  const labels = d.events as Record<string, string>;
  const leadStatus = t.enums.leadStatus as Record<string, string>;
  const activity = t.enums.activityType as Record<string, string>;
  const roles = t.enums.role as Record<string, string>;

  const describe = (e: Event) => {
    if (e.kind === "messages") return fmt(d.sentMessages, { count: n(e.meta.count ?? 0) });
    if (e.kind === "lead_status") return `${d.leadStatusChanged}: ${leadStatus[e.meta.from ?? ""] ?? e.meta.from} → ${leadStatus[e.meta.to ?? ""] ?? e.meta.to}`;
    if (e.kind === "activity") return `${activity[e.meta.type ?? ""] ?? e.meta.type}${e.meta.note ? `: ${e.meta.note}` : ""}`;
    const base = labels[e.kind.replaceAll(".", "_")] ?? e.kind;
    const extra = [e.meta.title, e.meta.amount != null && e.meta.currency ? formatCurrency(Number(e.meta.amount), e.meta.currency, locale) : null, e.meta.reason].filter(Boolean).join(" · ");
    return extra ? `${base}: ${extra}` : base;
  };
  const href = (e: Event) => (e.booking_id ? `/bookings/${e.booking_id}` : e.lead_id ? `/leads/${e.lead_id}` : e.conversation_id ? `/inbox?c=${e.conversation_id}` : e.contact_id ? `/contacts/${e.contact_id}` : null);

  // who did anything (used the CRM, recorded something, or has customers who wrote), the busiest first; everybody else in one line
  const active = r.staff.filter((p) => p.first_seen || p.actions > 0 || p.calls > 0 || p.customers_wrote > 0 || p.bookings > 0 || p.payments > 0 || (p.work?.chats ?? 0) > 0);
  const idle = r.staff.filter((p) => !active.includes(p));
  const online = (p: Staff) => day === today && !!p.last_seen && Date.parse(now) - Date.parse(p.last_seen) < 3 * 60_000;
  const waitingRow = (w: Waiting) => (
    <li key={w.conversation_id} className="flex items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0">
        <Link href={`/inbox?c=${w.conversation_id}`} className="block truncate font-medium hover:text-primary hover:underline" dir="auto">{w.customer}</Link>
        <p className="truncate text-xs text-muted-foreground">{w.owner ?? d.noOwner}</p>
      </div>
      <span className="ltr-nums shrink-0 text-xs text-muted-foreground">{time(w.last_at)}</span>
    </li>
  );

  return (
    <div className="flex flex-col gap-4" data-testid="daily-activity">
      <DayBar {...props} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={MessageCircle} chip="bg-primary/10 text-primary" label={d.customersWrote} value={n(s.customers_wrote)}>
          <Split label={`${d.customersAnswered} ${s.customers_answered}, ${d.customersWaiting} ${s.customers_waiting}`} parts={[{ value: s.customers_answered, className: "bg-success" }, { value: s.customers_waiting, className: "bg-warning" }]} />
          <div className="flex flex-wrap justify-between gap-2">
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-success" />{d.customersAnswered} <b className="ltr-nums text-foreground">{n(s.customers_answered)}</b></span>
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-warning" />{d.customersWaiting} <b className="ltr-nums text-foreground">{n(s.customers_waiting)}</b></span>
          </div>
        </Kpi>
        <Kpi icon={Clock} chip="bg-accent text-[color:var(--brand-gold-ink)]" label={d.avgReply} value={dur(s.avg_reply_seconds)}>
          <span>{d.medianReply}: <b className="ltr-nums text-foreground">{dur(s.median_reply_seconds)}</b></span>
        </Kpi>
        <Kpi icon={Sparkles} chip="bg-[#e8f6ec] text-emerald-700" label={d.whatsappLeads} value={n(s.whatsapp_leads)}>
          <span>{d.newChats}: <b className="ltr-nums text-foreground">{n(s.new_chats)}</b></span>
          {s.other_leads > 0 && <span>{fmt(d.otherLeads, { count: n(s.other_leads) })}</span>}
        </Kpi>
        <Kpi icon={Wallet} chip="bg-[#e8f6ec] text-emerald-700" label={d.collectedConfirmed} value={<span className="text-2xl">{money(s.collected_confirmed)}</span>}>
          {hasMoney(s.collected_pending) && <div className="flex justify-between gap-2"><span>{d.collectedPending}</span><b className="ltr-nums text-end text-foreground">{money(s.collected_pending)}</b></div>}
          <div className="flex justify-between gap-2"><span className="flex items-center gap-1"><CalendarCheck className="size-3.5" />{d.bookings} <b className="ltr-nums text-foreground">{n(s.bookings)}</b></span><b className="ltr-nums text-end text-foreground">{hasMoney(s.bookings_amounts) ? money(s.bookings_amounts) : null}</b></div>
        </Kpi>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className={cn(panel, "p-4")}>
          <h3 className="mb-1 text-sm font-semibold">{d.messages}</h3>
          <dl className="divide-y text-sm">
            <Fact label={d.messagesIn} value={n(s.inbound_messages)} />
            <Fact label={d.sentFromCrm} value={n(s.outbound_crm)} />
            <Fact label={d.sentFromPhone} value={n(s.outbound_phone)} />
            {s.unassigned_wrote > 0 && <Fact label={d.unassignedLabel} value={n(s.unassigned_wrote)} tone="warn" />}
          </dl>
          {s.outbound_phone > 0 && <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-xs">{d.phoneNote}</p>}
        </div>
        <div className={cn(panel, "p-4")}>
          <h3 className="mb-1 text-sm font-semibold">{d.salesAndFollowUp}</h3>
          <dl className="divide-y text-sm">
            <Fact label={d.followupsDue} value={`${n(s.followups_due_done)} / ${n(s.followups_due)}`} />
            <Fact label={d.tasksCompleted} value={n(s.tasks_completed)} />
            <Fact label={d.tasksOverdue} value={n(s.tasks_overdue)} tone={s.tasks_overdue > 0 ? "warn" : undefined} />
            <Fact label={d.statusChanges} value={n(s.status_changes)} />
          </dl>
        </div>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-w-0 flex-col gap-3" aria-label={d.staff}>
          <h3 className="text-base font-semibold">{d.staff} <span className="ltr-nums text-sm font-normal text-muted-foreground">({n(active.length)} / {n(r.staff.length)})</span></h3>
          {active.length === 0 && <p className={cn(panel, "p-4 text-sm text-muted-foreground")}>{d.nobodyActive}</p>}
          <div className="grid items-start gap-3 lg:grid-cols-2">
            {active.map((p) => {
              const events = byUser.get(p.uid) ?? [];
              const w = p.work;
              const mine = chatsBy.get(p.uid) ?? [];
              const calls = callsBy.get(p.uid) ?? [];
              const sh = extras?.shift[p.uid];
              const hasShift = extras?.hasShift.includes(p.uid) ?? false;
              const callRow = (c: CallLogRow) => {
                const o = asCallOutcome(c.outcome);
                return (
                  <li key={c.id} className="flex flex-col gap-1 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="ltr-nums text-xs text-muted-foreground">{time(c.occurredAt)}</span>
                      <span className="font-medium" dir="auto">{c.contactName ?? "—"}</span>
                      {c.phone && <bdi dir="ltr" className="text-[11px] text-muted-foreground">{c.phone}</bdi>}
                      <span className={cn("ms-auto rounded-full border px-2 py-0.5 text-[11px] font-medium", o ? OUTCOME_TONE[o] : "border-border")}>{o ? t.calls.outcomes[o] : (c.outcome ?? "—")}</span>
                    </div>
                    {c.note && <p className="whitespace-pre-wrap rounded-md bg-muted/50 px-2 py-1 text-xs leading-relaxed" dir="auto">{c.note}</p>}
                  </li>
                );
              };
              return (
                <article key={p.uid} id={`emp-${p.uid}`} className={cn(panel, "flex flex-col gap-3 overflow-hidden")} aria-label={p.name}>
                  <header className="bg-sidebar px-4 py-3 text-sidebar-foreground">
                    <div className="flex items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand/20 font-semibold text-white" aria-hidden="true">{p.name.trim().slice(0, 1)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-white">{p.name}</p>
                        <p className="text-xs text-sidebar-foreground/75">{p.role ? roles[p.role] ?? p.role : ""}</p>
                      </div>
                      <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium", online(p) ? "bg-emerald-500/20 text-emerald-200" : p.first_seen ? "bg-white/10 text-white" : "bg-white/5 text-sidebar-foreground/70")}>
                        {online(p) ? d.onlineNow : p.first_seen ? d.usedSystem : d.notSignedIn}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sidebar-foreground/80">
                      <span>
                        {t.shifts.shift}: {!hasShift ? t.shifts.noShiftSet : sh && !sh.working ? t.shifts.dayOff : sh ? <bdi dir="ltr">{sh.starts}–{sh.ends}</bdi> : "—"}
                        {sh && sh.inShift + sh.outShift > 0 && <> · {t.shifts.inShift} <b className="ltr-nums text-white">{n(sh.inShift)}</b> · {t.shifts.outShift} <b className={cn("ltr-nums", sh.outShift > 0 ? "text-amber-300" : "text-white")}>{n(sh.outShift)}</b></>}
                      </span>
                      <a href={`/daily-report?user=${p.uid}&period=custom&from=${day}&to=${day}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 font-medium text-white hover:bg-white/20">
                        <FileDown className="size-3.5" />{d.printReport}
                      </a>
                    </div>
                  </header>

                  <div className="flex flex-col gap-3 px-4 pb-4">
                    <div className="grid grid-cols-4 gap-2 rounded-xl bg-muted/40 px-3 py-2 text-center">
                      <div><p className="text-[11px] text-muted-foreground">{d.firstSeen}</p><p className="ltr-nums text-sm font-semibold">{time(p.first_seen)}</p></div>
                      <div><p className="text-[11px] text-muted-foreground">{d.lastSeen}</p><p className="ltr-nums text-sm font-semibold">{time(p.last_seen)}</p></div>
                      <div><p className="text-[11px] text-muted-foreground">{d.activeTime}</p><p className="ltr-nums text-sm font-semibold">{p.first_seen ? dur(p.active_seconds) : "—"}</p></div>
                      <div><p className="text-[11px] text-muted-foreground">{d.sessions}</p><p className="ltr-nums text-sm font-semibold">{p.sessions == null ? "—" : n(p.sessions)}</p></div>
                    </div>

                    <div>
                      <h4 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><span className="h-3 w-1 rounded-full bg-brand" />{d.dayNumbers}</h4>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <Tile label={d.calls} value={n(p.calls)} />
                        <Tile label={d.customersWrote} value={n(p.customers_wrote)} />
                        <Tile label={d.customersReplied} value={n(p.customers_replied)} tone={p.customers_replied > 0 ? "good" : undefined} />
                        <Tile label={d.customersWaiting} value={n(p.customers_waiting)} tone={p.customers_waiting > 0 ? "warn" : undefined} />
                        <Tile label={d.replySpeed} value={dur(p.avg_reply_seconds)} sub={<>{d.medianReply}: {dur(p.median_reply_seconds)}</>} />
                        <Tile label={d.messagesSent} value={n((w?.msgs_crm ?? 0) + (w?.msgs_phone ?? 0))}
                          sub={<>{d.channelSystem} <span className="ltr-nums">{n(w?.msgs_crm ?? 0)}</span> · {d.channelPhone} <span className="ltr-nums">{n(w?.msgs_phone ?? 0)}</span></>} />
                        <Tile label={d.leadsReceived} value={n(p.leads_received)} />
                        <Tile label={d.leadsAdded} value={n(p.leads_created)} />
                        <Tile label={d.becameInterested} value={n(p.interested)} tone={p.interested > 0 ? "good" : undefined} />
                        <Tile label={d.tasksDone} value={n(p.tasks_completed)} sub={p.tasks_overdue > 0 ? <span className="text-amber-800">{d.tasksOverdue}: <span className="ltr-nums">{n(p.tasks_overdue)}</span></span> : undefined} />
                        <Tile label={d.bookings} value={n(p.bookings)} sub={hasMoney(p.bookings_amounts) ? money(p.bookings_amounts) : undefined} />
                        <Tile label={d.collected} value={hasMoney(p.collected_confirmed) ? <span className="text-base">{money(p.collected_confirmed)}</span> : "—"} tone={hasMoney(p.collected_confirmed) ? "good" : undefined}
                          sub={hasMoney(p.collected_pending) ? <>{d.collectedPending}: {money(p.collected_pending)}</> : undefined} />
                      </div>
                    </div>

                    <div>
                      <h4 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                        <span className="h-3 w-1 rounded-full bg-brand" />{d.callsWithNotes} <span className="ltr-nums font-normal">({n(calls.length)})</span>
                      </h4>
                      {calls.length === 0 ? <p className="text-xs text-muted-foreground">{d.noCallsLogged}</p> : (
                        <div className="overflow-hidden rounded-xl border text-sm" data-testid="staff-calls">
                          <ul className="divide-y">{calls.slice(0, FIRST_CALLS).map(callRow)}</ul>
                          {calls.length > FIRST_CALLS && (
                            <details>
                              <summary className="cursor-pointer border-t px-3 py-1.5 text-center text-xs font-medium text-primary">{fmt(d.moreCalls, { count: n(calls.length - FIRST_CALLS) })}</summary>
                              <ul className="max-h-96 divide-y overflow-y-auto border-t">{calls.slice(FIRST_CALLS).map(callRow)}</ul>
                            </details>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-2 rounded-xl bg-[#e8f6ec]/60 px-3 py-2.5" data-testid="whatsapp-work">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold">{d.workChats}</p>
                        <p className="ltr-nums text-2xl font-semibold">{n(w?.chats ?? 0)}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">{split(w?.crm_only ?? 0, w?.phone_only ?? 0, w?.both_ways ?? 0)}</p>
                      <div className="grid grid-cols-2 gap-2 text-center">
                        <div className="rounded-lg bg-card/70 p-2">
                          <p className="text-xs text-muted-foreground">{d.reachNew}</p>
                          <p className="ltr-nums text-lg font-semibold text-emerald-700">{n(w?.new_chats ?? 0)}</p>
                          <p className="text-[11px] leading-tight text-muted-foreground">{split(w?.new_crm_only ?? 0, w?.new_phone_only ?? 0, w?.new_both ?? 0)}</p>
                        </div>
                        <div className="rounded-lg bg-card/70 p-2">
                          <p className="text-xs text-muted-foreground">{d.reachFollowUps}</p>
                          <p className="ltr-nums text-lg font-semibold">{n(w?.follow_ups ?? 0)}</p>
                          <p className="text-[11px] leading-tight text-muted-foreground">{split(w?.fu_crm_only ?? 0, w?.fu_phone_only ?? 0, w?.fu_both ?? 0)}</p>
                        </div>
                      </div>
                      <dl className="divide-y text-xs">
                        <div className="flex justify-between gap-2 py-1"><dt className="text-muted-foreground">{d.workMsgsCustomers}</dt><dd className="ltr-nums font-semibold">{n(w?.customer_msgs ?? 0)}</dd></div>
                        <div className="flex justify-between gap-2 py-1"><dt className="text-muted-foreground">{d.workFirstLast}</dt><dd className="font-semibold">{time(w?.first_at)} – {time(w?.last_at)}</dd></div>
                      </dl>
                      {mine.length > 0 && (
                        <details className="group/chats">
                          <summary className="flex cursor-pointer list-none items-center justify-center gap-1 rounded-lg border bg-card/70 py-1 text-xs font-medium text-primary hover:bg-card">
                            {d.chatsDetail} <span className="ltr-nums text-muted-foreground">({n(mine.length)})</span><ChevronDown className="size-3.5 transition group-open/chats:rotate-180" />
                          </summary>
                          <ul className="mt-2 max-h-80 divide-y overflow-y-auto rounded-lg bg-card/70 text-xs">
                            {mine.map((c) => (
                              <li key={c.conversation_id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                <div className="min-w-0">
                                  <Link href={`/inbox?c=${c.conversation_id}`} prefetch={false} className="block truncate font-medium hover:text-primary hover:underline" dir="auto">{c.customer}</Link>
                                  <p className="text-muted-foreground">
                                    <span className={cn("me-1.5 rounded-full px-1.5 py-px font-medium", c.is_new ? "bg-[#e8f6ec] text-emerald-700" : "bg-primary/10 text-primary")}>{c.is_new ? d.badgeNew : d.badgeFollowUp}</span>
                                    {d.channelSystem} <span className="ltr-nums">{n(c.msgs_crm)}</span> · {d.channelPhone} <span className="ltr-nums">{n(c.msgs_phone)}</span>
                                  </p>
                                </div>
                                <span className="ltr-nums shrink-0 text-muted-foreground">{time(c.last_at)}</span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      <p className="text-[11px] leading-snug text-muted-foreground">{d.workNote}</p>
                    </div>

                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-center gap-1 rounded-lg border py-1.5 text-sm font-medium text-primary hover:bg-muted/50">
                        {d.allDetails} <span className="ltr-nums text-xs text-muted-foreground">({fmt(d.actionsCount, { count: n(p.actions) })})</span><ChevronDown className="size-4 transition group-open:rotate-180" />
                      </summary>
                      <div className="mt-3 flex flex-col gap-3">
                        <Group title={d.usage}>
                          <Fact label={d.firstLastAction} value={<bdi dir={locale === "ar" ? "rtl" : "ltr"}>{time(p.first_action)} – {time(p.last_action)}</bdi>} />
                          <Fact label={d.newChatsOwned} value={n(p.new_chats)} />
                        </Group>
                        <Group title={d.followUp}>
                          <Fact label={d.notesAndActivities} value={n(p.other_activities)} />
                          <Fact label={d.statusChanges} value={n(p.status_changes)} />
                          <Fact label={d.tasksCreatedLabel} value={n(p.tasks_created)} />
                          <Fact label={d.tasksOverdue} value={n(p.tasks_overdue)} tone={p.tasks_overdue > 0 ? "warn" : undefined} />
                        </Group>
                        <Group title={d.sales}>
                          <Fact label={d.bookingsValue} value={money(p.bookings_amounts)} />
                          <Fact label={d.paymentsLabel} value={n(p.payments)} />
                          <Fact label={d.collectedConfirmed} value={money(p.collected_confirmed)} tone="good" />
                          <Fact label={d.collectedPending} value={money(p.collected_pending)} />
                        </Group>
                        <div>
                          <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{d.timeline}</h4>
                          {events.length === 0 ? <p className="text-sm text-muted-foreground">{d.noEvents}</p> : (
                            <ol className="max-h-96 overflow-y-auto border-s-2 border-primary/20 ps-3 text-sm">
                              {events.map((e, i) => {
                                const link = href(e);
                                return (
                                  <li key={`${e.ts}-${i}`} className="relative py-1.5 before:absolute before:-start-[1.15rem] before:top-3 before:size-2 before:rounded-full before:bg-primary">
                                    <p className="ltr-nums text-xs text-muted-foreground">{time(e.ts)}</p>
                                    <p dir="auto">{describe(e)}</p>
                                    {link ? <Link href={link} className="text-xs text-primary hover:underline" dir="auto">{e.customer ?? d.open}</Link> : e.customer && <span className="text-xs text-muted-foreground">{e.customer}</span>}
                                  </li>
                                );
                              })}
                            </ol>
                          )}
                        </div>
                      </div>
                    </details>
                  </div>
                </article>
              );
            })}
          </div>
          {idle.length > 0 && (
            <div className={cn(panel, "flex flex-wrap items-center gap-2 p-3")}>
              <span className="text-sm text-muted-foreground">{d.noActivity}:</span>
              {idle.map((p) => <span key={p.uid} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{p.name}</span>)}
            </div>
          )}
        </section>

        <section className={cn(panel, "overflow-hidden")} aria-label={d.waitingList}>
          <h3 className="flex items-center justify-between gap-2 border-b px-4 py-3 text-sm font-semibold">
            {d.waitingList}
            <span className={cn("ltr-nums rounded-full px-2 py-0.5 text-xs", r.waiting.length > 0 ? "bg-warning/20 text-amber-900" : "bg-muted text-muted-foreground")}>{n(r.waiting.length)}</span>
          </h3>
          {r.waiting.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{d.noWaiting}</p> : (
            <>
              <ul className="divide-y text-sm">{r.waiting.slice(0, FIRST_WAITING).map(waitingRow)}</ul>
              {r.waiting.length > FIRST_WAITING && (
                <details>
                  <summary className="cursor-pointer border-t px-4 py-2 text-center text-sm font-medium text-primary">{fmt(d.showRest, { count: n(r.waiting.length - FIRST_WAITING) })}</summary>
                  <ul className="max-h-96 divide-y overflow-y-auto border-t text-sm">{r.waiting.slice(FIRST_WAITING).map(waitingRow)}</ul>
                </details>
              )}
            </>
          )}
        </section>
      </div>

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{d.howCalculated}</summary>
        <p className="mt-1">{d.definitions}</p>
      </details>
    </div>
  );
}
