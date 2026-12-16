import Link from "next/link";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmt, type Dictionary, type Locale } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/format.ts";
import type { DaySummary, DueSummary } from "@/lib/task-day.ts";

/** The numbers of one day, all people together and person by person (the admin's "All tasks" tab, once a day is chosen). */
export function DayTaskSummary({
  summary, names, day, tz, t, locale, person, reportHref, personHref, truncated, limit,
}: {
  summary: DaySummary; names: Record<string, string>; day: string; tz: string; t: Dictionary; locale: Locale; person: string | null;
  /** Link to the printable report (admins of the company being worked in only; null hides the button). */
  reportHref: string | null;
  /** Link that narrows the page to one person. */
  personHref: (userId: string) => string;
  truncated: boolean; limit: number;
}) {
  const d = t.tasks.day;
  const n = (v: number) => formatNumber(v, locale);
  const cards: { label: string; value: number; strong?: boolean }[] = [
    { label: d.total, value: summary.created, strong: true },
    { label: d.doneOfCreated, value: summary.createdCompleted },
    { label: d.inProgress, value: summary.createdInProgress },
    { label: d.open, value: summary.createdOpen },
    { label: d.canceled, value: summary.createdCanceled },
    { label: d.completedThatDay, value: summary.completed, strong: true },
  ];
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={d.title} data-testid="task-day-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{fmt(d.titleFor, { day: formatDate(day, tz, locale) })}</h2>
        {reportHref && (
          <Button asChild size="sm" variant="outline">
            <a href={reportHref} target="_blank" rel="noreferrer"><FileDown />{d.downloadPdf}</a>
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => (
          <div key={c.label} className={c.strong ? "rounded-lg border bg-muted/40 p-3" : "rounded-lg border p-3"}>
            <dt className="text-xs text-muted-foreground">{c.label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{n(c.value)}</dd>
          </div>
        ))}
      </dl>
      {truncated && <p className="text-xs text-destructive">{fmt(d.truncated, { n: formatNumber(limit, locale) })}</p>}
      {summary.people.length === 0 ? (
        <p className="text-sm text-muted-foreground">{d.none}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">{d.perPerson}</caption>
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{d.person}</th>
                <th className="px-3 py-2 text-end font-medium">{d.created}</th>
                <th className="px-3 py-2 text-end font-medium">{d.doneOfCreated}</th>
                <th className="px-3 py-2 text-end font-medium">{d.inProgress}</th>
                <th className="px-3 py-2 text-end font-medium">{d.open}</th>
                <th className="px-3 py-2 text-end font-medium">{d.canceled}</th>
                <th className="px-3 py-2 text-end font-medium">{d.completed}</th>
              </tr>
            </thead>
            <tbody>
              {summary.people.map((p) => (
                <tr key={p.userId} className="border-t">
                  <td className="px-3 py-2">
                    {person === p.userId ? <span className="font-medium">{names[p.userId] ?? "—"}</span>
                      : <Link href={personHref(p.userId)} className="text-primary hover:underline">{names[p.userId] ?? "—"}</Link>}
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">{n(p.created)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{n(p.createdCompleted)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{n(p.createdInProgress)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{n(p.createdOpen)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{n(p.createdCanceled)}</td>
                  <td className="px-3 py-2 text-end tabular-nums font-medium">{n(p.completed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The same box when the day means the due date: the tasks dated that day and where each person's stand now. */
export function DueDaySummary({
  summary, names, day, tz, t, locale, person, reportHref, personHref, truncated, limit,
}: {
  summary: DueSummary; names: Record<string, string>; day: string; tz: string; t: Dictionary; locale: Locale; person: string | null;
  reportHref: string | null; personHref: (userId: string) => string; truncated: boolean; limit: number;
}) {
  const d = t.tasks.day;
  const n = (v: number) => formatNumber(v, locale);
  const columns = [
    ["total", d.dueTotal], ["completed", d.dueCompleted], ["inProgress", d.inProgress], ["open", d.open], ["canceled", d.canceled],
  ] as const;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={d.title} data-testid="task-day-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{fmt(d.titleFor, { day: formatDate(day, tz, locale) })}</h2>
        {reportHref && (
          <Button asChild size="sm" variant="outline">
            <a href={reportHref} target="_blank" rel="noreferrer"><FileDown />{d.downloadPdf}</a>
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {columns.map(([key, label]) => (
          <div key={key} className={key === "total" || key === "completed" ? "rounded-lg border bg-muted/40 p-3" : "rounded-lg border p-3"}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{n(summary[key])}</dd>
          </div>
        ))}
      </dl>
      {truncated && <p className="text-xs text-destructive">{fmt(d.truncated, { n: formatNumber(limit, locale) })}</p>}
      {summary.people.length === 0 ? (
        <p className="text-sm text-muted-foreground">{d.none}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">{d.perPerson}</caption>
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{d.person}</th>
                {columns.map(([key, label]) => <th key={key} className="px-3 py-2 text-end font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {summary.people.map((p) => (
                <tr key={p.userId} className="border-t">
                  <td className="px-3 py-2">
                    {!p.userId ? <span className="text-muted-foreground">{t.common.unassigned}</span>
                      : person === p.userId ? <span className="font-medium">{names[p.userId] || "—"}</span>
                      : <Link href={personHref(p.userId)} className="text-primary hover:underline">{names[p.userId] || "—"}</Link>}
                  </td>
                  {columns.map(([key]) => <td key={key} className="px-3 py-2 text-end tabular-nums">{n(p[key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
