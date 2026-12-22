import { z } from "zod";
import { CALL_OUTCOMES } from "../lib/calls.ts";

export const logCallSchema = z.object({
  companyId: z.uuid(),
  /** An existing contact picked from the system, or null when the number was typed. */
  contactId: z.uuid().nullable(),
  phone: z.string().trim().max(40),
  name: z.string().trim().max(200),
  outcome: z.enum(CALL_OUTCOMES),
});
export const searchCallContactsSchema = z.object({ companyId: z.uuid(), q: z.string().trim().min(2).max(60) });
export const callOutcomeSchema = z.object({ id: z.uuid(), outcome: z.enum(CALL_OUTCOMES) });
