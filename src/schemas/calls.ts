import { z } from "zod";
import { CALL_NOTE_MAX, CALL_OUTCOMES } from "../lib/calls.ts";
import { PHONE_COUNTRY_CODES } from "../lib/phone.ts";

export const logCallSchema = z.object({
  companyId: z.uuid(),
  /** An existing contact picked from the system, or null when the number was typed. */
  contactId: z.uuid().nullable(),
  phone: z.string().trim().max(40),
  /** Country of a number typed without "+" / "00" (picked by the person, never guessed). */
  countryCode: z.enum(PHONE_COUNTRY_CODES).optional(),
  name: z.string().trim().max(200),
  outcome: z.enum(CALL_OUTCOMES),
  /** What the customer is interested in, problems, remarks (optional). */
  note: z.string().trim().max(CALL_NOTE_MAX).optional(),
});
export const searchCallContactsSchema = z.object({ companyId: z.uuid(), q: z.string().trim().min(2).max(60) });
export const callOutcomeSchema = z.object({ id: z.uuid(), outcome: z.enum(CALL_OUTCOMES) });
