import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/server/supabase/admin";
import { serverEnv } from "@/server/env";
import { MEDIA_BUCKET } from "@/server/whatsapp/media";
import { decideForConversation, errorCodeOf, errorDetailOf, type AgentAnswer } from "@/server/ai-agent/decide";
import { OUTBOUND_MEDIA } from "@/lib/whatsapp/graph.ts";
import { isOggOpus } from "@/lib/audio/ogg-opus.ts";
import { isRecipientAllowed, parseSendAllowlist, sendKapsoMedia, sendKapsoText, uploadKapsoMedia, type KapsoSendResult } from "@/lib/kapso/send.ts";
import { subRequestId } from "@/lib/quick-replies.ts";
import { planOutgoing, type Outgoing } from "@/lib/ai/plan.ts";
import type { Json } from "@/types/database";

type Db = ReturnType<typeof createAdminClient>;

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Reasons the database gives for "the agent must not speak now": the run ends as skipped, nothing is retried. */
const STEP_BACK = /ai_agent\.(person_answered|paused|disabled|not_a_test_conversation)|whatsapp\.(outside_service_window|outbound_disabled|account_company_mismatch)|conversation\.not_found/;

type Recipient = { waId: string | null; bsuid: string | null };
type SendState = "sent" | "unconfirmed" | "failed" | "stepped_back";

/** Queue (with every guard repeated in the database) and send one message through Kapso, then record the outcome. */
async function sendOne(db: Db, conversationId: string, triggerMessageId: string, runId: string, n: number, who: Recipient, msg: Outgoing): Promise<{ state: SendState; code?: string }> {
  const apiKey = serverEnv("kapsoSend").KAPSO_API_KEY;
  const kind = msg.kind === "text" ? "text" : OUTBOUND_MEDIA[msg.mimeType]?.kind;
  if (!kind) return { state: "failed", code: "media.unsupported_type" };
  const { data, error } = await db.rpc("ai_agent_queue_message", {
    p_conversation_id: conversationId,
    p_trigger_message_id: triggerMessageId,
    p_client_request_id: subRequestId(runId, n, hash),
    p_message_type: kind,
    p_body: (msg.kind === "text" ? msg.body : msg.caption) as string,
    p_media: (msg.kind === "file" ? { storage_path: msg.storagePath, mime_type: msg.mimeType, filename: msg.filename, size: msg.size } : null) as Json,
  });
  if (error) return { state: STEP_BACK.test(error.message) ? "stepped_back" : "failed", code: (STEP_BACK.exec(error.message)?.[0] ?? "ai_agent.queue_failed") };
  const queued = data?.[0];
  if (!queued) return { state: "failed", code: "ai_agent.queue_failed" };
  if (queued.already_queued) return { state: "sent" };   // a retry of the same run: this one went out before, never twice

  const phoneNumberId = queued.phone_number_id ?? "";
  let sent: KapsoSendResult;
  if (msg.kind === "text") {
    sent = await sendKapsoText({ phoneNumberId, apiKey, toWaId: who.waId, toBsuid: who.waId ? null : who.bsuid, body: msg.body });
  } else {
    const file = await db.storage.from(MEDIA_BUCKET).download(msg.storagePath);
    const bytes = file.data ? new Uint8Array(await file.data.arrayBuffer()) : null;
    const opus = msg.mimeType === "audio/ogg" && bytes !== null && isOggOpus(bytes);
    if (!bytes) sent = { ok: false, kind: "definite", code: "media_missing", message: "Upload not found", httpStatus: null };
    else if (msg.mimeType === "audio/ogg" && !opus) sent = { ok: false, kind: "definite", code: "invalid_audio", message: "Not an OGG/Opus recording", httpStatus: null };
    else {
      const up = await uploadKapsoMedia({ phoneNumberId, apiKey, bytes, mimeType: msg.mimeType, filename: msg.filename });
      sent = up.ok
        ? await sendKapsoMedia({ phoneNumberId, apiKey, toWaId: who.waId, toBsuid: who.waId ? null : who.bsuid, kind: kind as "image" | "video" | "document" | "audio", mediaId: up.mediaId, caption: msg.caption, filename: msg.filename, voice: opus })
        : { ok: false, kind: "definite", code: up.code, message: up.message, httpStatus: up.httpStatus };
    }
  }
  if (sent.ok) {
    const { error: e } = await db.rpc("record_outbound_result", { p_message_id: queued.message_id, p_wa_message_id: sent.waMessageId });
    if (e) console.error("[ai-agent] could not record result", { code: (e as { code?: string }).code });
    return { state: "sent" };
  }
  if (sent.kind === "unconfirmed") {
    // outcome unknown and Kapso has no idempotency key: never resend (the same rule as an employee's send)
    const { error: e } = await db.rpc("record_outbound_unconfirmed", { p_message_id: queued.message_id });
    if (e) console.error("[ai-agent] could not mark unconfirmed", { code: (e as { code?: string }).code });
    return { state: "unconfirmed", code: sent.code };
  }
  const { error: e } = await db.rpc("record_outbound_result", { p_message_id: queued.message_id, p_wa_message_id: null as unknown as string, p_error_code: sent.code, p_error_message: sent.message });
  if (e) console.error("[ai-agent] could not record result", { code: (e as { code?: string }).code });
  return { state: "failed", code: sent.code };
}

export type RunOutcome = "replied" | "handoff" | "skipped" | "error" | "not_claimed";

