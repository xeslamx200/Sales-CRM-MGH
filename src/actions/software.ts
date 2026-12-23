"use server";
import { revalidatePath } from "next/cache";
import { runAction, check, type ActionResult } from "@/server/action";
import { createClient } from "@/server/supabase/server";
import {
  softwareDeliverableAddSchema, softwareDeliverableSetSchema, softwareFileAddSchema, softwareIdSchema, softwareMeetingSchema, softwareMemberSchema, softwareAssigneesSchema, softwareProjectSchema, softwareStatusSchema, softwareTeamSchema, softwareUploadSchema,
} from "@/schemas/software";
import {
  addSoftwareFileServer, deleteSoftwareFileServer, deleteSoftwareProjectServer, prepareSoftwareUpload as prepareUpload, saveSoftwareProjectServer,
} from "@/server/software";
import { zonedLocalToUtc } from "@/lib/dates/zoned.ts";
import { AppError } from "@/server/action";
import type { z } from "zod";

const refresh = (projectId?: string) => { revalidatePath("/software"); if (projectId) revalidatePath(`/software/${projectId}`); };

export async function saveSoftwareProject(input: z.input<typeof softwareProjectSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(softwareProjectSchema, input, async (d) => { const id = await saveSoftwareProjectServer(d); refresh(id); return { id }; });
}

/** Stop or resume a project: the database lets only the software team or a company admin do it, and wants a reason to stop. */
export async function setSoftwareProjectStatus(input: z.input<typeof softwareStatusSchema>): Promise<ActionResult<null>> {
  return runAction(softwareStatusSchema, input, async (d) => {
    check(await (await createClient()).rpc("set_software_project_status", { p_id: d.id, p_status: d.status, p_reason: d.reason || null }));
    refresh(d.id);
    return null;
  });
}

/** Put software team people on a project (or take them off): the database lets only the software team or a company admin do it. */
export async function setSoftwareAssignees(input: z.input<typeof softwareAssigneesSchema>): Promise<ActionResult<null>> {
  return runAction(softwareAssigneesSchema, input, async (d) => {
    check(await (await createClient()).rpc("set_software_assignees", { p_project_id: d.projectId, p_user_ids: d.userIds }));
    refresh(d.projectId);
    return null;
  });
}

export async function deleteSoftwareProject(input: z.input<typeof softwareIdSchema>): Promise<ActionResult<null>> {
  return runAction(softwareIdSchema, input, async (d) => { await deleteSoftwareProjectServer(d.id); refresh(); return null; });
}

export async function setSoftwareDeliverable(input: z.input<typeof softwareDeliverableSetSchema> & { projectId: string }): Promise<ActionResult<null>> {
  return runAction(softwareDeliverableSetSchema, input, async (d) => {
    check(await (await createClient()).rpc("set_software_deliverable", { p_id: d.id, p_delivered: d.delivered, p_note: d.note }));
    refresh(input.projectId);
    return null;
  });
}

export async function addSoftwareDeliverable(input: z.input<typeof softwareDeliverableAddSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(softwareDeliverableAddSchema, input, async (d) => {
    const id = check(await (await createClient()).rpc("add_software_deliverable", { p_project_id: d.projectId, p_stage: d.stage, p_title: d.title })) as string;
    refresh(d.projectId);
    return { id };
  });
}

export async function deleteSoftwareDeliverable(input: z.input<typeof softwareIdSchema> & { projectId: string }): Promise<ActionResult<null>> {
  return runAction(softwareIdSchema, input, async (d) => {
    check(await (await createClient()).rpc("delete_software_deliverable", { p_id: d.id }));
    refresh(input.projectId);
    return null;
  });
}

export async function prepareSoftwareUpload(input: z.input<typeof softwareUploadSchema>): Promise<ActionResult<{ path: string; token: string }>> {
  return runAction(softwareUploadSchema, input, (d) => prepareUpload(d));
}

export async function addSoftwareFile(input: z.input<typeof softwareFileAddSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(softwareFileAddSchema, input, async (d) => { const id = await addSoftwareFileServer(d); refresh(d.projectId); return { id }; });
}

export async function deleteSoftwareFile(input: z.input<typeof softwareIdSchema> & { projectId: string }): Promise<ActionResult<null>> {
  return runAction(softwareIdSchema, input, async (d) => { await deleteSoftwareFileServer(d.id); refresh(input.projectId); return null; });
}

/** The owner (company admin) chooses who may open the section; the database refuses everybody else. */
export async function setSoftwareMember(input: z.input<typeof softwareMemberSchema>): Promise<ActionResult<null>> {
  return runAction(softwareMemberSchema, input, async (d) => {
    check(await (await createClient()).rpc("set_software_member", { p_company_id: d.companyId, p_user_id: d.userId, p_enabled: d.enabled, p_team: d.team }));
    refresh();
    return null;
  });
}

/** Add or edit a meeting: the wall-clock time is read in the zone it was typed in and stored as one instant. */
export async function saveSoftwareMeeting(input: z.input<typeof softwareMeetingSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(softwareMeetingSchema, input, async (d) => {
    const at = zonedLocalToUtc(d.local, d.enteredIn);
    if (!at) throw new AppError("software.invalid");
    const id = check(await (await createClient()).rpc("save_software_meeting", {
      p_id: d.id as string, p_project_id: d.projectId, p_starts_at: at, p_client_tz: d.clientTz, p_title: d.title, p_note: d.note, p_status: d.status,
    })) as string;
    refresh(d.projectId);
    return { id };
  });
}

export async function deleteSoftwareMeeting(input: z.input<typeof softwareIdSchema> & { projectId: string }): Promise<ActionResult<null>> {
  return runAction(softwareIdSchema, input, async (d) => {
    check(await (await createClient()).rpc("delete_software_meeting", { p_id: d.id }));
    refresh(input.projectId);
    return null;
  });
}

/** The owner chooses which CRM team is the software team (its leader and members get in automatically). */
export async function setSoftwareTeam(input: z.input<typeof softwareTeamSchema>): Promise<ActionResult<null>> {
  return runAction(softwareTeamSchema, input, async (d) => {
    check(await (await createClient()).rpc("set_software_team", { p_company_id: d.companyId, p_team_id: d.teamId as string }));
    refresh();
    return null;
  });
}
