import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@/server/supabase/server";
import { createAdminClient } from "@/server/supabase/admin";
import { AppError } from "@/server/action";
import { getViewer, isManagerOf } from "@/server/auth/viewer";
import { OUTBOUND_MEDIA } from "@/lib/whatsapp/graph.ts";
import { MEDIA_BUCKET, assertMayReplyNow, storageKeyName } from "@/server/whatsapp/media";
import { sendOutbound } from "@/server/whatsapp/send";
import { QUICK_REPLY_MAX_FILES, planQuickReply, renderQuickReplyText, subRequestId, type QuickReplyFile } from "@/lib/quick-replies.ts";
import type { Json } from "@/types/database";

const prefixOf = (companyId: string) => `quick-replies/${companyId}/`;

/** The files of a stored ready message (the database holds snake_case JSON). */
export function parseFiles(json: Json): QuickReplyFile[] {
  if (!Array.isArray(json)) return [];
  const out: QuickReplyFile[] = [];
  for (const x of json) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { storage_path: path, mime_type: mimeType, filename, size } = x as Record<string, unknown>;
    if (typeof path === "string" && typeof mimeType === "string" && typeof filename === "string" && typeof size === "number") out.push({ path, mimeType, filename, size });
  }
  return out;
}

const toJson = (files: QuickReplyFile[]): Json => files.map((f) => ({ storage_path: f.path, mime_type: f.mimeType, filename: f.filename, size: f.size }));

async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await createAdminClient().storage.from(MEDIA_BUCKET).remove(paths);
  if (error) console.error("[quick-replies] could not remove files", { count: paths.length });   // an orphan file costs a little space, never a wrong message
}

/** Step 1 of adding a file (managers only): a one-time signed upload URL under the company's folder. */
export async function prepareQuickReplyUpload(input: { companyId: string; filename: string; mimeType: string; size: number }) {
  const viewer = await getViewer();
  if (!isManagerOf(viewer, input.companyId)) throw new AppError("auth.forbidden");
  const rule = OUTBOUND_MEDIA[input.mimeType];
  if (!rule) throw new AppError("media.unsupported_type");
  if (input.size <= 0 || input.size > rule.maxBytes) throw new AppError("media.too_large");
  const path = `${prefixOf(input.companyId)}${randomBytes(9).toString("hex")}/${storageKeyName(input.filename)}`;
  const { data, error } = await createAdminClient().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new AppError("generic");
  return { path: data.path, token: data.token };
}

/** Step 2: every file must really be in Storage under the company's folder, with the declared type and a permitted size. */
async function verifyFiles(companyId: string, files: QuickReplyFile[]): Promise<QuickReplyFile[]> {
  if (files.length > QUICK_REPLY_MAX_FILES) throw new AppError("quick_reply.invalid_attachment");
  const storage = createAdminClient().storage.from(MEDIA_BUCKET);
  const out: QuickReplyFile[] = [];
  for (const f of files) {
    if (!f.path.startsWith(prefixOf(companyId))) throw new AppError("quick_reply.invalid_attachment");
    const { data, error } = await storage.info(f.path);
    if (error || !data) throw new AppError("media.not_uploaded");
    const rule = OUTBOUND_MEDIA[f.mimeType];
    if (!rule || (data.contentType && data.contentType.split(";")[0] !== f.mimeType)) throw new AppError("media.unsupported_type");
    const size = data.size ?? 0;
    if (size <= 0 || size > rule.maxBytes) throw new AppError("media.too_large");
    out.push({ ...f, size });
  }
  return out;
}

export type QuickReplyInput = { id: string | null; companyId: string; title: string; body: string; files: QuickReplyFile[]; isActive: boolean };

