import "server-only";
import { createAdminClient } from "@/server/supabase/admin";
import { serverEnv } from "@/server/env";
import { AiProviderError, ask, normalizeTurns } from "@/lib/ai/providers.ts";
import { buildSystemPrompt, buildTurns, parseDecision, selectKnowledge, HISTORY_MAX, type Decision, type HistoryMessage, type ReadyMessageOption } from "@/lib/ai/agent.ts";
import type { Json } from "@/types/database";

export type AgentAnswer = {
  decision: Decision;
  /** the ready messages the model was offered (the decision's ids point into this list) */
  offered: { id: string; title: string; body: string; attachments: Json }[];
  model: string;
  /** how long the model took, and what every model tried answered (codes only) */
  ms: number;
  attempts: string[];
  tokensIn: number | null;
  tokensOut: number | null;
};

/** The model's own errors carry only a stable code; anything else is reported as a generic failure (never message text). */
export function errorDetailOf(err: unknown): string {
  return err instanceof AiProviderError ? err.detail : "";
}
export function errorCodeOf(err: unknown): string {
  if (err instanceof AiProviderError) return err.code;
  if (err instanceof Error && /^ai\.[a-z_0-9]+$/.test(err.message)) return err.message;
  return "ai.failed";
}

type Source = { companyId: string; customerName: string | null; messages: HistoryMessage[] };

/** Asks the model about a conversation that already has its messages in hand (the knowledge and the ready messages are read here). */
async function decide(db: ReturnType<typeof createAdminClient>, src: Source): Promise<AgentAnswer> {
  const [company, knowledge, ready] = await Promise.all([
    db.from("companies").select("name").eq("id", src.companyId).maybeSingle(),
    db.from("ai_agent_knowledge").select("title, content, kind").eq("company_id", src.companyId).eq("is_active", true).order("created_at"),
    db.from("quick_replies").select("id, title, body, attachments").eq("company_id", src.companyId).eq("is_active", true).order("title"),
  ]);
  const offered = (ready.data ?? []).map((r) => ({ id: r.id, title: r.title, body: r.body, attachments: r.attachments }));
  const options: ReadyMessageOption[] = offered.map((r) => ({ id: r.id, title: r.title, body: r.body, files: Array.isArray(r.attachments) ? r.attachments.length : 0 }));
  const customerText = src.messages.filter((m) => m.direction === "inbound").slice(-3).map((m) => `${m.body ?? ""} ${m.transcript ?? ""}`).join(" ");
  const picked = selectKnowledge((knowledge.data ?? []).map((k) => ({ title: k.title, content: k.content, kind: k.kind === "rule" ? "rule" as const : "info" as const })), customerText);
  const system = buildSystemPrompt({
    companyName: company.data?.name ?? "",
    customerFirstName: (src.customerName ?? "").trim().split(/\s+/)[0] ?? "",
    knowledge: picked.shown,
    otherTopics: picked.others,
    readyMessages: options,
    now: new Date(),
  });
  const turns = normalizeTurns(buildTurns(src.messages));
  if (turns.length === 0 || turns[turns.length - 1]!.role !== "customer") throw new Error("ai.nothing_to_answer");

  const env = serverEnv("ai");
  const answer = await ask(
    { provider: env.AI_PROVIDER, model: env.AI_MODEL, geminiKey: env.GEMINI_API_KEY, anthropicKey: env.ANTHROPIC_API_KEY },
    { system, turns },
  );
  const decision = parseDecision(answer.text, new Set(offered.map((o) => o.id)));
  return { decision, offered, model: answer.model, ms: answer.ms, attempts: answer.attempts, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut };
}

/**
 * Reads the conversation (with the service role: the agent is not a person with a session) and asks the model what to do.
 * Nothing is sent or stored here.
 */
export async function decideForConversation(conversationId: string): Promise<AgentAnswer> {
  const db = createAdminClient();
  const { data: conv } = await db.from("conversations")
    .select("id, company_id, contact:contacts!conversations_contact_id_fkey(full_name)")
    .eq("id", conversationId).maybeSingle();
  if (!conv) throw new Error("ai.no_conversation");
  const { data: history } = await db.from("messages").select("direction, message_type, body, provider_origin, media, sent_at")
    .eq("conversation_id", conversationId).order("sent_at", { ascending: false }).limit(HISTORY_MAX);
  const messages: HistoryMessage[] = (history ?? []).slice().reverse().map((m) => {
    const media = m.media && typeof m.media === "object" && !Array.isArray(m.media) ? (m.media as { transcript?: unknown }) : null;
    return {
      direction: m.direction === "inbound" ? "inbound" : "outbound",
      byStaff: m.direction === "outbound" && m.provider_origin !== "ai_agent",
      type: m.message_type,
      body: m.body,
      transcript: typeof media?.transcript === "string" ? media.transcript : null,
    };
  });
  return decide(db, { companyId: conv.company_id, customerName: conv.contact?.full_name ?? null, messages });
}

/** The playground: what the agent would say to one typed message, with the company's real knowledge and ready messages. Sends nothing, stores nothing. */
export function decideForText(companyId: string, customerText: string): Promise<AgentAnswer> {
  return decide(createAdminClient(), { companyId, customerName: null, messages: [{ direction: "inbound", byStaff: false, type: "text", body: customerText.trim().slice(0, 1000) }] });
}
