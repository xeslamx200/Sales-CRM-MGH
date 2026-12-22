import Link from "next/link";
import { PhoneCall } from "lucide-react";
import { PageHeader, Section } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { FilterBar } from "@/components/app/filter-bar";
import { PeriodPicker } from "@/components/reports/period-picker";
import { CallLogger } from "@/components/calls/call-logger";
import { getViewer, isManagerOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { reportPeriod } from "@/server/reports";
import { listMembers, peopleOptions } from "@/server/data/members";
import { CALL_LOG_LIMIT, loadCallLog } from "@/server/data/call-log";
import { asCallOutcome, CALL_OUTCOME_TONE as OUTCOME_TONE, CALL_OUTCOMES, type CallOutcome } from "@/lib/calls.ts";
import { defaultCountryCodeFor } from "@/lib/phone.ts";
import { oneOf, uuid } from "@/lib/search-params";
import { formatNumber } from "@/lib/format.ts";
import { fmt } from "@/i18n";
import { cn } from "@/lib/utils";

export const metadata = { title: "Calls" };


/**
 * The call log: salespeople log who they called and what happened, then filter their calls by period and outcome
 * (who answered, who did not, who is interested); managers also filter by employee and see each person's calls by outcome.
 */
export default async function CallsPage({ searchParams }: PageProps<"/calls">) {
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const c = t.calls;
  const sp = await searchParams;
  const companies = viewer.companies.filter((x) => !x.isSandbox && viewer.scopeCompanyIds.includes(x.id));
  const company = viewer.activeCompany && !viewer.activeCompany.isSandbox ? viewer.activeCompany : companies[0];
  if (!company) return <EmptyState icon={PhoneCall} title={c.noCompany} />;
  const tz = company.timezone ?? "UTC";
  const period = reportPeriod(sp, tz, "today");
  const outcome = oneOf(sp, "outcome", CALL_OUTCOMES);
  const manager = isManagerOf(viewer, company.id);
  // a salesperson sees their own calls only; a manager everyone they manage (the database enforces the same)
  const userId = manager ? uuid(sp, "user") : viewer.id;
  const supabase = await createClient();
  const [{ rows, truncated }, members] = await Promise.all([
    loadCallLog(supabase, { companyId: company.id, from: period.from, to: period.to, tz, userId, newestFirst: true }),
    manager ? listMembers(supabase, [company.id], { activeOnly: true }) : Promise.resolve([]),
  ]);
  const n = (v: number) => formatNumber(v, locale);
  const names = new Map(members.map((m) => [m.userId, m.fullName]));
  const counts = new Map<string, number>();
  for (const r of rows) { const o = asCallOutcome(r.outcome) ?? "other"; counts.set(o, (counts.get(o) ?? 0) + 1); }
  const shown = outcome ? rows.filter((r) => r.outcome === outcome) : rows;
  const multiDay = period.from !== period.to;
  const intl = locale === "ar" ? "ar-u-nu-latn" : "en-GB-u-nu-latn";
  const time = new Intl.DateTimeFormat(intl, { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const date = new Intl.DateTimeFormat(intl, { timeZone: tz, weekday: "short", day: "numeric", month: "numeric" });

  // links that keep the period / employee and change only the outcome
  const linkFor = (o: CallOutcome | null) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "outcome") q.set(k, v);
    if (o) q.set("outcome", o);
    const s = q.toString();
    return s ? `/calls?${s}` : "/calls";
  };
  const chip = (o: CallOutcome | null, label: string, count: number) => {
    const active = outcome === o;
    return (
      <Link key={o ?? "all"} href={linkFor(o)} scroll={false} aria-current={active ? "true" : undefined} data-testid={`calls-filter-${o ?? "all"}`}
        className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
          active ? "border-primary bg-primary text-primary-foreground" : o ? cn(OUTCOME_TONE[o], "hover:opacity-80") : "bg-background hover:bg-muted")}>
        {label} <b className="ltr-nums">{n(count)}</b>
      </Link>
    );
  };

  // per employee × outcome (managers)
  const perPerson = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = perPerson.get(r.actorId) ?? new Map<string, number>();
    const o = asCallOutcome(r.outcome) ?? "other";
    m.set(o, (m.get(o) ?? 0) + 1);
    m.set("total", (m.get("total") ?? 0) + 1);
    perPerson.set(r.actorId, m);
  }

  return (
    <>
      <PageHeader title={c.title} description={c.hint} />
      <CallLogger companies={companies.map((x) => ({ value: x.id, label: x.name }))} defaultCompanyId={company.id} defaultCountryCode={defaultCountryCodeFor(company.timezone)} />

      <Section title={c.logTitle} actions={<PeriodPicker preset={period.preset} from={period.from} to={period.to} />}>
        <div className="flex flex-col gap-3" data-testid="calls-log">
          <p className="text-sm text-muted-foreground">{c.logHint}</p>
          {manager && <FilterBar filters={[{ type: "select", name: "user", label: c.employee, options: peopleOptions(members) }]} />}
          <div className="flex flex-wrap gap-2" aria-label={c.outcome}>
            {chip(null, c.all, rows.length)}
            {CALL_OUTCOMES.map((o) => chip(o, c.outcomes[o], counts.get(o) ?? 0))}
          </div>
          {truncated && <p className="text-xs text-destructive">{fmt(c.truncated, { n: n(CALL_LOG_LIMIT) })}</p>}
          {shown.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{outcome ? c.noneForOutcome : c.noneInPeriod}</p> : (
            <ul className="divide-y rounded-lg border text-sm" data-testid="my-calls">
              {shown.map((r) => {
                const o = asCallOutcome(r.outcome);
                const when = new Date(r.occurredAt);
                return (
                  <li key={r.id} className="flex flex-col gap-1 px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs text-muted-foreground">
                        {multiDay && <span className="me-1.5">{date.format(when)}</span>}<bdi dir="ltr" className="tabular-nums">{time.format(when)}</bdi>
                      </span>
                      {r.contactId
                        ? <Link href={`/contacts/${r.contactId}`} className="font-medium hover:text-primary hover:underline" dir="auto">{r.contactName ?? "—"}</Link>
                        : <span className="font-medium" dir="auto">{r.contactName ?? "—"}</span>}
                      {r.phone && <bdi dir="ltr" className="text-xs text-muted-foreground">{r.phone}</bdi>}
                      {manager && r.actorId !== viewer.id && <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{names.get(r.actorId) ?? "—"}</span>}
                      <span className={cn("ms-auto rounded-full border px-2 py-0.5 text-xs font-medium", o ? OUTCOME_TONE[o] : "border-border")}>{o ? c.outcomes[o] : (r.outcome ?? "—")}</span>
                    </div>
                    {r.note && <p className="whitespace-pre-wrap rounded-md bg-muted/50 px-2 py-1 text-xs leading-relaxed" dir="auto">{r.note}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Section>

      {manager && !userId && perPerson.size > 0 && (
        <Section title={c.byPerson}>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm" data-testid="calls-per-person">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{c.employee}</th>
                  <th className="px-2 py-2 text-center font-medium">{c.total}</th>
                  {CALL_OUTCOMES.map((o) => <th key={o} className="px-2 py-2 text-center font-medium">{c.outcomes[o]}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {[...perPerson.entries()].sort((a, b) => (b[1].get("total") ?? 0) - (a[1].get("total") ?? 0)).map(([id, m]) => (
                  <tr key={id}>
                    <td className="px-3 py-2"><Link href={`/calls?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => typeof v === "string")) as Record<string, string>, user: id }).toString()}`} className="font-medium hover:text-primary hover:underline" dir="auto">{names.get(id) ?? "—"}</Link></td>
                    <td className="ltr-nums px-2 py-2 text-center font-semibold">{n(m.get("total") ?? 0)}</td>
                    {CALL_OUTCOMES.map((o) => <td key={o} className={cn("ltr-nums px-2 py-2 text-center", (m.get(o) ?? 0) === 0 && "text-muted-foreground/60", o === "interested" && (m.get(o) ?? 0) > 0 && "font-semibold text-emerald-700")}>{n(m.get(o) ?? 0)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