/** Create or update (managers only; the database checks the same right). Files dropped by an edit, or left behind by a failed save, are removed. */
export async function saveQuickReplyServer(d: QuickReplyInput): Promise<string> {
  const supabase = await createClient();
  const previous = d.id
    ? parseFiles((await supabase.from("quick_replies").select("attachments").eq("id", d.id).maybeSingle()).data?.attachments ?? [])
    : [];
  const kept = new Set(previous.map((f) => f.path));
  const files = await verifyFiles(d.companyId, d.files);
  const { data, error } = await supabase.rpc("save_quick_reply", {
    p_id: d.id as string, p_company_id: d.companyId, p_title: d.title, p_body: d.body, p_attachments: toJson(files), p_is_active: d.isActive,
  });
  if (error) {
    await removeFiles(files.map((f) => f.path).filter((p) => !kept.has(p)));   // uploaded for this attempt only
    throw error;
  }
  const now = new Set(files.map((f) => f.path));
  await removeFiles(previous.map((f) => f.path).filter((p) => !now.has(p)));
  return data as string;
}

export async function deleteQuickReplyServer(id: string): Promise<void> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_quick_reply", { p_id: id });
  if (error) throw error;
  await removeFiles(parseFiles(data).map((f) => f.path));
}

/** A short-lived URL for one file of a ready message (preview), after the user's own session has read the message (RLS). */
export async function quickReplyFileUrl(id: string, index: number): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.from("quick_replies").select("attachments").eq("id", id).maybeSingle();
  const file = data ? parseFiles(data.attachments)[index] : undefined;
  if (!file) throw new AppError("media.unavailable");
  const signed = await createAdminClient().storage.from(MEDIA_BUCKET).createSignedUrl(file.path, 60);
  if (signed.error || !signed.data) throw new AppError("media.unavailable");
  return signed.data.signedUrl;
}

export type QuickReplySendResult = { sent: number; total: number; failed: boolean };

/**
 * Send a ready message into a conversation, as the person who picked it: every message goes through the same path as a typed reply
 * (reply grant, 24-hour window, role switch, allow-list, idempotency), one after the other, and stops at the first one that fails.
 * The files are copied into the conversation's own outbound folder first (the only place the database accepts them from).
 */
export async function sendQuickReplyServer(input: { conversationId: string; quickReplyId: string; clientRequestId: string }): Promise<QuickReplySendResult> {
  const supabase = await createClient();
  const conv = await assertMayReplyNow(input.conversationId);
  const [{ data: qr }, { data: full }] = await Promise.all([
    supabase.from("quick_replies").select("id, company_id, body, attachments, is_active").eq("id", input.quickReplyId).maybeSingle(),
    supabase.from("conversations").select("contact:contacts!conversations_contact_id_fkey(full_name)").eq("id", input.conversationId).maybeSingle(),
  ]);
  if (!qr || !qr.is_active || qr.company_id !== conv.company_id) throw new AppError("quick_reply.not_found");
  const files = parseFiles(qr.attachments);
  const plan = planQuickReply(renderQuickReplyText(qr.body, full?.contact?.full_name), files);
  if (plan.length === 0) throw new AppError("quick_reply.empty");

  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const storage = createAdminClient().storage.from(MEDIA_BUCKET);
  let sent = 0;
  for (let i = 0; i < plan.length; i++) {
    const step = plan[i]!;
    const requestId = subRequestId(input.clientRequestId, i, hash);
    let out;
    if (step.kind === "text") {
      out = await sendOutbound(conv.id, requestId, { kind: "text", body: step.body });
    } else {
      const f = files[step.index]!;
      const to = `outbound/${conv.id}/${hash(`${input.clientRequestId}:${i}`).slice(0, 18)}/${f.path.split("/").pop()}`;
      const copied = await storage.copy(f.path, to);
      // the same send twice finds the copy already there: that is fine, the database refuses the duplicate message itself
      if (copied.error && !/exists|duplicate/i.test(copied.error.message)) throw new AppError("media.unavailable");
      out = await sendOutbound(conv.id, requestId, { kind: "media", storagePath: to, mimeType: f.mimeType, filename: f.filename, size: f.size, caption: step.caption });
    }
    if (out.status === "failed") return { sent, total: plan.length, failed: true };
    sent++;
  }
  return { sent, total: plan.length, failed: false };
}
