import { z } from "zod";
import { SOFTWARE_FILE_KINDS, SOFTWARE_STAGES, SOFTWARE_STATUSES } from "../lib/software.ts";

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
