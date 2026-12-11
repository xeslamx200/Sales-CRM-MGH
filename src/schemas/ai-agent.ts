import { z } from "zod";

export const aiAccountSchema = z.object({ accountId: z.uuid(), enabled: z.boolean(), testMode: z.boolean() });

export const aiKnowledgeSaveSchema = z.object({
  id: z.uuid().nullable(),
  companyId: z.uuid(),
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(6000),
  kind: z.enum(["info", "rule"]),
  isActive: z.boolean(),
});
export type AiKnowledgeSaveInput = z.input<typeof aiKnowledgeSaveSchema>;

export const aiIdSchema = z.object({ id: z.uuid() });
export const aiResumeSchema = z.object({ conversationId: z.uuid() });
export const aiTrySchema = z.object({ companyId: z.uuid(), text: z.string().trim().min(1).max(1000) });
