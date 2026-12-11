"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { AppError, check, runAction, type ActionResult } from "@/server/action";
import { createClient } from "@/server/supabase/server";
import { getViewer, isManagerOf } from "@/server/auth/viewer";
import { limitUser } from "@/server/rate-limit";
import { decideForText, errorCodeOf, errorDetailOf } from "@/server/ai-agent/decide";
import { aiAccountSchema, aiIdSchema, aiKnowledgeSaveSchema, aiResumeSchema, aiTrySchema } from "@/schemas/ai-agent";

/** Switch the agent on/off for one WhatsApp number (managers); taking it out of test mode is an admin's decision, enforced by the database. */
export async function setAiAgentAccount(input: z.input<typeof aiAccountSchema>): Promise<ActionResult<null>> {
  return runAction(aiAccountSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("set_ai_agent_account", { p_account_id: d.accountId, p_enabled: d.enabled, p_test_mode: d.testMode }));
    revalidatePath("/admin/ai-agent");
    return null;
  });
}

export async function saveAiKnowledge(input: z.input<typeof aiKnowledgeSaveSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(aiKnowledgeSaveSchema, input, async (d) => {
    const supabase = await createClient();
    const id = check(await supabase.rpc("save_ai_knowledge", {
      p_id: d.id as string, p_company_id: d.companyId, p_title: d.title, p_content: d.content, p_kind: d.kind, p_is_active: d.isActive,
    }));
    revalidatePath("/admin/ai-agent");
    return { id: id as string };
  });
}

export async function deleteAiKnowledge(input: z.input<typeof aiIdSchema>): Promise<ActionResult<null>> {
  return runAction(aiIdSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("delete_ai_knowledge", { p_id: d.id }));
    revalidatePath("/admin/ai-agent");
    return null;
  });
}

/** A person takes a handed-over conversation back: the agent answers it again from the customer's next message. */
export async function resumeAiAgent(input: z.input<typeof aiResumeSchema>): Promise<ActionResult<null>> {
  return runAction(aiResumeSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("resume_ai_agent", { p_conversation_id: d.conversationId }));
    revalidatePath("/inbox");
    revalidatePath("/admin/ai-agent");
    return null;
  });
}

export type AiTryResult = { reply: string; handoff: boolean; handoffReason: string; ready: { id: string; title: string }[]; model: string; ms: number; error: string | null; detail: string; topics: string[] };

/** The playground: what the agent would answer to one typed message. Sends nothing to anybody and stores nothing. A provider failure is shown as its code. */
export async function tryAiAgent(input: z.input<typeof aiTrySchema>): Promise<ActionResult<AiTryResult>> {
  return runAction(aiTrySchema, input, async (d) => {
    const viewer = await getViewer();
    if (!isManagerOf(viewer, d.companyId)) throw new AppError("auth.forbidden");
    await limitUser(await createClient(), "ai_try");
    try {
      const a = await decideForText(d.companyId, d.text);
      return {
        reply: a.decision.reply, handoff: a.decision.handoff, handoffReason: a.decision.handoffReason, model: a.model, ms: a.ms, error: null, detail: a.attempts.join(" > "), topics: a.topics,
        ready: a.decision.readyMessageIds.map((id) => ({ id, title: a.offered.find((o) => o.id === id)?.title ?? "" })),
      };
    } catch (err) {
      return { reply: "", handoff: false, handoffReason: "", ready: [], model: "", ms: 0, error: errorCodeOf(err), detail: errorDetailOf(err), topics: [] };
    }
  });
}
