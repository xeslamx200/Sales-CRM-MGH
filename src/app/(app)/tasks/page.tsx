import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-header";
import { DataTable, Pagination } from "@/components/app/data-table";
import { FilterBar, type FilterDef } from "@/components/app/filter-bar";
import { StatusBadge, toneFor } from "@/components/app/status-badge";
import { TaskDialog } from "@/components/crm/record-actions";
import { TaskRowActions, type TaskEditRow } from "@/components/crm/task-row-actions";
import { getViewer, isAdminOf, isAnyAdmin, isAnyManager } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { listMembers, peopleOptions } from "@/server/data/members";
import { PAGE_SIZE } from "@/server/data/leads";
import { dayBounds, todayBounds } from "@/server/crm";
import { loadDueDay, loadTaskDay } from "@/server/data/task-day";
import { DayTaskSummary, DueDaySummary } from "@/components/tasks/day-summary";
import { TaskCheckbox, TaskSelectAll, TaskSelection } from "@/components/tasks/bulk-select";
import { DAY_BASES, validDay } from "@/lib/task-day.ts";
import { filterText, oneOf, page as pageParam, str, uuid } from "@/lib/search-params";
import { formatDateTime } from "@/lib/format.ts";
import { utcToZonedLocal } from "@/lib/dates/zoned.ts";
import { cn } from "@/lib/utils";

const VIEWS = ["mine", "today", "upcoming", "overdue", "completed", "team", "all"] as const;
const STATUSES = ["open", "in_progress", "completed", "canceled"] as const;
const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
const OPEN_STATUSES = ["open", "in_progress"] as const;
type View = (typeof VIEWS)[number];

const SELECT = "id, company_id, title, description, created_by, status, priority, due_at, completed_at, assigned_to, outcome, lead:leads!tasks_lead_id_company_id_fkey(id, title), contact:contacts!tasks_contact_id_fkey(id, full_name), assignee:profiles!tasks_assigned_to_fkey(full_name)";