async function finish(db: Db, runId: string, status: "replied" | "handoff" | "skipped" | "error", answer: AgentAnswer | null, preview: string | null, code: string | null) {
  const { error } = await db.rpc("ai_agent_finish", {
    p_run_id: runId, p_status: status, p_model: (answer?.model ?? null) as string, p_tokens_in: (answer?.tokensIn ?? null) as number,
    p_tokens_out: (answer?.tokensOut ?? null) as number, p_reply_preview: (preview ?? null) as string, p_error_code: (code ?? null) as string,
  });
  if (error) console.error("[ai-agent] could not finish run", { code: (error as { code?: string }).code });
}

/** Handles one waiting customer message end to end. Never throws: whatever goes wrong is written on the run. */
export async function handleCandidate(db: Db, c: { conversation_id: string; trigger_message_id: string }): Promise<RunOutcome> {
  const { data: runId } = await db.rpc("ai_agent_claim", { p_conversation_id: c.conversation_id, p_trigger_message_id: c.trigger_message_id });
  if (!runId) return "not_claimed";
  let answer: AgentAnswer | null = null;
  try {
    // 1. who we would write to, and whether the send allow-list lets us (checked BEFORE the model is paid for, as an employee's send does)
    const { data: conv } = await db.from("conversations")
      .select("customer_wa_id, customer_bsuid, contact:contacts!conversations_contact_id_fkey(full_name)").eq("id", c.conversation_id).maybeSingle();
    if (!conv) { await finish(db, runId, "skipped", null, null, "conversation.not_found"); return "skipped"; }
    const who: Recipient = { waId: conv.customer_wa_id, bsuid: conv.customer_bsuid };
    const byBsuid = !who.waId && Boolean(who.bsuid);
    if (!who.waId && !who.bsuid) { await finish(db, runId, "skipped", null, null, "whatsapp.recipient_phone_unknown"); return "skipped"; }
    let allowed = false;
    try {
      const list = parseSendAllowlist(serverEnv("kapsoSend").KAPSO_SEND_ALLOWLIST);
      allowed = byBsuid ? list.all : isRecipientAllowed(list, who.waId);
    } catch { /* not configured */ }
    if (!allowed) { await finish(db, runId, "skipped", null, null, "whatsapp.send_not_allowed"); return "skipped"; }

    // 2. ask the model
    answer = await decideForConversation(c.conversation_id);
    console.info("[ai-agent] model", { model: answer.model, ms: answer.ms, attempts: answer.attempts.join(" > "), tokensIn: answer.tokensIn, tokensOut: answer.tokensOut });
    const { plan, copies } = planOutgoing(answer, c.conversation_id, runId, conv.contact?.full_name ?? null, hash);
    const preview = (answer.decision.reply || answer.decision.handoffReason || "").slice(0, 400);

    // 3. send, in order; stop at the first message that does not go through
    const storage = db.storage.from(MEDIA_BUCKET);
    for (const f of copies) {
      const r = await storage.copy(f.from, f.to);
      if (r.error && !/exists|duplicate/i.test(r.error.message)) { await finish(db, runId, "error", answer, preview, "media.unavailable"); return "error"; }
    }
    for (let n = 0; n < plan.length; n++) {
      const r = await sendOne(db, c.conversation_id, c.trigger_message_id, runId, n, who, plan[n]!);
      if (r.state === "stepped_back") { await finish(db, runId, "skipped", answer, preview, r.code ?? "ai_agent.stepped_back"); return "skipped"; }
      if (r.state !== "sent") {
        // a message of this run now exists (failed or unconfirmed): the run is final, a retry must not send the rest as if nothing happened
        await finish(db, runId, "skipped", answer, preview, `send.${r.state}:${r.code ?? ""}`.slice(0, 100));
        await db.rpc("ai_agent_handoff", { p_conversation_id: c.conversation_id, p_reason: "send_failed" });
        return "skipped";
      }
    }

    // 4. hand over to a person when the model asked (also after a reply that tells the customer a colleague will follow up)
    if (answer.decision.handoff) {
      await db.rpc("ai_agent_handoff", { p_conversation_id: c.conversation_id, p_reason: answer.decision.handoffReason });
      await finish(db, runId, "handoff", answer, preview, null);
      return "handoff";
    }
    await finish(db, runId, "replied", answer, preview, null);
    return "replied";
  } catch (err) {
    const code = errorCodeOf(err);
    console.warn("[ai-agent] run failed", { code, detail: errorDetailOf(err) });
    await finish(db, runId, "error", answer, null, code);
    return "error";
  }
}

/** One tick of the worker: the oldest few unanswered customer messages of enabled numbers (candidates already honour test mode, pauses and limits). */
export async function runAgentOnce(limit = 4): Promise<Record<RunOutcome | "candidates", number>> {
  const db = createAdminClient();
  const tally: Record<RunOutcome | "candidates", number> = { candidates: 0, replied: 0, handoff: 0, skipped: 0, error: 0, not_claimed: 0 };
  const { data, error } = await db.rpc("ai_agent_candidates", { p_limit: limit });
  if (error) { console.error("[ai-agent] could not list candidates", { code: (error as { code?: string }).code }); return tally; }
  tally.candidates = data?.length ?? 0;
  const results = await Promise.all((data ?? []).map((c) => handleCandidate(db, c)));
  for (const r of results) tally[r]++;
  return tally;
}
