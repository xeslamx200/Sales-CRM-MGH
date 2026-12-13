import { z } from "zod";
import { TEXT_POSITIONS } from "../lib/quick-replies.ts";

export const quickReplyFileSchema = z.object({
  path: z.string().max(400),
  mimeType: z.string().max(120),
  filename: z.string().trim().min(1).max(200),
  size: z.number().int().positive(),
});

export const quickReplySaveSchema = z.object({
  id: z.uuid().nullable(),
  companyId: z.uuid(),
  title: z.string().trim().min(1).max(80),
  body: z.string().max(4096),
  files: z.array(quickReplyFileSchema).max(10),
  textPosition: z.enum(TEXT_POSITIONS),
  isActive: z.boolean(),
});
export type QuickReplySaveInput = z.input<typeof quickReplySaveSchema>;

export const quickReplyPrepareSchema = z.object({
  companyId: z.uuid(),
  filename: z.string().trim().min(1).max(200),
  mimeType: z.string().max(120),
  size: z.number().int().positive(),
});

export const quickReplySendSchema = z.object({ conversationId: z.uuid(), quickReplyId: z.uuid(), clientRequestId: z.uuid() });
