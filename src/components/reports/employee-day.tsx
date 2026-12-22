import { formatCurrency, formatDuration, formatNumber, formatPercent } from "@/lib/format.ts";
import { asCallOutcome, CALL_OUTCOME_TONE as OUTCOME_TONE, CALL_OUTCOMES, type CallOutcome } from "@/lib/calls.ts";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { fmt, type Dictionary, type Locale } from "@/i18n";
import type { Database } from "@/types/database";
import type { CallLogRow } from "@/server/data/call-log";

type Fns = Database["public"]["Functions"];
export type EmployeeDayRow = Fns["report_employee_day"]["Returns"][number];
export type ShiftActivityRow = Fns["report_shift_activity"]["Returns"][number];

type Props = {
  rows: EmployeeDayRow[];
  shiftRows: ShiftActivityRow[];
  /** "10:00–19:00 · Sun · Mon ..." per employee */
  shiftLabels: Record<string, string>;
  t: Dictionary;
  locale: Locale;
  testId?: string;
  /** printable: one employee per page, with the company's letterhead and signature lines */
  print?: boolean;
  /** the calls of the period with their outcome and note (all employees; each sheet takes its own) */
  calls?: CallLogRow[];
  callsTruncated?: number | null;
  /** company time zone (call times) */
  tz: string;
  period: { from: string; to: string };
  company: { name: string; logo: { src: string; plate: boolean } };
  /** show only the calls with this outcome (the outcome chips become links that set it) */
  outcome?: CallOutcome | null;
  outcomeHref?: (o: CallOutcome | null) => string;
};

type Money = Record<string, number>;
const addMoney = (acc: Money, j: unknown) => {
  for (const [cur, amt] of Object.entries((j ?? {}) as Record<string, number | string>)) acc[cur] = (acc[cur] ?? 0) + Number(amt);
  return acc;
};


function Kpi({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "warn" | "good" }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-background px-3 py-2.5 print:break-inside-avoid">
      <span className="text-[11px] leading-tight text-muted-foreground">{label}</span>
      <span className={cn("ltr-nums text-xl font-semibold leading-none tabular-nums", tone === "warn" && "text-amber-700", tone === "good" && "text-emerald-700")}>{value}</span>
      {sub && <span className="text-xs font-medium text-foreground/80">{sub}</span>}
    </div>
  );
}

function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-end justify-between gap-2 border-b pb-1.5">
      <h4 className="flex items-center gap-2 text-sm font-semibold"><span className="h-3.5 w-1 rounded-full bg-brand" />{children}</h4>
      {aside}
    </div>
  );
}

/**
 * The employee report: one sheet per employee with the period totals, a day-by-day table and the calls with their notes
 * (WhatsApp chats and replies, reply speed, calls, leads, interested customers, bookings and payments with their totals per currency).
 * Money is never added across currencies. Printed, each employee starts a new page under the company's letterhead.
 */
