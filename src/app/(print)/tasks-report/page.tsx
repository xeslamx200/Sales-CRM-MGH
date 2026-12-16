import { PrintButton } from "@/components/reports/print-button";
import { EmptyState } from "@/components/app/states";
import { getViewer, isAdminOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { dayBounds, todayBounds } from "@/server/crm";
import { loadDueDay, loadTaskDay } from "@/server/data/task-day";
import { DAY_BASES, completedInDay, createdInDay, validDay } from "@/lib/task-day.ts";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format.ts";
import { fmt, type Dictionary, type Locale } from "@/i18n";
import { oneOf, str, uuid, type SP } from "@/lib/search-params";

/** The report when the day means the due date: each person's tasks dated that day, with when each was logged and finished. */
function DueReport({ rows, summary, truncated, company, day, tz, t, locale, person }: Awaited<ReturnType<typeof loadDueDay>> & {
  company: string; day: string; tz: string; t: Dictionary; locale: Locale; person: string | null;
}) {
  const d = t.tasks.day;
  const n = (v: number) => formatNumber(v, locale);
  const when = (iso: string | null) => (iso ? formatDateTime(iso, tz, locale) : "—");
  const name = (userId: string) => (userId ? rows.find((r) => r.assigned_to === userId)?.assignee?.full_name || "—" : t.common.unassigned);
  const columns = [
    ["total", d.dueTotal], ["completed", d.dueCompleted], ["inProgress", d.inProgress], ["open", d.open], ["canceled", d.canceled],
  ] as const;
  const th = "px-2 py-1.5 text-start font-medium";
  const td = "px-2 py-1.5 align-top";

  return (
    <div dir={locale === "ar" ? "rtl" : "ltr"} className="space-y-5" data-testid="tasks-report">
      <style>{"@page { size: A4 portrait; margin: 10mm; } @media print { body { background: #fff !important; } thead { display: table-header-group; } tr { break-inside: avoid; } }"}</style>
      <header className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-semibold">{d.reportTitle}</h1>
          <p className="text-sm">{company} · <span className="font-medium">{formatDate(day, tz, locale)}</span>{person && <> · {name(person)}</>}</p>
          <p className="text-xs text-muted-foreground">{d.generatedAt}: {formatDateTime(new Date(), tz, locale)}</p>
          <p className="text-xs text-muted-foreground print:hidden">{t.shifts.printHint}</p>
        </div>
        <PrintButton label={t.shifts.downloadPdf} auto={false} />
      </header>

      <section>
        <dl className="grid grid-cols-5 gap-2">
          {columns.map(([key, label]) => (
            <div key={key} className="rounded-md border p-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{n(summary[key])}</dd>
            </div>
          ))}
        </dl>
        {truncated && <p className="mt-1 text-xs text-destructive">{fmt(d.truncated, { n: n(5000) })}</p>}
      </section>

      {summary.people.length === 0 ? <EmptyState title={d.none} /> : summary.people.map((p) => (
        <section key={p.userId} className="space-y-2" data-testid="tasks-report-person">
          <h2 className="border-b pb-1 text-base font-semibold">{name(p.userId)}
            <span className="ms-2 text-xs font-normal text-muted-foreground">{d.dueTotal}: {n(p.total)} · {d.dueCompleted}: {n(p.completed)}</span>
          </h2>
          <table className="w-full border text-xs">
            <thead className="bg-muted/60"><tr>
              <th className={th}>{d.colTitle}</th><th className={th}>{d.colStatus}</th><th className={th}>{d.colPriority}</th>
              <th className={th}>{d.colCreated}</th><th className={th}>{d.colCompleted}</th><th className={th}>{d.colOutcome}</th><th className={th}>{d.colRelated}</th>
            </tr></thead>
            <tbody>
              {rows.filter((r) => (r.assigned_to ?? "") === p.userId).map((r) => (
                <tr key={r.id} className="border-t">
                  <td className={td}><span className="font-medium">{r.title}</span>{r.description && <span className="block whitespace-pre-wrap text-muted-foreground">{r.description}</span>}</td>
                  <td className={td}>{t.enums.taskStatus[r.status]}</td>
                  <td className={td}>{t.enums.priority[r.priority]}</td>
                  <td className={`${td} whitespace-nowrap`}>{when(r.created_at)}</td>
                  <td className={`${td} whitespace-nowrap`}>{when(r.status === "completed" ? r.completed_at : null)}</td>
                  <td className={`${td} whitespace-pre-wrap`}>{r.outcome ?? "—"}</td>
                  <td className={td}>{r.lead?.title ?? r.contact?.full_name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">{d.dueNote}</p>
    </div>
  );
}

/** Printable report of one day's tasks, person by person (the browser's "Save as PDF" turns it into a PDF). Company admins only. */
export default async function TasksReportPage({ searchParams }: { searchParams: Promise<SP> }) {
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const d = t.tasks.day;
  const company = viewer.activeCompany;
  if (!company) return <EmptyState title={d.chooseCompany} />;
  if (!isAdminOf(viewer, company.id)) return <EmptyState title={d.forbidden} />;
  const sp = await searchParams;
  const tz = company.timezone ?? "UTC";
  const day = validDay(str(sp, "day")) ?? todayBounds(tz).date;
  const person = uuid(sp, "person");
  const bounds = dayBounds(day, tz);
  const supabase = await createClient();
  if ((oneOf(sp, "by", DAY_BASES) ?? "due") === "due") {
    const due = await loadDueDay(supabase, { companyIds: [company.id], bounds, person });
    return <DueReport {...due} company={company.name} day={day} tz={tz} t={t} locale={locale} person={person} />;
  }
  const { rows, summary, truncated } = await loadTaskDay(supabase, { companyIds: [company.id], bounds, person });

  const n = (v: number) => formatNumber(v, locale);
  const hm = (iso: string | null) => (iso ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—");
  const names = new Map<string, string>();
  for (const r of rows) {
    names.set(r.created_by, r.creator?.full_name || names.get(r.created_by) || "—");
    if (r.completed_by) names.set(r.completed_by, r.completer?.full_name || names.get(r.completed_by) || "—");
  }
  const cards: [string, number][] = [
    [d.total, summary.created], [d.doneOfCreated, summary.createdCompleted], [d.inProgress, summary.createdInProgress],
    [d.open, summary.createdOpen], [d.canceled, summary.createdCanceled], [d.completedThatDay, summary.completed],
  ];
  const th = "px-2 py-1.5 text-start font-medium";
  const td = "px-2 py-1.5 align-top";
  const related = (r: (typeof rows)[number]) => r.lead?.title ?? r.contact?.full_name ?? "—";

  return (
    <div dir={locale === "ar" ? "rtl" : "ltr"} className="space-y-5" data-testid="tasks-report">
      <style>{"@page { size: A4 portrait; margin: 10mm; } @media print { body { background: #fff !important; } thead { display: table-header-group; } tr { break-inside: avoid; } }"}</style>
      <header className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-semibold">{d.reportTitle}</h1>
          <p className="text-sm">{company.name} · <span className="font-medium">{formatDate(day, tz, locale)}</span>{person && <> · {names.get(person) ?? ""}</>}</p>
          <p className="text-xs text-muted-foreground">{d.generatedAt}: {formatDateTime(new Date(), tz, locale)}</p>
          <p className="text-xs text-muted-foreground print:hidden">{t.shifts.printHint}</p>
        </div>
        <PrintButton label={t.shifts.downloadPdf} auto={false} />
      </header>

      <section>
        <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {cards.map(([label, v]) => (
            <div key={label} className="rounded-md border p-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{n(v)}</dd>
            </div>
          ))}
        </dl>
        {truncated && <p className="mt-1 text-xs text-destructive">{fmt(d.truncated, { n: n(5000) })}</p>}
      </section>

      {summary.people.length === 0 ? <EmptyState title={d.none} /> : (
        <>
          <section>
            <h2 className="mb-1 text-sm font-semibold">{d.perPerson}</h2>
            <table className="w-full border text-xs">
              <thead className="bg-muted/60"><tr>
                <th className={th}>{d.person}</th><th className={th}>{d.created}</th><th className={th}>{d.doneOfCreated}</th>
                <th className={th}>{d.inProgress}</th><th className={th}>{d.open}</th><th className={th}>{d.canceled}</th><th className={th}>{d.completed}</th>
              </tr></thead>
              <tbody>
                {summary.people.map((p) => (
                  <tr key={p.userId} className="border-t">
                    <td className={td}>{names.get(p.userId) ?? "—"}</td><td className={td}>{n(p.created)}</td><td className={td}>{n(p.createdCompleted)}</td>
                    <td className={td}>{n(p.createdInProgress)}</td><td className={td}>{n(p.createdOpen)}</td><td className={td}>{n(p.createdCanceled)}</td><td className={`${td} font-semibold`}>{n(p.completed)}</td>
                  </tr>
                ))}
                <tr className="border-t bg-muted/40 font-semibold">
                  <td className={td}>{d.totalRow}</td><td className={td}>{n(summary.created)}</td><td className={td}>{n(summary.createdCompleted)}</td>
                  <td className={td}>{n(summary.createdInProgress)}</td><td className={td}>{n(summary.createdOpen)}</td><td className={td}>{n(summary.createdCanceled)}</td><td className={td}>{n(summary.completed)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          {summary.people.map((p) => {
            const made = rows.filter((r) => r.created_by === p.userId && createdInDay(r, bounds));
            const done = rows.filter((r) => r.completed_by === p.userId && completedInDay(r, bounds))
              .sort((a, b) => Date.parse(a.completed_at!) - Date.parse(b.completed_at!));
            return (
              <section key={p.userId} className="space-y-2 break-before-auto" data-testid="tasks-report-person">
                <h2 className="border-b pb-1 text-base font-semibold">{names.get(p.userId) ?? "—"}
                  <span className="ms-2 text-xs font-normal text-muted-foreground">{d.created}: {n(p.created)} · {d.completed}: {n(p.completed)}</span>
                </h2>
                <h3 className="text-sm font-medium">{d.createdSection} ({n(made.length)})</h3>
                {made.length === 0 ? <p className="text-xs text-muted-foreground">{d.nothingCreated}</p> : (
                  <table className="w-full border text-xs">
                    <thead className="bg-muted/60"><tr>
                      <th className={th}>{d.colCreated}</th><th className={th}>{d.colTitle}</th><th className={th}>{d.colStatus}</th><th className={th}>{d.colPriority}</th>
                      <th className={th}>{d.colDue}</th><th className={th}>{d.colAssignee}</th><th className={th}>{d.colRelated}</th>
                    </tr></thead>
                    <tbody>
                      {made.map((r) => (
                        <tr key={r.id} className="border-t">
                          <td className={`${td} ltr-nums whitespace-nowrap`}>{hm(r.created_at)}</td>
                          <td className={td}><span className="font-medium">{r.title}</span>{r.description && <span className="block whitespace-pre-wrap text-muted-foreground">{r.description}</span>}</td>
                          <td className={td}>{t.enums.taskStatus[r.status]}</td>
                          <td className={td}>{t.enums.priority[r.priority]}</td>
                          <td className={`${td} whitespace-nowrap`}>{r.due_at ? formatDateTime(r.due_at, tz, locale) : "—"}</td>
                          <td className={td}>{r.assignee?.full_name ?? t.common.unassigned}</td>
                          <td className={td}>{related(r)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <h3 className="text-sm font-medium">{d.completedSection} ({n(done.length)})</h3>
                {done.length === 0 ? <p className="text-xs text-muted-foreground">{d.nothingCompleted}</p> : (
                  <table className="w-full border text-xs">
                    <thead className="bg-muted/60"><tr>
                      <th className={th}>{d.colCompleted}</th><th className={th}>{d.colTitle}</th><th className={th}>{d.colCreated}</th><th className={th}>{d.colOutcome}</th><th className={th}>{d.colRelated}</th>
                    </tr></thead>
                    <tbody>
                      {done.map((r) => (
                        <tr key={r.id} className="border-t">
                          <td className={`${td} ltr-nums whitespace-nowrap`}>{hm(r.completed_at)}</td>
                          <td className={td}><span className="font-medium">{r.title}</span></td>
                          <td className={`${td} whitespace-nowrap`}>{createdInDay(r, bounds) ? hm(r.created_at) : formatDate(r.created_at, tz, locale)}</td>
                          <td className={`${td} whitespace-pre-wrap`}>{r.outcome ?? "—"}</td>
                          <td className={td}>{related(r)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            );
          })}
        </>
      )}
      <p className="text-xs text-muted-foreground">{d.note}</p>
    </div>
  );
}
