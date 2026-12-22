import { PhoneCall } from "lucide-react";
import { PageHeader, Section } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { CallLogger } from "@/components/calls/call-logger";
import { getViewer, isManagerOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { asCallOutcome } from "@/lib/calls.ts";
import { defaultCountryCodeFor } from "@/lib/phone.ts";
import { localDate } from "@/lib/dates/periods.ts";
import { zonedDayStart } from "@/lib/mcp/dates.ts";
import { formatNumber } from "@/lib/format.ts";

export const metadata = { title: "Calls" };

/** The daily call log: salespeople log who they called and what happened; managers see how many each person made today. */
export default async function CallsPage() {
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const companies = viewer.companies.filter((c) => !c.isSandbox && viewer.scopeCompanyIds.includes(c.id));
  const company = viewer.activeCompany && !viewer.activeCompany.isSandbox ? viewer.activeCompany : companies[0];
  if (!company) return <EmptyState icon={PhoneCall} title={t.calls.noCompany} />;
  const tz = company.timezone ?? "UTC";
  const dayStart = zonedDayStart(localDate(new Date(), tz), tz);
  const supabase = await createClient();
  const { data, error } = await supabase.from("activities")
    .select("id, actor_id, occurred_at, outcome, body, contact:contacts(full_name, phone_e164)")
    .eq("company_id", company.id).eq("type", "call").gte("occurred_at", dayStart.toISOString()).order("occurred_at", { ascending: false }).limit(1000);
  if (error) throw error;
  const rows = data ?? [];
  const mine = rows.filter((r) => r.actor_id === viewer.id);
  const manager = isManagerOf(viewer, company.id);
  const perPerson = new Map<string, number>();
  for (const r of rows) perPerson.set(r.actor_id, (perPerson.get(r.actor_id) ?? 0) + 1);
  const names = new Map<string, string>();
  if (manager && perPerson.size > 0) {
    const { data: ps } = await supabase.from("profiles").select("id, full_name").in("id", [...perPerson.keys()]);
    for (const p of ps ?? []) names.set(p.id, p.full_name);
  }
  const time = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <PageHeader title={t.calls.title} description={t.calls.hint} />
      <CallLogger companies={companies.map((c) => ({ value: c.id, label: c.name }))} defaultCompanyId={company.id} defaultCountryCode={defaultCountryCodeFor(company.timezone)} />
      <Section title={`${t.calls.today} — ${formatNumber(mine.length, locale)}`}>
        {mine.length === 0 ? <p className="text-sm text-muted-foreground">{t.calls.none}</p> : (
          <ul className="divide-y text-sm" data-testid="my-calls">
            {mine.map((r) => {
              const o = asCallOutcome(r.outcome);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-14 text-xs tabular-nums text-muted-foreground">{time.format(new Date(r.occurred_at))}</span>
                  <span className="font-medium" dir="auto">{r.contact?.full_name ?? "—"}</span>
                  {r.contact?.phone_e164 && <bdi dir="ltr" className="text-xs text-muted-foreground">{r.contact.phone_e164}</bdi>}
                  <StatusBadge tone={o === "interested" ? "success" : o === "answered" || o === "call_back" ? "info" : "neutral"} className="ms-auto">{o ? t.calls.outcomes[o] : r.outcome ?? "—"}</StatusBadge>
                  {r.body && <p className="w-full whitespace-pre-wrap ps-16 text-xs text-muted-foreground" dir="auto">{r.body}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {manager && (
        <Section title={t.calls.team}>
          {perPerson.size === 0 ? <p className="text-sm text-muted-foreground">{t.calls.none}</p> : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {[...perPerson.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => (
                <li key={id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <span dir="auto">{names.get(id) ?? "—"}</span><span className="font-semibold tabular-nums">{formatNumber(n, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  );
}
