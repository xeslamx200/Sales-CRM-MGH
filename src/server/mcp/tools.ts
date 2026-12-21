import "server-only";
import { z } from "zod";
import { defineTool, ToolError, type McpTool } from "@/lib/mcp/protocol.ts";
import type { McpCompany, McpContext } from "./auth";
import { zonedDayStart } from "@/lib/mcp/dates.ts";
import type { TablesInsert } from "@/types/database";

const LIMIT = z.number().int().min(1).max(50).default(20);
const COMPANY = z.string().max(80).optional().describe("Company name or slug. Omit to use all the companies you manage.");
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
const UUID = z.uuid();
const clip = (s: string | null | undefined, n = 600) => (s && s.length > n ? `${s.slice(0, n)}…` : (s ?? ""));
const json = (v: unknown) => JSON.stringify(v, null, 1);

function pick(ctx: McpContext, wanted?: string, required = false): McpCompany[] {
  if (!wanted) {
    if (required && ctx.companies.length > 1) throw new ToolError(`Say which company: ${ctx.companies.map((c) => c.slug).join(", ")}`);
    return ctx.companies;
  }
  const w = wanted.trim().toLowerCase();
  const hit = ctx.companies.filter((c) => c.slug.toLowerCase() === w || c.name.toLowerCase() === w || c.name.toLowerCase().includes(w));
  if (hit.length !== 1) throw new ToolError(`Unknown or ambiguous company "${wanted}". You manage: ${ctx.companies.map((c) => c.slug).join(", ")}`);
  return hit;
}
const when = (iso: string | null | undefined, tz: string) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, dateStyle: "short", timeStyle: "short", hour12: false }).format(new Date(iso)) : null;
const tzOf = (ctx: McpContext, companyId: string) => ctx.companies.find((c) => c.id === companyId)?.timezone ?? "UTC";
const check = <T>(res: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (res.error) throw new ToolError("The CRM refused or could not complete this request.");
  if (res.data == null) throw new ToolError("Nothing found, or you are not allowed to see it.");
  return res.data as NonNullable<T>;
};

