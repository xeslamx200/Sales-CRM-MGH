import "server-only";
import type { ServerClient } from "@/server/supabase/server";
import { summarizeDay, summarizeDue, type DayBounds, type DaySummary, type DueSummary } from "@/lib/task-day.ts";

export const DAY_TASK_SELECT = "id, company_id, title, description, status, priority, due_at, created_at, created_by, completed_at, completed_by, assigned_to, outcome, creator:profiles!tasks_created_by_fkey(full_name), completer:profiles!tasks_completed_by_fkey(full_name), assignee:profiles!tasks_assigned_to_fkey(full_name), lead:leads!tasks_lead_id_company_id_fkey(id, title), contact:contacts!tasks_contact_id_fkey(id, full_name)";

const LIMIT = 5000;

/**
 * Every task the viewer may read that was created OR completed in the day (optionally only by one person). The database decides what is visible
 * (company admins read all tasks of their company); a day of a team is a few hundred rows, so the summary is computed here, not paged.
 */
export async function loadTaskDay(supabase: ServerClient, o: { companyIds: string[]; bounds: DayBounds; person?: string | null }) {
  const { start, end } = o.bounds;
  const created = `and(created_at.gte.${start},created_at.lt.${end}${o.person ? `,created_by.eq.${o.person}` : ""})`;
  const done = `and(completed_at.gte.${start},completed_at.lt.${end}${o.person ? `,completed_by.eq.${o.person}` : ""})`;
  const { data, error } = await supabase.from("tasks").select(DAY_TASK_SELECT).in("company_id", o.companyIds)
    .or(`${created},${done}`).order("created_at", { ascending: true }).limit(LIMIT);
  if (error) throw error;
  const rows = data ?? [];
  const summary: DaySummary = summarizeDay(rows, o.bounds, o.person);
  return { rows, summary, truncated: rows.length >= LIMIT };
}

/** Every task the viewer may read that is DUE in the day (optionally only the ones assigned to one person). */
export async function loadDueDay(supabase: ServerClient, o: { companyIds: string[]; bounds: DayBounds; person?: string | null }) {
  // dated in the day, or (no date) added in the day
  const { start, end } = o.bounds;
  let q = supabase.from("tasks").select(DAY_TASK_SELECT).in("company_id", o.companyIds)
    .or(`and(due_at.gte.${start},due_at.lt.${end}),and(due_at.is.null,created_at.gte.${start},created_at.lt.${end})`);
  if (o.person) q = q.eq("assigned_to", o.person);
  const { data, error } = await q.order("due_at", { ascending: true }).limit(LIMIT);
  if (error) throw error;
  const rows = data ?? [];
  const summary: DueSummary = summarizeDue(rows, o.bounds, o.person);
  return { rows, summary, truncated: rows.length >= LIMIT };
}
