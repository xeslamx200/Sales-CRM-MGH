"use server";
import type { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/server/supabase/server";
import { runAction, check, AppError, type ActionResult } from "@/server/action";
import { getViewer, isAdminOf, type Viewer } from "@/server/auth/viewer";
import { companyTz, localToUtc, recordCompany } from "@/server/crm";
import {
  activitySchema, taskBulkSchema, taskCompleteSchema, taskCreateSchema, taskEditSchema, taskReassignSchema, taskStatusSchema,
} from "@/schemas/crm";
import type { TablesInsert } from "@/types/database";

function revalidateRelated(d: { leadId?: string | null; contactId?: string | null }) {
  if (d.leadId) revalidatePath(`/leads/${d.leadId}`);
  if (d.contactId) revalidatePath(`/contacts/${d.contactId}`);
  revalidatePath("/tasks");
}

/** Calls, meetings, notes… The database sets actor_id to the session user. */
export async function logActivity(input: z.input<typeof activitySchema>): Promise<ActionResult<null>> {
  return runAction(activitySchema, input, async (d) => {
    const viewer = await getViewer();
    const supabase = await createClient();
    const occurredAt = localToUtc(d.occurredAt, companyTz(viewer, d.companyId)) ?? new Date().toISOString();
    const row = {
      company_id: d.companyId, type: d.type, lead_id: d.leadId, contact_id: d.contactId,
      occurred_at: occurredAt,
      duration_seconds: d.durationMinutes != null ? d.durationMinutes * 60 : null,
      outcome: d.outcome, body: d.body,
    } as TablesInsert<"activities">;
    check(await supabase.from("activities").insert(row));
    revalidateRelated(d);
    return null;
  });
}

/** A task can be given to somebody else only by an admin of that company (super admin included); everyone else's tasks are their own. */
function requireAdminToAssignOthers(viewer: Viewer, companyId: string, assignedTo: string | null | undefined) {
  if (assignedTo && assignedTo !== viewer.id && !isAdminOf(viewer, companyId)) throw new AppError("auth.forbidden");
}

export async function createTask(input: z.input<typeof taskCreateSchema>): Promise<ActionResult<null>> {
  return runAction(taskCreateSchema, input, async (d) => {
    const viewer = await getViewer();
    const supabase = await createClient();
    requireAdminToAssignOthers(viewer, d.companyId, d.assignedTo);
    const row = {
      company_id: d.companyId, title: d.title, description: d.description,
      // left empty, the task is dated when it is added, so it shows on that day in every by-date view
      due_at: localToUtc(d.dueAt, companyTz(viewer, d.companyId)) ?? new Date().toISOString(),
      priority: d.priority, assigned_to: d.assignedTo ?? viewer.id,
      lead_id: d.leadId, contact_id: d.contactId,
    } as TablesInsert<"tasks">; // created_by is set by the database
    check(await supabase.from("tasks").insert(row));
    revalidateRelated(d);
    return null;
  });
}

/**
 * The person who created a task (or a company admin) edits its title, description, priority and due date. The database refuses anyone else and refuses
 * a completed / canceled task; every edit is written to task_edits (old and new value) for the company's admins to read.
 */
export async function editTask(input: z.input<typeof taskEditSchema>): Promise<ActionResult<null>> {
  return runAction(taskEditSchema, input, async (d) => {
    const viewer = await getViewer();
    const supabase = await createClient();
    const cur = check(await supabase.from("tasks").select("company_id, created_by, status").eq("id", d.id).single());
    if (!cur) throw new AppError("task.not_found");
    if (cur.created_by !== viewer.id && !isAdminOf(viewer, cur.company_id)) throw new AppError("task.edit_forbidden");
    if (cur.status === "completed" || cur.status === "canceled") throw new AppError("task.edit_closed");
    const t = check(await supabase.from("tasks").update({
      title: d.title, description: d.description, priority: d.priority, due_at: localToUtc(d.dueAt, companyTz(viewer, cur.company_id)),
    }).eq("id", d.id).select("lead_id, contact_id").single());
    revalidateRelated({ leadId: t?.lead_id, contactId: t?.contact_id });
    return null;
  });
}

/** Completion is permanent; completed_at/completed_by are set by the database. */
export async function completeTask(input: z.input<typeof taskCompleteSchema>): Promise<ActionResult<null>> {
  return runAction(taskCompleteSchema, input, async ({ id, outcome }) => {
    const supabase = await createClient();
    const t = check(await supabase.from("tasks").update({ status: "completed", outcome })
      .eq("id", id).select("lead_id, contact_id").single());
    revalidateRelated({ leadId: t?.lead_id, contactId: t?.contact_id });
    return null;
  });
}

export async function setTaskStatus(input: z.input<typeof taskStatusSchema>): Promise<ActionResult<null>> {
  return runAction(taskStatusSchema, input, async ({ id, status }) => {
    const supabase = await createClient();
    const t = check(await supabase.from("tasks").update({ status }).eq("id", id)
      .select("lead_id, contact_id").single());
    revalidateRelated({ leadId: t?.lead_id, contactId: t?.contact_id });
    return null;
  });
}

/**
 * Complete or cancel several ticked tasks at once. No extra rights: the database applies to each row what it applies to a single task
 * (rows the person may not touch, or that are no longer open, are skipped). Returns how many tasks were changed.
 */
export async function bulkTasks(input: z.input<typeof taskBulkSchema>): Promise<ActionResult<{ count: number }>> {
  return runAction(taskBulkSchema, input, async ({ ids, action }) => {
    const supabase = await createClient();
    const rows = check(await supabase.from("tasks").update({ status: action === "complete" ? "completed" : "canceled" })
      .in("id", ids).in("status", ["open", "in_progress"]).select("lead_id, contact_id"));
    if (!rows || rows.length === 0) throw new AppError("task.not_found");
    for (const r of rows) revalidateRelated({ leadId: r.lead_id, contactId: r.contact_id });
    return { count: rows.length };
  });
}

export async function reassignTask(input: z.input<typeof taskReassignSchema>): Promise<ActionResult<null>> {
  return runAction(taskReassignSchema, input, async ({ id, assignedTo, dueAt }) => {
    const viewer = await getViewer();
    const supabase = await createClient();
    const companyId = await recordCompany(supabase, "tasks", id);
    requireAdminToAssignOthers(viewer, companyId, assignedTo);
    const t = check(await supabase.from("tasks").update({
      assigned_to: assignedTo, due_at: localToUtc(dueAt, companyTz(viewer, companyId)),
    }).eq("id", id).select("lead_id, contact_id").single());
    revalidateRelated({ leadId: t?.lead_id, contactId: t?.contact_id });
    return null;
  });
}
