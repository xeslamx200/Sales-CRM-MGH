import "server-only";
import { createAdminClient } from "@/server/supabase/admin";
import { serverEnv } from "@/server/env";
import { mapKapsoMessage, unifyIdentities, type HistoryRow } from "@/lib/kapso/history.ts";
import { keepCustomer, type LookupQuery } from "@/lib/kapso/lookup.ts";
import { copyMediaFiles, MEDIA_TYPES } from "@/server/whatsapp/history-sync";
import type { Json } from "@/types/database";

/**
 * "Look up a WhatsApp number or username" (inbox, admins and sales managers): for every WhatsApp number of the caller's companies, find the customer's
 * chat in the CRM; on a real Kapso number, also read the customer's messages from Kapso (what Kapso received, including the history synced from the
 * WhatsApp Business app when the number was connected), store the ones the CRM does not have through public.kapso_import_history (migration 997: no
 * lead, no notification, unread counters untouched, a new chat stays unassigned) and copy their files (no videos). Running it again is safe.
 *   - by phone   : Kapso's message list filtered by the customer's phone (a partial match; only the exact number is kept).
 *   - by username: the CRM does not store usernames (they can change), so Kapso's conversation list of each number is read and compared with the
 *                  username Kapso has NOW (no case); the messages of the matching conversations are then read by conversation.
 * The caller's permission is checked by the action. Never logs message text, names, numbers or usernames.
 */

const KAPSO = process.env.KAPSO_PLATFORM_URL ?? "https://api.kapso.ai";
const MAX_PAGES = 30;            // 3,000 messages per number per run; a longer chat continues on the next run
const MAX_CONV_PAGES = 60;       // 6,000 conversations scanned per number for a username
const BUDGET_MS = 45_000;        // the whole lookup stays inside the 60-second function limit

export type LookupStatus = "found" | "pulled" | "none" | "partial" | "error";
export type LookupResult = {
  accountId: string; name: string; phone: string | null; kapso: boolean; status: LookupStatus;
  added: number; files: number; conversationId: string | null; customer: string | null; messages: number | null; rateLimited?: boolean;
};

type Admin = ReturnType<typeof createAdminClient>;
type Identity = { digits: string | null; bsuid: string | null };
class RateLimited extends Error {}

