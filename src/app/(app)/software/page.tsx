import { notFound } from "next/navigation";
import Link from "next/link";
import { ExternalLink, Pencil, Plus, Code2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Section } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { ProjectDialog } from "@/components/software/project-dialog";
import { MembersPanel } from "@/components/software/members-panel";
import { getViewer, isAdminOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { companyPeople, projectContacts, softwareCompanyIds, softwareTeamInfo } from "@/server/software";
import { asStatus, isStopped, progressOf, SOFTWARE_STATUS_TONE as STATUS_TONE } from "@/lib/software.ts";
import { fmt } from "@/i18n";
import { formatDateTime, formatNumber } from "@/lib/format.ts";

export const metadata = { title: "Software" };

function Bar({ percent }: { percent: number }) {
  return (
    <div className="h-2 w-full min-w-24 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** The software line: every client project with what was delivered and what was not; the owner chooses who sees the section. */
export default async function SoftwarePage({ searchParams }: PageProps<"/software">) {
  const mine = (await searchParams).mine === "1";
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const allowed = await softwareCompanyIds(viewer);
  if (allowed.length === 0) notFound();
  const scope = allowed.filter((id) => viewer.scopeCompanyIds.includes(id));
  const companies = viewer.companies.filter((c) => scope.includes(c.id));
  const supabase = await createClient();
  const [projects, deliverables, people, listed, nextMeetings, assignees] = await Promise.all([
    supabase.from("software_projects")
      .select("id, company_id, client_name, website, staff_count, whatsapp_numbers, instagram_accounts, messenger_pages, other_channels, requirements, status, owner_id, created_at, contact_id, stop_reason")
      .in("company_id", scope).order("created_at", { ascending: false }).limit(500),
    supabase.from("software_deliverables").select("project_id, is_delivered").in("company_id", scope).limit(20000),
    companyPeople(scope),
    supabase.from("software_members").select("company_id, user_id, is_team").in("company_id", scope),
    supabase.from("software_meetings").select("project_id, starts_at").in("company_id", scope).eq("status", "planned").gte("starts_at", new Date().toISOString()).order("starts_at").limit(2000),
    supabase.from("software_assignees").select("project_id, user_id, created_at").in("company_id", scope).order("created_at").limit(5000),
  ]);
  const teamOf = new Map<string, string[]>();
  for (const a of assignees.data ?? []) teamOf.set(a.project_id, [...(teamOf.get(a.project_id) ?? []), a.user_id]);
  const iAmOnSome = (assignees.data ?? []).some((a) => a.user_id === viewer.id);
  const nextAt = new Map<string, string>();
  for (const m of nextMeetings.data ?? []) if (!nextAt.has(m.project_id)) nextAt.set(m.project_id, m.starts_at);
  if (projects.error) throw projects.error;
  const allRows = projects.data ?? [];
  const rows = mine ? allRows.filter((r) => (teamOf.get(r.id) ?? []).includes(viewer.id)) : allRows;
  const contacts = await projectContacts(rows.map((r) => r.contact_id));
  const byProject = new Map<string, { is_delivered: boolean }[]>();
  for (const d of deliverables.data ?? []) byProject.set(d.project_id, [...(byProject.get(d.project_id) ?? []), d]);
  const name = new Map(people.map((p) => [p.id, p.name]));
  const companyName = new Map(viewer.companies.map((c) => [c.id, c.name]));
  const options = companies.map((c) => ({ value: c.id, label: c.name }));

  const overall = progressOf(rows.flatMap((r) => byProject.get(r.id) ?? []));
  const activeCount = rows.filter((r) => ["new", "proposal_sent", "in_progress"].includes(r.status)).length;
  const owners = new Map<string, { projects: number; items: { is_delivered: boolean }[] }>();
  for (const r of rows) {
    const k = r.owner_id ?? "";
    const cur = owners.get(k) ?? { projects: 0, items: [] };
    owners.set(k, { projects: cur.projects + 1, items: [...cur.items, ...(byProject.get(r.id) ?? [])] });
  }
  const adminCompanies = companies.filter((c) => isAdminOf(viewer, c.id));
  const listedIds = new Set((listed.data ?? []).map((l) => `${l.company_id}:${l.user_id}`));
  const teamIds = new Set((listed.data ?? []).filter((l) => l.is_team).map((l) => `${l.company_id}:${l.user_id}`));
  const teamInfo = await softwareTeamInfo(adminCompanies.map((c) => c.id));
  const memberCompanies = adminCompanies.map((c) => ({
    id: c.id, name: c.name,
    listed: people.filter((p) => p.companyId === c.id && listedIds.has(`${c.id}:${p.id}`) && !(teamInfo.members[c.id] ?? []).includes(p.id)).map((p) => ({ id: p.id, name: p.name, team: teamIds.has(`${c.id}:${p.id}`) })),
    candidates: people.filter((p) => p.companyId === c.id && !listedIds.has(`${c.id}:${p.id}`) && !(teamInfo.members[c.id] ?? []).includes(p.id)),
    teams: teamInfo.teams.filter((x) => x.companyId === c.id).map((x) => ({ id: x.id, name: x.name })),
    chosenTeam: teamInfo.chosen[c.id] ?? null,
    fromTeam: people.filter((p) => p.companyId === c.id && (teamInfo.members[c.id] ?? []).includes(p.id)).map((p) => ({ id: p.id, name: p.name })),
  }));

  return (
    <>
      <PageHeader
        title={t.software.title}
        description={t.software.hint}
        actions={companies.length > 0 && <ProjectDialog companies={options} people={people} trigger={<Button><Plus />{t.software.newProject}</Button>} />}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        {[[t.software.total, formatNumber(rows.length, locale)], [t.software.active, formatNumber(activeCount, locale)], [t.software.overall, `${formatNumber(overall.percent, locale)}%`]].map(([label, value]) => (
          <div key={label} className="rounded-lg border bg-card p-4">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {(iAmOnSome || mine) && (
        <div className="flex gap-2" data-testid="software-mine">
          {[[false, t.software.assignees.all], [true, t.software.assignees.mine]].map(([on, label]) => (
            <Link key={String(on)} href={on ? "/software?mine=1" : "/software"} prefetch={false}
              className={`rounded-full border px-3 py-1 text-sm ${mine === on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
              {label}
            </Link>
          ))}
        </div>
      )}
      {rows.length === 0 ? <EmptyState icon={Code2} title={t.software.empty} /> : (
        <div className="relative min-w-0 max-w-full overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm" data-testid="software-projects">
            <thead className="bg-muted/50">
              <tr>
                {[t.software.project, ...(companies.length > 1 ? [t.common.company] : []), t.software.status, t.software.assignees.short, t.software.channels, t.software.nextMeeting, t.software.owner, t.software.progress].map((h) => (
                  <th key={h} className="px-3 py-2 text-start font-medium">{h}</th>
                ))}
                <th className="w-20 px-3 py-2"><span className="sr-only">{t.common.actions}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const p = progressOf(byProject.get(r.id) ?? []);
                const status = asStatus(r.status);
                return (
                  <tr key={r.id} className="align-top">
                    <td className="px-3 py-2">
                      <Link href={`/software/${r.id}`} prefetch={false} className="font-medium hover:underline" dir="auto">{r.client_name}</Link>
                      {r.website && <p className="text-xs text-muted-foreground" dir="ltr"><bdi>{r.website.replace(/^https?:\/\//, "")}</bdi></p>}
                    </td>
                    {companies.length > 1 && <td className="px-3 py-2">{companyName.get(r.company_id)}</td>}
                    <td className="px-3 py-2">
                      <StatusBadge tone={STATUS_TONE[status]}>{t.software.statuses[status]}</StatusBadge>
                      {isStopped(status) && r.stop_reason && <p className="mt-1 line-clamp-2 max-w-48 text-xs text-muted-foreground" dir="auto" title={r.stop_reason}>{r.stop_reason}</p>}
                    </td>
                    <td className="px-3 py-2 text-xs" dir="auto">
                      {(teamOf.get(r.id) ?? []).length === 0 ? <span className="text-muted-foreground">—</span>
                        : (teamOf.get(r.id) ?? []).map((u) => <p key={u}>{name.get(u) ?? "—"}</p>)}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
                      <p>{t.software.whatsappNumbers}: {r.whatsapp_numbers}</p>
                      <p>{t.software.instagramAccounts}: {r.instagram_accounts}</p>
                      <p>{t.software.messengerPages}: {r.messenger_pages}</p>
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums">{nextAt.has(r.id) ? <bdi>{formatDateTime(nextAt.get(r.id), companies.find((c) => c.id === r.company_id)?.timezone ?? "UTC", locale)}</bdi> : "—"}</td>
                    <td className="px-3 py-2" dir="auto">{r.owner_id ? name.get(r.owner_id) ?? "—" : "—"}</td>
                    <td className="min-w-40 px-3 py-2">
                      <Bar percent={p.percent} />
                      <p className="mt-1 text-xs text-muted-foreground tabular-nums">{fmt(t.software.deliveredCount, { delivered: p.delivered, total: p.total })}</p>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        <Button asChild size="icon-sm" variant="ghost"><Link href={`/software/${r.id}`} prefetch={false} aria-label={`${t.software.open}: ${r.client_name}`}><ExternalLink /></Link></Button>
                        <ProjectDialog
                          companies={options} people={people}
                          project={{
                            id: r.id, companyId: r.company_id, clientName: r.client_name, website: r.website ?? "", staffCount: r.staff_count, whatsappNumbers: r.whatsapp_numbers,
                            instagramAccounts: r.instagram_accounts, messengerPages: r.messenger_pages, otherChannels: r.other_channels ?? "", requirements: r.requirements ?? "",
                            status, ownerId: r.owner_id,
                            contact: r.contact_id ? contacts.get(r.contact_id) ?? null : null, contactHidden: !!r.contact_id && !contacts.has(r.contact_id),
                          }}
                          trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.software.editProject}: ${r.client_name}`}><Pencil /></Button>}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && (
        <Section title={t.software.byOwner}>
          <p className="mb-3 text-xs text-muted-foreground">{t.software.summaryHint}</p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...owners.entries()].map(([ownerId, o]) => {
              const p = progressOf(o.items);
              return (
                <li key={ownerId || "none"} className="rounded-lg border p-3">
                  <p className="font-medium" dir="auto">{ownerId ? name.get(ownerId) ?? "—" : t.software.noOwner}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{formatNumber(o.projects, locale)} {t.software.projects}</p>
                  <div className="mt-2"><Bar percent={p.percent} /></div>
                  <p className="mt-1 text-xs tabular-nums">{fmt(t.software.deliveredCount, { delivered: p.delivered, total: p.total })} · {formatNumber(p.remaining, locale)} {t.software.remaining}</p>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {memberCompanies.length > 0 && (
        <Section title={t.software.access}><MembersPanel companies={memberCompanies} /></Section>
      )}
    </>
  );
}
