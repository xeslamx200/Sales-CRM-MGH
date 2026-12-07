import "server-only";
import { createAdminClient } from "@/server/supabase/admin";
import { serverEnv } from "@/server/env";
import { mapKapsoMessage, unifyIdentities, type HistoryRow } from "@/lib/kapso/history.ts";
import { keepCustomer } from "@/lib/kapso/lookup.ts";
import { copyMediaFiles, MEDIA_TYPES } from "@/server/whatsapp/history-sync";
import type { Json } from "@/types/database";

/**
 * "Look up a WhatsApp number" (inbox, admins and sales managers): for every WhatsApp number of the caller's companies, find the customer's chat in the CRM; on a real
 * Kapso number, also read the customer's messages from Kapso (what Kapso received, including the history synced from the WhatsApp Business app when
 * the number was connected), store the ones the CRM does not have through public.kapso_import_history (migration 997: no lead, no notification, unread
 * counters untouched, a new chat stays unassigned) and copy their files (no videos). Running it again is safe: nothing is stored twice.
 * The caller's permission is checked by the action. Never logs message text, names or numbers.
 */

const KAPSO = process.env.KAPSO_PLATFORM_URL ?? "https://api.kapso.ai";
const MAX_PAGES = 30;            // 3,000 messages per number per run; a longer chat continues on the next run
const BUDGET_MS = 45_000;        // the whole lookup stays inside the 60-second function limit

export type LookupStatus = "found" | "pulled" | "none" | "partial" | "error";
export type LookupResult = {
  accountId: string; name: string; phone: string | null; kapso: boolean; status: LookupStatus;
  added: number; files: number; conversationId: string | null; customer: string | null; messages: number | null; rateLimited?: boolean;
};

type Admin = ReturnType<typeof createAdminClient>;

async function crmConversation(admin: Admin, accountId: string, digits: string) {
  const byWa = await admin.from("conversations").select("id, contact:contacts!conversations_contact_id_fkey(full_name, phone_e164)")
    .eq("whatsapp_account_id", accountId).eq("customer_wa_id", digits).maybeSingle();
  if (byWa.data) return byWa.data;
  const byPhone = await admin.from("conversations").select("id, contact:contacts!conversations_contact_id_fkey!inner(full_name, phone_e164)")
    .eq("whatsapp_account_id", accountId).eq("contact.phone_e164", `+${digits}`).order("last_message_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  return byPhone.data ?? null;
}

export async function lookupNumber(digits: string, companyIds: string[] | null): Promise<LookupResult[]> {
  const admin = createAdminClient();
  const t0 = Date.now();
  let q = admin.from("whatsapp_accounts").select("id, display_name, phone_e164, provider, environment, phone_number_id, default_company_id")
    .neq("status", "disabled").order("display_name");
  if (companyIds) q = q.in("default_company_id", companyIds.length ? companyIds : ["00000000-0000-0000-0000-000000000000"]);
  const { data: accounts, error } = await q;
  if (error) throw error;
  let apiKey: string | null = null;
  const results: LookupResult[] = [];

  for (const acc of accounts ?? []) {
    const kapso = acc.provider === "kapso" && acc.environment === "production" && Boolean(acc.phone_number_id);
    const res: LookupResult = { accountId: acc.id, name: acc.display_name, phone: acc.phone_e164, kapso, status: "none", added: 0, files: 0, conversationId: null, customer: null, messages: null };
    const before = await crmConversation(admin, acc.id, digits);
    let complete = true;
    if (kapso && Date.now() - t0 < BUDGET_MS) {
      try {
        apiKey ??= serverEnv("kapsoApi").KAPSO_API_KEY;
        const pn = acc.phone_number_id as string;
        const raw: Record<string, unknown>[] = [];
        let cursor: string | null = null;
        for (let page = 0; ; page++) {
          if (page >= MAX_PAGES || Date.now() - t0 > BUDGET_MS) { complete = false; break; }
          const u = new URL(`${KAPSO}/platform/v1/whatsapp/messages`);
          u.searchParams.set("phone_number_id", pn);
          u.searchParams.set("phone_number", digits);
          u.searchParams.set("limit", "100");
          if (cursor) u.searchParams.set("after", cursor);
          const r = await fetch(u, { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(20_000) });
          if (r.status === 429) { res.rateLimited = true; complete = false; break; }
          if (!r.ok) throw new Error(`kapso_http_${r.status}`);
          const j = (await r.json()) as { data?: Record<string, unknown>[]; paging?: { next?: string | null; cursors?: { after?: string | null } } };
          const data = j.data ?? [];
          raw.push(...data);
          cursor = data.length && j.paging?.next ? (j.paging?.cursors?.after ?? null) : null;
          if (!cursor) break;
        }
        const items: { row: HistoryRow; cid: string | null }[] = [];
        for (const m of raw) { const x = mapKapsoMessage(m); if (!("skip" in x)) items.push(x); }
        const kept = keepCustomer(items, digits);
        const rows = unifyIdentities(kept);
        for (let i = 0; i < rows.length; i += 2000) {
          const { data, error: e } = await admin.rpc("kapso_import_history", { p_phone_number_id: pn, p_rows: rows.slice(i, i + 2000) as unknown as Json });
          if (e) throw e;
          res.added += (data as { inserted: number }).inserted;
        }
        const keptIds = new Set(kept.map((x) => x.row.id));
        const media = raw.filter((m) => keptIds.has(String(m.id)) && MEDIA_TYPES.has(String(m.type)));
        if (media.length) res.files = (await copyMediaFiles(admin, apiKey, pn, media, t0 + BUDGET_MS + 10_000)).copied;
      } catch (err) {
        console.warn("[number-lookup] kapso read failed", { code: err instanceof Error ? err.message.slice(0, 40) : "error" });
        res.status = "error";
      }
    }
    const after = await crmConversation(admin, acc.id, digits);
    if (after) {
      res.conversationId = after.id;
      res.customer = after.contact?.full_name ?? null;
      const { count } = await admin.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", after.id);
      res.messages = count ?? null;
    }
    if (res.status !== "error") {
      res.status = !complete ? "partial" : !after ? "none" : !before || res.added > 0 ? "pulled" : "found";
    }
    results.push(res);
  }
  return results;
}