export function EmployeeDayCards({ rows, shiftRows, shiftLabels, t, locale, testId, print, calls = [], callsTruncated, tz, period, company, outcome = null, outcomeHref }: Props) {
  const sx = t.shifts;
  const n = (v: number) => formatNumber(v, locale);
  const intl = locale === "ar" ? "ar-u-nu-latn" : "en-GB-u-nu-latn";
  const moneyLines = (m: Money) => {
    const e = Object.entries(m).filter(([, v]) => v !== 0);
    // whole amounts without ".00" ("9,500 ج.م." not "9,500.00"): the decimals made thousands read like "9.5"
    return e.length === 0 ? null : e.map(([cur, amt]) => <span key={cur} className="block whitespace-nowrap">{Number.isInteger(amt)
      ? new Intl.NumberFormat(locale === "ar" ? "ar-u-nu-latn" : "en-u-nu-latn", { style: "currency", currency: cur, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amt)
      : formatCurrency(amt, cur, locale)}</span>);
  };
  const weekday = new Intl.DateTimeFormat(intl, { weekday: "long", timeZone: "UTC" });
  /** "2026-12-20" → "20/12" (kept left to right so it never mixes with the Arabic around it) */
  const dm = (day: string) => <bdi dir="ltr" className="tabular-nums">{`${day.slice(8, 10)}/${day.slice(5, 7)}`}</bdi>;
  /** durations carry an Arabic unit ("7د"): they read in the page's direction, never forced left to right */
  const dur = (s: number | null) => <bdi dir={locale === "ar" ? "rtl" : "ltr"}>{formatDuration(s, locale)}</bdi>;
  const longDate = new Intl.DateTimeFormat(intl, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const at = (d: string) => new Date(`${d}T12:00:00Z`);
  const clock = new Intl.DateTimeFormat(intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const issued = new Intl.DateTimeFormat(intl, { timeZone: tz, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const periodLabel = period.from === period.to
    ? `${weekday.format(at(period.from))} ${longDate.format(at(period.from))}`
    : `${longDate.format(at(period.from))} — ${longDate.format(at(period.to))}`;
  const multiDay = period.from !== period.to;
  const shiftOf = new Map(shiftRows.map((r) => [`${r.user_id}|${r.day}`, r]));
  const callsOf = new Map<string, CallLogRow[]>();
  for (const c of calls) callsOf.set(c.actorId, [...(callsOf.get(c.actorId) ?? []), c]);

  const people = new Map<string, { name: string; days: EmployeeDayRow[] }>();
  for (const r of rows) {
    const key = r.user_id ?? "none";
    const p = people.get(key) ?? { name: r.user_id ? (r.full_name ?? "—") : sx.unassigned, days: [] };
    p.days.push(r);
    people.set(key, p);
  }

  return (
    <div className="flex flex-col gap-6 print:gap-0" data-testid={testId}>
      {[...people].map(([key, p], idx) => {
        const real = key !== "none";
        // replies sent and inside / outside the shift exist only for people with a shift: without one they are not 0, they are unknown
        const shifted = real && p.days.some((d) => shiftOf.has(`${key}|${d.day}`));
        const mine = real ? (callsOf.get(key) ?? []) : [];
        let working = 0, absent = 0, inn = 0, out = 0, replies = 0, replySum = 0, replyTurns = 0;
        const tot = { calls: 0, opened: 0, replied: 0, answered: 0, waiting: 0, leads: 0, interested: 0, bookings: 0, payments: 0 };
        const bookMoney: Money = {}, payMoney: Money = {};
        const dayState = new Map<string, "absent" | "off" | "work" | "none">();
        for (const d of p.days) {
          const s = real ? shiftOf.get(`${key}|${d.day}`) : undefined;
          const did = (s?.in_shift ?? 0) + (s?.out_of_shift ?? 0);
          const quiet = did === 0 && d.chats_opened + d.turns_answered + d.calls_logged + d.leads_created + d.bookings_count + d.payments_count === 0;
          if (d.working_day) working++;
          if (d.working_day && quiet) absent++;
          dayState.set(d.day, !real || !d.has_shift ? "none" : !d.working_day ? "off" : quiet ? "absent" : "work");
          inn += s?.in_shift ?? 0; out += s?.out_of_shift ?? 0;
          replies += (s?.replies_in ?? 0) + (s?.replies_out ?? 0);
          if (d.avg_reply_seconds != null && d.turns_answered > 0) { replySum += d.avg_reply_seconds * d.turns_answered; replyTurns += d.turns_answered; }
          tot.calls += d.calls_logged; tot.opened += d.chats_opened; tot.replied += d.chats_replied; tot.answered += d.turns_answered;
          tot.waiting += d.turns_waiting; tot.leads += d.leads_created; tot.interested += d.interested_leads;
          tot.bookings += d.bookings_count; tot.payments += d.payments_count;
          addMoney(bookMoney, d.bookings_amounts); addMoney(payMoney, d.payments_amounts);
        }
        const avgReply = replyTurns > 0 ? replySum / replyTurns : null;
        const outcomes = new Map<string, number>();
        for (const c of mine) { const o = asCallOutcome(c.outcome) ?? "other"; outcomes.set(o, (outcomes.get(o) ?? 0) + 1); }
        const th = "px-1.5 py-1.5 text-center align-bottom text-[11px] font-medium leading-tight";
        const td = "px-1.5 py-1.5 text-center tabular-nums";

        const listed = outcome ? mine.filter((c) => c.outcome === outcome) : mine;
        const callTable = listed.length === 0 ? <p className="text-sm text-muted-foreground">{outcome ? t.calls.noneForOutcome : sx.noCalls}</p> : (
          <div className="overflow-x-auto rounded-lg border print:overflow-visible">
            <table className="w-full text-xs" data-testid="report-calls">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 text-start font-medium whitespace-nowrap">{multiDay ? `${sx.colTime} · ${sx.colDay}` : sx.colTime}</th>
                  <th className="px-2 py-1.5 text-start font-medium">{sx.colContact}</th>
                  <th className="px-2 py-1.5 text-start font-medium">{sx.colOutcome}</th>
                  <th className="w-1/2 px-2 py-1.5 text-start font-medium">{sx.colNote}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {listed.map((c) => {
                  const o = asCallOutcome(c.outcome);
                  const when = new Date(c.occurredAt);
                  return (
                    <tr key={c.id} className="align-top print:break-inside-avoid">
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <bdi dir="ltr" className="block tabular-nums font-medium">{clock.format(when)}</bdi>
                        {multiDay && <span className="block text-[11px] text-muted-foreground">{weekday.format(at(localDay.format(when)))} {dm(localDay.format(when))}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="block font-medium" dir="auto">{c.contactName ?? "—"}</span>
                        {c.phone && <bdi dir="ltr" className="text-[11px] text-muted-foreground">{c.phone}</bdi>}
                      </td>
                      <td className="px-2 py-1.5">
                        <span className={cn("inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", o ? OUTCOME_TONE[o] : "border-border")}>{o ? t.calls.outcomes[o] : (c.outcome ?? "—")}</span>
                      </td>
                      <td className="whitespace-pre-wrap px-2 py-1.5 leading-relaxed" dir="auto">{c.note ?? <span className="text-muted-foreground">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );

        return (
          <section key={key} className={cn("overflow-hidden rounded-xl border bg-card shadow-sm print:rounded-none print:border-0 print:shadow-none", print && idx > 0 && "print:break-before-page")} data-testid="employee-card">
            {/* letterhead */}
            <header className="bg-sidebar px-5 py-4 text-sidebar-foreground [print-color-adjust:exact] [-webkit-print-color-adjust:exact]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the company's own logo / the static default logo */}
                  <img src={company.logo.src} alt={company.name} className={cn("h-10 w-auto max-w-[9rem] object-contain", company.logo.plate && "rounded-md bg-white px-2 py-1")} />
                  <div className="leading-tight">
                    <p className="text-[11px] uppercase tracking-wide text-sidebar-foreground/70">{sx.reportTitle}</p>
                    <p className="text-sm font-medium text-white">{company.name}</p>
                  </div>
                </div>
                <div className="text-end text-xs leading-relaxed text-sidebar-foreground/80">
                  <p>{sx.period}: <span className="font-medium text-white">{periodLabel}</span></p>
                  {print && <p>{sx.generatedAt}: <span>{issued}</span></p>}
                </div>
              </div>
              <div className="mt-3 h-0.5 w-14 rounded-full bg-brand" />
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-xl font-semibold text-white" dir="auto">{p.name}</h3>
                  {real && <p className="ltr-nums mt-0.5 text-xs text-sidebar-foreground/80">{sx.shift}: {shiftLabels[key] ?? sx.noShiftSet}</p>}
                </div>
                {real && working > 0 && (
                  <dl className="flex gap-4 text-center text-xs">
                    <div><dt className="text-sidebar-foreground/70">{sx.workDays}</dt><dd className="ltr-nums text-base font-semibold text-white">{n(working)}</dd></div>
                    <div><dt className="text-sidebar-foreground/70">{sx.absent}</dt><dd className={cn("ltr-nums text-base font-semibold", absent > 0 ? "text-red-300" : "text-white")}>{n(absent)}</dd></div>
                    {inn + out > 0 && <div><dt className="text-sidebar-foreground/70">{sx.outPct}</dt><dd className="ltr-nums text-base font-semibold text-white">{formatPercent(out / (inn + out), locale)}</dd></div>}
                  </dl>
                )}
              </div>
            </header>

            <div className="flex flex-col gap-5 p-5 print:px-0">
              {/* period totals */}
              <div>
                <SectionTitle>{sx.periodTotals}</SectionTitle>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 print:grid-cols-4">
                  {real && <Kpi label={sx.callsLogged} value={n(tot.calls)} />}
                  <Kpi label={sx.chatsOpened} value={n(tot.opened)} />
                  {shifted && <Kpi label={sx.repliesSent} value={n(replies)} />}
                  {real && <Kpi label={sx.avgReply} value={dur(avgReply)} />}
                  {real && <Kpi label={sx.chatsReplied} value={n(tot.replied)} />}
                  {real && <Kpi label={sx.answered} value={n(tot.answered)} />}
                  <Kpi label={sx.waiting} value={n(tot.waiting)} tone={tot.waiting > 0 ? "warn" : undefined} />
                  {real && <Kpi label={sx.leads} value={n(tot.leads)} />}
                  {real && <Kpi label={sx.interested} value={n(tot.interested)} tone={tot.interested > 0 ? "good" : undefined} />}
                  {real && <Kpi label={sx.bookingsCount} value={n(tot.bookings)} sub={moneyLines(bookMoney)} />}
                  {real && <Kpi label={sx.paymentsCount} value={n(tot.payments)} sub={moneyLines(payMoney)} />}
                  {shifted && inn + out > 0 && <Kpi label={`${sx.inShift} / ${sx.outShift}`} value={<bdi dir={locale === "ar" ? "rtl" : "ltr"}>{n(inn)} <span className="text-sm font-normal text-muted-foreground">/</span> <span className={out > 0 ? "text-amber-700" : undefined}>{n(out)}</span></bdi>} />}
                </div>
              </div>

              {/* day by day */}
              {real && p.days.length > 1 && (
                <div>
                  <SectionTitle>{sx.dailyBreakdown}</SectionTitle>
                  <div className="overflow-x-auto rounded-lg border print:overflow-visible">
                    <table className="w-full text-xs" data-testid="report-days">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5 text-start font-medium">{sx.colDay}</th>
                          <th className={th}>{sx.callsLogged}</th>
                          <th className={th}>{sx.chatsOpened}</th>
                          {shifted && <th className={th}>{sx.repliesSent}</th>}
                          <th className={th}>{sx.avgReply}</th>
                          <th className={th}>{sx.waiting}</th>
                          <th className={th}>{sx.leads}</th>
                          <th className={th}>{sx.interested}</th>
                          <th className={th}>{sx.bookings}</th>
                          <th className={th}>{sx.payments}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {p.days.map((d) => {
                          const s = shiftOf.get(`${key}|${d.day}`);
                          const st = dayState.get(d.day);
                          return (
                            <tr key={d.day} className={cn("print:break-inside-avoid", st === "off" && "bg-muted/40 text-muted-foreground", st === "absent" && "bg-destructive/5")} data-testid="employee-day">
                              <td className="px-2 py-1.5 text-start">
                                <span className="whitespace-nowrap"><span className="font-medium">{weekday.format(at(d.day))}</span> <span className="text-muted-foreground">{dm(d.day)}</span></span>
                                {st === "off" && <span className="block text-[11px]">{sx.dayOff}</span>}
                                {st === "absent" && <span className="block text-[11px] font-medium text-destructive">{sx.absentDay}</span>}
                              </td>
                              <td className={cn(td, "font-semibold")}>{n(d.calls_logged)}</td>
                              <td className={td}>{n(d.chats_opened)}</td>
                              {shifted && <td className={td}>{n((s?.replies_in ?? 0) + (s?.replies_out ?? 0))}</td>}
                              <td className={td}>{dur(d.avg_reply_seconds)}</td>
                              <td className={cn(td, d.turns_waiting > 0 && "font-medium text-amber-700")}>{n(d.turns_waiting)}</td>
                              <td className={td}>{n(d.leads_created)}</td>
                              <td className={cn(td, d.interested_leads > 0 && "font-medium text-emerald-700")}>{n(d.interested_leads)}</td>
                              <td className={td}>{n(d.bookings_count)}</td>
                              <td className={td}>{n(d.payments_count)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="border-t-2 bg-muted/40 font-semibold">
                        <tr>
                          <td className="px-2 py-1.5 text-start">{sx.totalRow}</td>
                          <td className={td}>{n(tot.calls)}</td>
                          <td className={td}>{n(tot.opened)}</td>
                          {shifted && <td className={td}>{n(replies)}</td>}
                          <td className={td}>{dur(avgReply)}</td>
                          <td className={td}>{n(tot.waiting)}</td>
                          <td className={td}>{n(tot.leads)}</td>
                          <td className={td}>{n(tot.interested)}</td>
                          <td className={td}>{n(tot.bookings)}</td>
                          <td className={td}>{n(tot.payments)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}

              {/* calls with their notes */}
              {real && (
                <div>
                  <SectionTitle aside={mine.length > 0 && (
                    <div className="flex flex-wrap gap-1.5" data-testid="report-call-filter">
                      {outcomeHref && !print && (
                        <Link href={outcomeHref(null)} scroll={false} className={cn("rounded-full border px-2 py-0.5 text-[11px]", outcome === null ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                          {t.calls.all} <b className="ltr-nums">{n(mine.length)}</b>
                        </Link>
                      )}
                      {[...CALL_OUTCOMES, "other"].filter((o) => outcomes.has(o) || o === outcome).map((o) => {
                        const label = <>{o === "other" ? "—" : t.calls.outcomes[o as CallOutcome]} <b className="ltr-nums">{n(outcomes.get(o) ?? 0)}</b></>;
                        const cls = cn("rounded-full border px-2 py-0.5 text-[11px]", o === outcome ? "border-primary bg-primary text-primary-foreground" : o === "other" ? "border-border" : OUTCOME_TONE[o as CallOutcome]);
                        return outcomeHref && !print && o !== "other"
                          ? <Link key={o} href={outcomeHref(o as CallOutcome)} scroll={false} className={cn(cls, "hover:opacity-80")}>{label}</Link>
                          : <span key={o} className={cls}>{label}</span>;
                      })}
                    </div>
                  )}>
                    {sx.callLog} <span className="ltr-nums text-xs font-normal text-muted-foreground">({n(mine.length)} {sx.callsCount})</span>
                  </SectionTitle>
                  {print || mine.length === 0 ? callTable : (
                    <details className="group" open={outcome !== null}>
                      <summary className="cursor-pointer select-none text-sm text-primary hover:underline">{sx.showCalls}</summary>
                      <div className="mt-2">{callTable}</div>
                    </details>
                  )}
                  {callsTruncated != null && <p className="mt-1 text-xs text-destructive">{fmt(sx.callsTruncated, { n: n(callsTruncated) })}</p>}
                </div>
              )}

              {/* signatures */}
              {print && real && (
                <div className="mt-6 grid grid-cols-2 gap-10 text-xs text-muted-foreground print:break-inside-avoid">
                  <div><div className="h-10 border-b border-foreground/40" /><p className="mt-1">{sx.employeeSignature}</p></div>
                  <div><div className="h-10 border-b border-foreground/40" /><p className="mt-1">{sx.managerSignature}</p></div>
                </div>
              )}
            </div>
          </section>
        );
      })}
      <details className="rounded-xl border bg-card px-4 py-3 text-sm print:hidden" data-testid="report-glossary">
        <summary className="cursor-pointer font-medium text-primary">{sx.glossaryTitle}</summary>
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {sx.glossary.map(([term, meaning]) => (
            <div key={term}><dt className="font-medium">{term}</dt><dd className="text-muted-foreground">{meaning}</dd></div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">{sx.glossaryNote}</p>
      </details>
    </div>
  );
}