const tools: McpTool<McpContext>[] = [
  defineTool({
    name: "list_companies", title: "List my companies", readOnly: true,
    description: "The companies you manage through this connection, with your role and time zone.",
    schema: z.object({}),
    run: async (ctx) => json(ctx.companies.map((c) => ({ name: c.name, slug: c.slug, role: c.role, timezone: c.timezone }))),
  }),

  defineTool({
    name: "search_conversations", title: "Search WhatsApp conversations", readOnly: true,
    description: "Find WhatsApp conversations by customer name or phone number (most recent first). Returns ids to use with get_conversation.",
    schema: z.object({
      query: z.string().max(80).optional().describe("Part of the customer's name or phone number."),
      company: COMPANY, status: z.enum(["open", "pending", "resolved"]).optional(), limit: LIMIT,
    }),
    run: async (ctx, a) => {
      const companies = pick(ctx, a.company);
      let q = ctx.db.from("conversations")
        .select("id, company_id, status, unread_count, last_message_at, last_inbound_at, owner_id, contact:contacts!conversations_contact_id_fkey!inner(full_name, phone_e164)")
        .in("company_id", companies.map((c) => c.id)).eq("is_simulated", false).order("last_message_at", { ascending: false, nullsFirst: false }).limit(a.limit);
      if (a.status) q = q.eq("status", a.status);
      const term = a.query?.trim().replace(/[%,()*\\]/g, " ");
      if (term) q = q.or(`full_name.ilike.%${term}%,phone_e164.ilike.%${term}%`, { referencedTable: "contact" });
      const rows = check(await q);
      return json(rows.map((r) => ({
        conversation_id: r.id, company: companies.find((c) => c.id === r.company_id)?.slug, customer: r.contact?.full_name, phone: r.contact?.phone_e164,
        status: r.status, unread: r.unread_count, last_message: when(r.last_message_at, tzOf(ctx, r.company_id)), owner_id: r.owner_id,
      })));
    },
  }),

  defineTool({
    name: "get_conversation", title: "Read a conversation", readOnly: true,
    description: "The latest messages of one WhatsApp conversation (oldest first) and its internal notes. 'from' says who wrote: customer, crm_user (sent from the CRM) or phone_app (typed on the company phone).",
    schema: z.object({ conversation_id: UUID, messages: z.number().int().min(1).max(100).default(30) }),
    run: async (ctx, a) => {
      const conv = check(await ctx.db.from("conversations").select("id, company_id, status, contact:contacts!conversations_contact_id_fkey(full_name, phone_e164)").eq("id", a.conversation_id).maybeSingle());
      const tz = tzOf(ctx, conv.company_id);
      if (!ctx.companies.some((c) => c.id === conv.company_id)) throw new ToolError("Nothing found, or you are not allowed to see it.");
      const [msgs, notes] = await Promise.all([
        ctx.db.from("messages").select("direction, message_type, body, sent_at, sent_by, status").eq("conversation_id", a.conversation_id).eq("is_simulated", false)
          .order("sent_at", { ascending: false }).limit(a.messages),
        ctx.db.from("conversation_notes").select("body, created_at").eq("conversation_id", a.conversation_id).order("created_at", { ascending: false }).limit(10),
      ]);
      return json({
        customer: conv.contact?.full_name, phone: conv.contact?.phone_e164, status: conv.status,
        messages: check(msgs).reverse().map((m) => ({
          at: when(m.sent_at, tz), from: m.direction === "inbound" ? "customer" : m.sent_by ? "crm_user" : "phone_app",
          type: m.message_type, text: clip(m.body), ...(m.status === "failed" ? { failed: true } : {}),
        })),
        internal_notes: check(notes).map((n) => ({ at: when(n.created_at, tz), text: clip(n.body) })),
      });
    },
  }),

  defineTool({
    name: "list_tasks", title: "List tasks", readOnly: true,
    description: "Tasks of the companies you manage, soonest due first. Filter by status, assignee name or the day they are due.",
    schema: z.object({
      company: COMPANY, status: z.enum(["open", "in_progress", "completed", "canceled"]).optional(),
      assignee: z.string().max(80).optional().describe("Part of the assignee's name."), due_on: DAY.optional(), limit: LIMIT,
    }),
    run: async (ctx, a) => {
      const companies = pick(ctx, a.company);
      let q = ctx.db.from("tasks").select("id, company_id, title, status, priority, due_at, assigned_to, completed_at, outcome")
        .in("company_id", companies.map((c) => c.id)).order("due_at", { ascending: true, nullsFirst: false }).limit(a.limit);
      if (a.status) q = q.eq("status", a.status);
      if (a.due_on) {
        const tz = companies[0]!.timezone;
        const start = zonedDayStart(a.due_on, tz);
        q = q.gte("due_at", start.toISOString()).lt("due_at", new Date(start.getTime() + 24 * 3600_000).toISOString());
      }
      if (a.assignee) {
        const names = check(await ctx.db.from("profiles").select("id").ilike("full_name", `%${a.assignee.replace(/[%,()*\\]/g, " ")}%`).limit(20));
        q = q.in("assigned_to", names.length ? names.map((p) => p.id) : ["00000000-0000-0000-0000-000000000000"]);
      }
      const rows = check(await q);
      const people = check(await ctx.db.from("profiles").select("id, full_name").in("id", [...new Set(rows.map((r) => r.assigned_to).filter((x): x is string => !!x))]));
      const name = new Map(people.map((p) => [p.id, p.full_name]));
      return json(rows.map((r) => ({
        task_id: r.id, company: companies.find((c) => c.id === r.company_id)?.slug, title: r.title, status: r.status, priority: r.priority,
        due: when(r.due_at, tzOf(ctx, r.company_id)), assignee: r.assigned_to ? name.get(r.assigned_to) ?? null : null,
        ...(r.completed_at ? { completed: when(r.completed_at, tzOf(ctx, r.company_id)), outcome: clip(r.outcome, 300) } : {}),
      })));
    },
  }),

  defineTool({
    name: "whatsapp_activity", title: "Employees' WhatsApp activity", readOnly: true,
    description: "Per employee over a period (company time zone): chats handled (new vs follow-up), messages sent from the CRM and from the phone app, customer messages.",
    schema: z.object({ company: COMPANY, from: DAY, to: DAY.optional().describe("Defaults to 'from' (one day).") }),
    run: async (ctx, a) => {
      const [company] = pick(ctx, a.company, true);
      const rows = check(await ctx.db.rpc("report_whatsapp_work", { p_company_id: company!.id, p_from: a.from, p_to: a.to ?? a.from }));
      const people = check(await ctx.db.from("profiles").select("id, full_name").in("id", rows.map((r) => r.user_id)));
      const name = new Map(people.map((p) => [p.id, p.full_name]));
      return json(rows.map((r) => ({
        employee: name.get(r.user_id) ?? r.user_id, chats: r.chats, new_chats: r.new_chats, follow_ups: r.follow_ups,
        crm_messages: r.msgs_crm, phone_messages: r.msgs_phone, customer_messages: r.customer_msgs,
        first: when(r.first_at, company!.timezone), last: when(r.last_at, company!.timezone),
      })));
    },
  }),

  defineTool({
    name: "list_bookings", title: "List workshop bookings", readOnly: true,
    description: "Workshop bookings (newest first) with customer, workshop, price and status.",
    schema: z.object({ company: COMPANY, from: DAY.optional().describe("Created on or after this day."), limit: LIMIT }),
    run: async (ctx, a) => {
      const companies = pick(ctx, a.company);
      let q = ctx.db.from("workshop_bookings").select("id, company_id, contact_id, offering_id, status, final_price, currency, payment_mode, attendance, session_date, created_at")
        .in("company_id", companies.map((c) => c.id)).order("created_at", { ascending: false }).limit(a.limit);
      if (a.from) q = q.gte("created_at", zonedDayStart(a.from, companies[0]!.timezone).toISOString());
      const rows = check(await q);
      const [contacts, offerings] = await Promise.all([
        ctx.db.from("contacts").select("id, full_name").in("id", [...new Set(rows.map((r) => r.contact_id))]),
        ctx.db.from("company_offerings").select("id, name").in("id", [...new Set(rows.map((r) => r.offering_id))]),
      ]);
      const cn = new Map(check(contacts).map((c) => [c.id, c.full_name]));
      const on = new Map(check(offerings).map((o) => [o.id, o.name]));
      return json(rows.map((r) => ({
        booking_id: r.id, company: companies.find((c) => c.id === r.company_id)?.slug, customer: cn.get(r.contact_id), workshop: on.get(r.offering_id),
        status: r.status, price: `${r.final_price} ${r.currency}`, payment: r.payment_mode, attendance: r.attendance, session_date: r.session_date,
        created: when(r.created_at, tzOf(ctx, r.company_id)),
      })));
    },
  }),

  defineTool({
    name: "create_task", title: "Create a task for me", readOnly: false,
    description: "Create a task assigned to YOU (the signed-in person). It cannot assign tasks to others.",
    schema: z.object({
      company: COMPANY, title: z.string().trim().min(1).max(200), description: z.string().max(2000).optional(),
      due_at: z.iso.datetime({ offset: true }).optional().describe("ISO 8601 with offset, e.g. 2026-12-23T10:00:00+02:00."),
      priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"), contact_id: UUID.optional(),
    }),
    run: async (ctx, a) => {
      const [company] = pick(ctx, a.company, true);
      const row = {
        company_id: company!.id, title: a.title, description: a.description ?? null, due_at: a.due_at ? new Date(a.due_at).toISOString() : null,
        priority: a.priority, assigned_to: ctx.userId, contact_id: a.contact_id ?? null, lead_id: null,
      } as TablesInsert<"tasks">;   // created_by is set by the database
      const made = check(await ctx.db.from("tasks").insert(row).select("id").single());
      return json({ created: true, task_id: made.id });
    },
  }),

  defineTool({
    name: "complete_task", title: "Complete a task", readOnly: false,
    description: "Mark a task as completed, with an optional outcome note.",
    schema: z.object({ task_id: UUID, outcome: z.string().max(2000).optional() }),
    run: async (ctx, a) => {
      const t = check(await ctx.db.from("tasks").update({ status: "completed", outcome: a.outcome ?? null }).eq("id", a.task_id).in("company_id", ctx.companies.map((c) => c.id)).select("id, title").single());
      return json({ completed: true, task_id: t.id, title: t.title });
    },
  }),

  defineTool({
    name: "add_conversation_note", title: "Add an internal note to a conversation", readOnly: false,
    description: "Add an INTERNAL note to a conversation. Notes are for the team and are never sent to the customer. This tool cannot send WhatsApp messages.",
    schema: z.object({ conversation_id: UUID, note: z.string().trim().min(1).max(5000) }),
    run: async (ctx, a) => {
      const conv = check(await ctx.db.from("conversations").select("company_id").eq("id", a.conversation_id).maybeSingle());
      if (!ctx.companies.some((c) => c.id === conv.company_id)) throw new ToolError("Nothing found, or you are not allowed to see it.");
      check(await ctx.db.from("conversation_notes").insert({ conversation_id: a.conversation_id, body: a.note, author_id: ctx.userId }).select("id").single());
      return json({ added: true });
    },
  }),
];

export const MCP_TOOLS = tools;
