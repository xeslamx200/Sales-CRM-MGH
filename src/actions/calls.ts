"use server";
import type { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/server/supabase/server";
import { runAction, check, must, AppError, type ActionResult } from "@/server/action";
import { phoneOrNull } from "@/server/crm";
import { phoneNeedle } from "@/lib/phone-search.ts";
import { normalizePhone } from "@/lib/phone.ts";
import { callOutcomeSchema, logCallSchema, searchCallContactsSchema } from "@/schemas/calls";

export type CallContact = { id: string; name: string; phone: string | null };

/** Contacts of the company matching a name or a number (the user's own access decides what is visible). */
export async function searchCallContacts(input: z.input<typeof searchCallContactsSchema>): Promise<ActionResult<CallContact[]>> {
  return runAction(searchCallContactsSchema, input, async (d) => {
    const supabase = await createClient();
    const needle = phoneNeedle(d.q);
    const safe = d.q.replace(/[%,()*]/g, " ").trim();
    const ors = [`full_name.ilike.*${safe}*`, ...(needle ? [`phone_e164.ilike.*${needle}*`] : [])];
    const { data, error } = await supabase.from("contacts").select("id, full_name, phone_e164").or(ors.join(",")).order("full_name").limit(8);
    if (error) throw error;
    return (data ?? []).map((c) => ({ id: c.id, name: c.full_name, phone: c.phone_e164 }));
  });
}

/**
 * Log one call as a "call" activity (so every report that counts calls counts it). A number that is not in the system becomes a contact:
 * an exact match links the existing one instead of duplicating it (the same database function the contacts page uses).
 */
export async function logCall(input: z.input<typeof logCallSchema>): Promise<ActionResult<{ contactId: string; created: boolean }>> {
  return runAction(logCallSchema, input, async (d) => {
    const supabase = await createClient();
    let contactId = d.contactId;
    let created = false;
    if (!contactId) {
      if (!d.phone) throw new AppError("call.phone_required");
      // a local number ("012…") takes the country the person picked; "+…" / "00…" keep their own code
      const parsed = d.countryCode ? normalizePhone(d.phone, d.countryCode) : null;
      const e164 = parsed ? (parsed.ok ? parsed.e164 : null) : phoneOrNull(d.phone);
      if (!e164) throw new AppError("phone.invalid");
      const [r] = must(await supabase.rpc("find_or_create_contact", { p_company_id: d.companyId, p_full_name: d.name || e164, p_phone_e164: e164 }));
      contactId = r.contact_id;
      created = !r.matched_existing;
    }
    check(await supabase.from("activities").insert({ company_id: d.companyId, type: "call", contact_id: contactId, outcome: d.outcome, body: d.note || null, occurred_at: new Date().toISOString() } as never));
    revalidatePath("/calls");
    if (created) revalidatePath("/contacts");
    return { contactId, created };
  });
}

/** Fix the outcome of a call you logged (the database lets only the person who logged it change it). */
export async function setCallOutcome(input: z.input<typeof callOutcomeSchema>): Promise<ActionResult<null>> {
  return runAction(callOutcomeSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.from("activities").update({ outcome: d.outcome }).eq("id", d.id).eq("type", "call").select("id").single());
    revalidatePath("/calls");
    return null;
  });
}
