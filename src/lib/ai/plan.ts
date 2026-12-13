/**
 * What the agent will actually send for one decision, in order. Pure: the caller copies the files and sends.
 * The chosen ready messages go first (their text becomes the caption of the first file when it fits), then the agent's own reply.
 */
import { asTextPosition, parseFiles, planQuickReply, renderQuickReplyText } from "../quick-replies.ts";
import type { Decision } from "./agent.ts";

export type Outgoing =
  | { kind: "text"; body: string }
  | { kind: "file"; storagePath: string; mimeType: string; filename: string; size: number; caption: string | null };

export type OfferedReady = { id: string; title: string; body: string; attachments: unknown; text_position?: string | null };

export function planOutgoing(
  input: { decision: Decision; offered: readonly OfferedReady[] },
  conversationId: string, runId: string, customerName: string | null, hash: (s: string) => string,
): { plan: Outgoing[]; copies: { from: string; to: string }[] } {
  const plan: Outgoing[] = [];
  const copies: { from: string; to: string }[] = [];
  let n = 0;
  for (const id of input.decision.readyMessageIds) {
    const ready = input.offered.find((o) => o.id === id);
    if (!ready) continue;
    const files = parseFiles(ready.attachments);
    for (const step of planQuickReply(renderQuickReplyText(ready.body, customerName), files, asTextPosition(ready.text_position))) {
      if (step.kind === "text") { plan.push({ kind: "text", body: step.body }); n++; continue; }
      const f = files[step.index]!;
      const to = `outbound/${conversationId}/${hash(`${runId}:${n}`).slice(0, 18)}/${f.path.split("/").pop()}`;
      copies.push({ from: f.path, to });
      plan.push({ kind: "file", storagePath: to, mimeType: f.mimeType, filename: f.filename, size: f.size, caption: step.caption });
      n++;
    }
  }
  if (input.decision.reply) plan.push({ kind: "text", body: input.decision.reply });
  return { plan, copies };
}