export default async function TasksPage({ searchParams }: PageProps<"/tasks">) {
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const sp = await searchParams;
  const manager = isAnyManager(viewer);
  const admin = isAnyAdmin(viewer);
  const asked = oneOf(sp, "view", VIEWS) ?? "mine";
  const view: View = asked === "all" && !admin ? "mine" : asked;   // "All tasks" is for admins (the database lets admins read every task of their company)
  const page = pageParam(sp);
  const tz = viewer.activeCompany?.timezone ?? viewer.companies[0]?.timezone ?? "UTC";
  const today = todayBounds(tz);
  const nowIso = new Date().toISOString();
  const supabase = await createClient();
  // "All tasks" for one day: the day, whose, and what the day means: due date (default), created or completed (admin tab; the database lets admins read the company's tasks)
  const day = view === "all" ? validDay(str(sp, "day")) : null;
  const by = oneOf(sp, "by", DAY_BASES) ?? "due";
  const person = view === "all" ? uuid(sp, "person") : null;
  const bounds = day ? dayBounds(day, tz) : null;
  const membersP = listMembers(supabase, viewer.scopeCompanyIds, { activeOnly: true });   // read alongside the tasks below
  // Filters every tab shares: words in the title / description, priority, company (when the viewer has several). Tabs add their own (day, status, person).
  const text = filterText(str(sp, "q") ?? "");
  const prio = oneOf(sp, "priority", PRIORITIES);
  const companyId = uuid(sp, "company");
  const comp = companyId && viewer.scopeCompanyIds.includes(companyId) ? companyId : null;
  const on = view === "all" || view === "today" ? null : validDay(str(sp, "on"));   // a due day (completed day in "Completed"); "All tasks" has its own day filter
  const onBounds = on ? dayBounds(on, tz) : null;
  const openStatus = view === "all" || view === "completed" ? null : oneOf(sp, "status", OPEN_STATUSES);

  let q = supabase.from("tasks").select(SELECT, { count: "exact" }).in("company_id", comp ? [comp] : viewer.scopeCompanyIds);
  const open = ["open", "in_progress"] as const;
  switch (view) {
    case "mine": q = q.eq("assigned_to", viewer.id).in("status", open).order("due_at", { ascending: true, nullsFirst: false }); break;
    case "today": q = q.eq("assigned_to", viewer.id).in("status", open).gte("due_at", today.start).lt("due_at", today.end).order("due_at"); break;
    case "upcoming": q = q.eq("assigned_to", viewer.id).in("status", open).gte("due_at", today.end).order("due_at"); break;
    case "overdue": q = q.eq("assigned_to", viewer.id).in("status", open).lt("due_at", nowIso).order("due_at"); break;
    case "completed": q = q.eq("completed_by", viewer.id).eq("status", "completed").order("completed_at", { ascending: false }); break;
    case "all": {
      // every task of every person of the company, any status, unassigned ones too (RLS limits this to the companies the viewer is admin of, plus their own tasks elsewhere)
      if (bounds) {
        const column = by === "due" ? "due_at" : by === "created" ? "created_at" : "completed_at";
        q = q.gte(column, bounds.start).lt(column, bounds.end);
        if (by === "completed") q = q.eq("status", "completed");
        if (person) q = q.eq(by === "due" ? "assigned_to" : by === "created" ? "created_by" : "completed_by", person);
        q = q.order(column, { ascending: true });
      } else q = q.order("created_at", { ascending: false });
      const who = uuid(sp, "assignee");
      if (who) q = q.eq("assigned_to", who);
      const st = oneOf(sp, "status", STATUSES);
      if (st) q = q.eq("status", st);
      break;
    }
    case "team": {
      // RLS already limits this to tasks of people the viewer manages.
      q = q.neq("assigned_to", viewer.id).in("status", open).order("due_at", { ascending: true, nullsFirst: false });
      const who = uuid(sp, "assignee");
      if (who) q = q.eq("assigned_to", who);
      break;
    }
  }
  if (text) q = q.or(`title.ilike.*${text}*,description.ilike.*${text}*`);
  if (prio) q = q.eq("priority", prio);
  if (openStatus) q = q.eq("status", openStatus);
  if (onBounds) q = view === "completed" ? q.gte("completed_at", onBounds.start).lt("completed_at", onBounds.end)
    // a task with no due date belongs to the day it was added
    : q.or(`and(due_at.gte.${onBounds.start},due_at.lt.${onBounds.end}),and(due_at.is.null,created_at.gte.${onBounds.start},created_at.lt.${onBounds.end})`);
  const dayScope = bounds ? { companyIds: comp ? [comp] : viewer.scopeCompanyIds, bounds, person } : null;
  const dueP = dayScope && by === "due" ? loadDueDay(supabase, dayScope) : null;
  const dayP = dayScope && by !== "due" ? loadTaskDay(supabase, dayScope) : null;
  const [{ data, count, error }, members, dayData, dueData] = await Promise.all([q.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1), membersP, dayP, dueP]);
  if (error) throw error;
  const names: Record<string, string> = {};
  for (const m of members) names[m.userId] = m.fullName;
  for (const r of dayData?.rows ?? []) { names[r.created_by] ??= r.creator?.full_name ?? ""; if (r.completed_by) names[r.completed_by] ??= r.completer?.full_name ?? ""; }
  for (const r of dueData?.rows ?? []) if (r.assigned_to) names[r.assigned_to] ??= r.assignee?.full_name ?? "";
  const keep = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ view: "all", ...Object.fromEntries(Object.entries({ day, by, person, assignee: uuid(sp, "assignee"), status: oneOf(sp, "status", STATUSES), q: text, priority: prio, company: comp }).filter(([, v]) => v)) as Record<string, string> });
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `/tasks?${p.toString()}`;
  };
  const reportCompany = viewer.activeCompany && isAdminOf(viewer, viewer.activeCompany.id) ? viewer.activeCompany : null;
  const reportHref = day && reportCompany ? `/tasks-report?${new URLSearchParams({ day, ...(by === "due" ? {} : { by }), ...(person ? { person } : {}) }).toString()}` : null;

  // What was edited, for the admins (RLS lets only a company's admins read task_edits, so for everyone else this is empty)
  const edits = new Map<string, TaskEditRow[]>();
  if (admin && (data ?? []).length > 0) {
    const { data: rows, error: e2 } = await supabase.from("task_edits")
      .select("id, task_id, edited_at, old_values, new_values, editor:profiles!task_edits_edited_by_fkey(full_name)")
      .in("task_id", (data ?? []).map((r) => r.id)).order("edited_at", { ascending: false }).order("id", { ascending: false });
    if (e2) throw e2;
    for (const e of rows ?? []) {
      const list = edits.get(e.task_id) ?? [];
      list.push({ id: e.id, editedAt: e.edited_at, editedBy: e.editor?.full_name ?? null, old: (e.old_values ?? {}) as Record<string, unknown>, new: (e.new_values ?? {}) as Record<string, unknown> });
      edits.set(e.task_id, list);
    }
  }

  const tabs: { key: View; label: string }[] = [
    { key: "mine", label: t.tasks.mine }, { key: "today", label: t.tasks.today }, { key: "upcoming", label: t.tasks.upcoming },
    { key: "overdue", label: t.tasks.overdue }, { key: "completed", label: t.tasks.completed },
    ...(manager ? [{ key: "team" as View, label: t.tasks.team }] : []),
    ...(admin ? [{ key: "all" as View, label: t.tasks.all }] : []),
  ];
  // Open tasks can be ticked and completed / canceled together
  const tickable = (data ?? []).filter((r) => r.status === "open" || r.status === "in_progress").map((r) => r.id);
  const scopeCompanies = viewer.companies.filter((c) => viewer.scopeCompanyIds.includes(c.id));
  const searchFilter: FilterDef = { type: "search", name: "q", placeholder: t.tasks.searchPlaceholder };
  const priorityFilter: FilterDef = { type: "select", name: "priority", label: t.leads.priority, options: PRIORITIES.map((p) => ({ value: p, label: t.enums.priority[p] })) };
  const companyFilters: FilterDef[] = scopeCompanies.length > 1 ? [{ type: "select", name: "company", label: t.common.company, options: scopeCompanies.map((c) => ({ value: c.id, label: c.name })) }] : [];
  const openStatusFilter: FilterDef = { type: "select", name: "status", label: t.common.status, options: OPEN_STATUSES.map((s) => ({ value: s, label: t.enums.taskStatus[s] })) };
  const dayFilter: FilterDef = { type: "date", name: "on", label: view === "completed" ? t.tasks.completedAt : t.records.dueAt };
  const assigneeFilter: FilterDef = { type: "select", name: "assignee", label: t.records.assignee, options: peopleOptions(members).filter((p) => p.value !== viewer.id) };

  return (
    <>
      <PageHeader
        title={t.nav.tasks}
        actions={scopeCompanies.length > 0 && (
          <TaskDialog
            companyId={viewer.activeCompany?.id ?? scopeCompanies[0].id}
            companies={scopeCompanies.map((c) => ({ value: c.id, label: c.name }))}
            assignees={Object.fromEntries(scopeCompanies.map((c) => [c.id, isAdminOf(viewer, c.id) ? peopleOptions(members, c.id) : []]))}
            defaultAssignee={viewer.id}
            trigger={<Button><Plus />{t.records.newTask}</Button>}
          />
        )}
      />
      <nav className="flex flex-wrap gap-1 border-b" aria-label={t.nav.tasks}>
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === "mine" ? "/tasks" : `/tasks?view=${tab.key}`}
            aria-current={view === tab.key ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm",
              view === tab.key ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {view === "mine" && <FilterBar filters={[searchFilter, dayFilter, openStatusFilter, priorityFilter, ...companyFilters]} />}
      {view === "today" && <FilterBar filters={[searchFilter, openStatusFilter, priorityFilter, ...companyFilters]} />}
      {(view === "upcoming" || view === "overdue") && <FilterBar filters={[searchFilter, dayFilter, openStatusFilter, priorityFilter, ...companyFilters]} />}
      {view === "completed" && <FilterBar filters={[searchFilter, dayFilter, priorityFilter, ...companyFilters]} />}
      {view === "team" && <FilterBar filters={[searchFilter, assigneeFilter, dayFilter, openStatusFilter, priorityFilter, ...companyFilters]} />}
      {view === "all" && (
        <FilterBar filters={[
          searchFilter,
          { type: "date", name: "day", label: t.tasks.day.filterDay },
          { type: "select", name: "person", label: t.tasks.day.filterPerson, options: peopleOptions(members) },
          ...(day ? [{ type: "select" as const, name: "by", label: t.tasks.day.filterBy, allLabel: t.tasks.day.byDue, options: [{ value: "created", label: t.tasks.day.byCreated }, { value: "completed", label: t.tasks.day.byCompleted }] }] : []),
          { type: "select", name: "assignee", label: t.records.assignee, options: peopleOptions(members) },
          { type: "select", name: "status", label: t.common.status, options: STATUSES.map((s) => ({ value: s, label: t.enums.taskStatus[s] })) },
          priorityFilter,
          ...companyFilters,
        ]} />
      )}
      {view === "all" && !day && <p className="text-xs text-muted-foreground">{t.tasks.day.pickDayHint}</p>}
      {day && dayData && (
        <DayTaskSummary
          summary={dayData.summary} names={names} day={day} tz={tz} t={t} locale={locale} person={person}
          reportHref={reportHref} personHref={(id) => keep({ person: id })} truncated={dayData.truncated} limit={5000}
        />
      )}
      {day && dueData && (
        <DueDaySummary
          summary={dueData.summary} names={names} day={day} tz={tz} t={t} locale={locale} person={person}
          reportHref={reportHref} personHref={(id) => keep({ person: id })} truncated={dueData.truncated} limit={5000}
        />
      )}
      {/* A new tab, filter or page starts with nothing ticked */}
      <TaskSelection key={JSON.stringify(sp)} ids={tickable}>
      <DataTable
        rows={data ?? []}
        rowKey={(r) => r.id}
        empty={{ title: text || prio || on || openStatus || comp ? t.tasks.noMatch : t.tasks.empty[view] }}
        columns={[
          ...(tickable.length > 0 ? [{ key: "select", header: <TaskSelectAll />, className: "w-10", cell: (r: NonNullable<typeof data>[number]) => <TaskCheckbox id={r.id} title={r.title} /> }] : []),
          {
            key: "title", header: t.common.title,
            cell: (r) => (
              <div className="flex flex-col items-start">
                <span className="font-medium">{r.title}{edits.has(r.id) && <span className="ms-2 text-xs font-normal text-muted-foreground">({t.tasks.editedBadge})</span>}</span>
                {r.lead ? <Link href={`/leads/${r.lead.id}`} className="text-xs text-primary hover:underline">{r.lead.title}</Link>
                  : r.contact ? <Link href={`/contacts/${r.contact.id}`} className="text-xs text-primary hover:underline">{r.contact.full_name}</Link>
                  : null}
                {view === "completed" && r.outcome && <span className="text-xs text-muted-foreground">{r.outcome}</span>}
              </div>
            ),
          },
          {
            key: "due", header: view === "completed" ? t.tasks.completedAt : t.records.dueAt,
            cell: (r) => {
              const at = view === "completed" ? r.completed_at : r.due_at;
              if (!at) return <span className="text-muted-foreground">{t.records.noDueDate}</span>;
              const late = view !== "completed" && Date.parse(at) < Date.now();
              return <span className={cn("text-xs", late && "font-medium text-destructive")}>{formatDateTime(at, tz, locale)}</span>;
            },
          },
          { key: "priority", header: t.leads.priority, cell: (r) => <StatusBadge tone={toneFor(r.priority)}>{t.enums.priority[r.priority]}</StatusBadge> },
          ...(view === "team" || view === "all" ? [{ key: "assignee", header: t.records.assignee, cell: (r: NonNullable<typeof data>[number]) => r.assignee?.full_name ?? t.common.unassigned }] : []),
          { key: "status", header: t.common.status, cell: (r) => <StatusBadge tone={toneFor(r.status)}>{t.enums.taskStatus[r.status]}</StatusBadge> },
          { key: "actions", header: <span className="sr-only">{t.common.actions}</span>, className: "w-32", cell: (r) => (
            <TaskRowActions
              id={r.id} status={r.status} timeZone={tz} history={edits.get(r.id)}
              editable={r.created_by === viewer.id || isAdminOf(viewer, r.company_id)
                ? { id: r.id, title: r.title, description: r.description, priority: r.priority, dueAt: utcToZonedLocal(r.due_at, viewer.companies.find((c) => c.id === r.company_id)?.timezone ?? tz) }
                : undefined}
            />
          ) },
        ]}
      />
      </TaskSelection>
      <Pagination page={page} pageSize={PAGE_SIZE} total={count ?? 0} searchParams={sp} basePath="/tasks" t={t} />
    </>
  );
}
