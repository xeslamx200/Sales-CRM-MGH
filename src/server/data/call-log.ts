import "server-only";
import type { ServerClient } from "@/server/supabase/server";
import { dayBounds } from "@/server/crm";

export type CallLogRow = {
  id: string;
  actorId: string;
  contactId: string | null;
  occurredAt: string;
  outcome: string | null;
  note: string | null;
  contactName: string | null;
  phone: string | null;
};

export const CALL_LOG_LIMIT = 3000;

/**
 * The calls logged in a period (inclusive company-time dates), oldest first, with their outcome and note. Runs with the user's own session:
 * the database shows a salesperson only their own calls and a manager those of the people they manage.
 */
export async function loadCallLog(supabase: ServerClient, opts: { companyId: string; from: string; to: string; tz: string; userId?: string | null; newestFirst?: boolean }): Promise<{ rows: CallLogRow[]; truncated: boolean }> {
  let q = supabase.from("activities")
    .select("id, actor_id, contact_id, occurred_at, outcome, body, contact:contacts(full_name, phone_e164)")
    .eq("company_id", opts.companyId).eq("type", "call")
    .gte("occurred_at", dayBounds(opts.from, opts.tz).start).lt("occurred_at", dayBounds(opts.to, opts.tz).end)
    .order("occurred_at", { ascending: !opts.newestFirst }).limit(CALL_LOG_LIMIT);
  if (opts.userId) q = q.eq("actor_id", opts.userId);
  const { data, error } = await q;
  if (error) throw error;
  const rows = (data ?? []).map((r) => ({
    id: r.id, actorId: r.actor_id, contactId: r.contact_id, occurredAt: r.occurred_at, outcome: r.outcome, note: r.body,
    contactName: r.contact?.full_name ?? null, phone: r.contact?.phone_e164 ?? null,
  }));
  return { rows, truncated: rows.length >= CALL_LOG_LIMIT };
}
