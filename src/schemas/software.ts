import { z } from "zod";
import { MEETING_STATUSES, MEETING_ZONES, SOFTWARE_FILE_KINDS, SOFTWARE_STAGES, SOFTWARE_STATUSES, STOP_REASON_MAX } from "../lib/software.ts";

const count = z.number().int().min(0).max(1000);

export const softwareProjectSchema = z.object({
  id: z.uuid().nullable(),
  companyId: z.uuid(),
  clientName: z.string().trim().min(1).max(200),
  website: z.string().trim().max(300),
  staffCount: z.number().int().min(0).max(100000).nullable(),
  whatsappNumbers: count,
  instagramAccounts: count,
  messengerPages: count,
  otherChannels: z.string().trim().max(500),
  requirements: z.string().trim().max(4000),
  status: z.enum(SOFTWARE_STATUSES),
  ownerId: z.uuid().nullable(),
  /** Left out = keep the linked contact as it is. */
  contactId: z.uuid().nullable().optional(),
});

export const softwareIdSchema = z.object({ id: z.uuid() });
export const softwareDeliverableSetSchema = z.object({ id: z.uuid(), delivered: z.boolean(), note: z.string().trim().max(1000) });
export const softwareDeliverableAddSchema = z.object({ projectId: z.uuid(), stage: z.enum(SOFTWARE_STAGES), title: z.string().trim().min(1).max(200) });
export const softwareUploadSchema = z.object({ projectId: z.uuid(), filename: z.string().trim().min(1).max(200), mimeType: z.string().max(120), size: z.number().int().positive() });
export const softwareFileAddSchema = z.object({
  projectId: z.uuid(),
  deliverableId: z.uuid().nullable(),
  kind: z.enum(SOFTWARE_FILE_KINDS),
  title: z.string().trim().min(1).max(200),
  path: z.string().max(400).nullable(),
  url: z.string().trim().max(1000).nullable(),
  mimeType: z.string().max(120).nullable(),
});
export const softwareMemberSchema = z.object({ companyId: z.uuid(), userId: z.uuid(), enabled: z.boolean(), team: z.boolean() });

const zone = z.string().refine((v) => MEETING_ZONES.some((m) => m.tz === v));
export const softwareMeetingSchema = z.object({
  id: z.uuid().nullable(),
  projectId: z.uuid(),
  /** "YYYY-MM-DDTHH:mm", read in `enteredIn`. */
  local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  enteredIn: zone,
  clientTz: zone,
  title: z.string().trim().max(200),
  note: z.string().trim().max(1000),
  status: z.enum(MEETING_STATUSES),
});
export const softwareTeamSchema = z.object({ companyId: z.uuid(), teamId: z.uuid().nullable() });
/** Stop (on hold / canceled, with a reason) or resume a project. */
export const softwareStatusSchema = z.object({ id: z.uuid(), status: z.enum(SOFTWARE_STATUSES), reason: z.string().trim().max(STOP_REASON_MAX) });
/** Who on the software team works on a project (the whole list; empty = nobody yet). */
export const softwareAssigneesSchema = z.object({ projectId: z.uuid(), userIds: z.array(z.uuid()).max(20) });