async function crmConversation(admin: Admin, accountId: string, id: Identity) {
  const sel = "id, contact:contacts!conversations_contact_id_fkey(full_name, phone_e164)";
  if (id.digits) {
    const byWa = await admin.from("conversations").select(sel).eq("whatsapp_account_id", accountId).eq("customer_wa_id", id.digits).maybeSingle();
    if (byWa.data) return byWa.data;
  }
  if (id.bsuid) {
    const byBs = await admin.from("conversations").select(sel).eq("whatsapp_account_id", accountId).eq("customer_bsuid", id.bsuid).maybeSingle();
    if (byBs.data) return byBs.data;
  }
  if (id.digits) {
    const byPhone = await admin.from("conversations").select("id, contact:contacts!conversations_contact_id_fkey!inner(full_name, phone_e164)")
      .eq("whatsapp_account_id", accountId).eq("contact.phone_e164", `+${id.digits}`).order("last_message_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    if (byPhone.data) return byPhone.data;
  }
  return null;
}

type Page = { data: Record<string, unknown>[]; next: string | null };
async function kapsoPage(apiKey: string, path: "messages" | "conversations", params: Record<string, string>, cursor: string | null): Promise<Page> {
  const u = new URL(`${KAPSO}/platform/v1/whatsapp/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("limit", "100");
  if (cursor) u.searchParams.set("after", cursor);
  const r = await fetch(u, { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 429) throw new RateLimited();
  if (!r.ok) throw new Error(`kapso_http_${r.status}`);
  const j = (await r.json()) as { data?: Record<string, unknown>[]; paging?: { next?: string | null; cursors?: { after?: string | null } } };
  const data = j.data ?? [];
  return { data, next: data.length && j.paging?.next ? (j.paging?.cursors?.after ?? null) : null };
}

/** Every page of a Kapso list, bounded by pages and time. complete = false when a bound cut it short. */
async function kapsoAll(apiKey: string, path: "messages" | "conversations", params: Record<string, string>, maxPages: number, deadline: number, stop?: (page: Record<string, unknown>[]) => boolean) {
  const out: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  for (let page = 0; ; page++) {
    if (page >= maxPages || Date.now() > deadline) return { data: out, complete: false };
    const p = await kapsoPage(apiKey, path, params, cursor);
    out.push(...p.data);
    if (stop?.(p.data)) return { data: out, complete: true };
    cursor = p.next;
    if (!cursor) return { data: out, complete: true };
  }
}

export async function lookupNumber(query: LookupQuery, companyIds: string[] | null): Promise<LookupResult[]> {
  const admin = createAdminClient();
  const t0 = Date.now();
  const deadline = t0 + BUDGET_MS;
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
    // the identity in the CRM: the phone is known for a phone search; for a username it comes from Kapso's conversation
    const ids: Identity[] = query.kind === "phone" ? [{ digits: query.digits, bsuid: null }] : [];
    let before = query.kind === "phone" ? await crmConversation(admin, acc.id, ids[0]) : null;
    let complete = true;
    if (kapso && Date.now() < deadline) {
      try {
        apiKey ??= serverEnv("kapsoApi").KAPSO_API_KEY;
        const pn = acc.phone_number_id as string;
        let raw: Record<string, unknown>[] = [];
        let items: { row: HistoryRow; cid: string | null }[] = [];
        if (query.kind === "phone") {
          const got = await kapsoAll(apiKey, "messages", { phone_number_id: pn, phone_number: query.digits }, MAX_PAGES, deadline);
          complete = got.complete;
          for (const m of got.data) { const x = mapKapsoMessage(m); if (!("skip" in x)) items.push(x); }
          items = keepCustomer(items, query.digits);
          raw = got.data;
        } else {
          const match = (c: Record<string, unknown>) => typeof c.username === "string" && c.username.toLowerCase() === query.username;
          const convs = await kapsoAll(apiKey, "conversations", { phone_number_id: pn }, MAX_CONV_PAGES, deadline);
          const hits = convs.data.filter(match);
          if (!convs.complete && hits.length === 0) complete = false;
          for (const c of hits) {
            const digits = typeof c.phone_number === "string" ? c.phone_number.replace(/\D/g, "") || null : null;
            const bsuid = typeof c.business_scoped_user_id === "string" ? c.business_scoped_user_id : null;
            ids.push({ digits, bsuid });
            before ??= await crmConversation(admin, acc.id, { digits, bsuid });
            const got = await kapsoAll(apiKey, "messages", { conversation_id: String(c.id) }, MAX_PAGES, deadline);
            if (!got.complete) complete = false;
            for (const m of got.data) { const x = mapKapsoMessage(m); if (!("skip" in x)) items.push(x); }
            raw.push(...got.data);
          }
        }
        const rows = unifyIdentities(items);
        for (let i = 0; i < rows.length; i += 2000) {
          const { data, error: e } = await admin.rpc("kapso_import_history", { p_phone_number_id: pn, p_rows: rows.slice(i, i + 2000) as unknown as Json });
          if (e) throw e;
          res.added += (data as { inserted: number }).inserted;
        }
        const keptIds = new Set(items.map((x) => x.row.id));
        const media = raw.filter((m) => keptIds.has(String(m.id)) && MEDIA_TYPES.has(String(m.type)));
        if (media.length) res.files = (await copyMediaFiles(admin, apiKey, pn, media, deadline + 10_000)).copied;
      } catch (err) {
        if (err instanceof RateLimited) { res.rateLimited = true; complete = false; }
        else {
          console.warn("[number-lookup] kapso read failed", { code: err instanceof Error ? err.message.slice(0, 40) : "error" });
          res.status = "error";
        }
      }
    }
    let after = null;
    for (const id of ids) { after = await crmConversation(admin, acc.id, id); if (after) break; }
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
