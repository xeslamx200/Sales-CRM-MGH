/**
 * Ready messages ("quick replies"): the pure rules, shared by the server (what is sent) and the screens (the preview), so the preview always
 * shows exactly what the customer will get.
 */

export type QuickReplyFile = { path: string; mimeType: string; filename: string; size: number };

/** The files of a stored ready message (the database holds snake_case JSON). */
export function parseFiles(json: unknown): QuickReplyFile[] {
  if (!Array.isArray(json)) return [];
  const out: QuickReplyFile[] = [];
  for (const x of json) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { storage_path: path, mime_type: mimeType, filename, size } = x as Record<string, unknown>;
    if (typeof path === "string" && typeof mimeType === "string" && typeof filename === "string" && typeof size === "number") out.push({ path, mimeType, filename, size });
  }
  return out;
}

/** What goes out, in order: a text message, or the file at `index` with an optional caption. */
export type PlannedMessage = { kind: "text"; body: string } | { kind: "file"; index: number; caption: string | null };

/** Where a ready message's text goes: under the first file, as its own message before the files, or after them. */
export const TEXT_POSITIONS = ["caption", "before", "after"] as const;
export type TextPosition = (typeof TEXT_POSITIONS)[number];
export const asTextPosition = (value: unknown): TextPosition => (value === "before" || value === "after" ? value : "caption");

/** WhatsApp caps a caption at 1024 characters and gives voice / audio files none. */
export const CAPTION_MAX = 1024;
export const QUICK_REPLY_MAX_FILES = 10;

/** The kind of a file, from its type. */
export function fileKind(mimeType: string): "image" | "video" | "audio" | "document" {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "document";
}

/**
 * First word of the customer's name, or "" when there is nothing usable (empty, a placeholder dash, or a number): a greeting never says
 * "Hello +2010…".
 */
export function firstName(fullName: string | null | undefined): string {
  const name = (fullName ?? "").trim();
  if (!name || /^[\s\-—–.+\d()]+$/.test(name)) return "";
  return name.split(/\s+/)[0]!.slice(0, 40);
}

/** Fills {{name}} with the customer's first name. With no usable name the placeholder disappears together with the space it leaves behind. */
export function renderQuickReplyText(body: string, customerName: string | null | undefined): string {
  const first = firstName(customerName);
  const out = body.replace(/\{\{\s*name\s*\}\}/gi, first);
  if (first) return out;
  return out.replace(/[ \t]+([،,.!؟?:؛;])/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").trim();
}

/**
 * The messages a ready message becomes. With position "caption" the text rides under the first file when that file can carry one (picture,
 * video, document) and the text fits, otherwise it goes first as its own message. With "before" / "after" it is always its own message.
 */
export function planQuickReply(text: string, files: readonly { mimeType: string }[], position: TextPosition = "caption"): PlannedMessage[] {
  const body = text.trim();
  if (files.length === 0) return body ? [{ kind: "text", body }] : [];
  const captioned = position === "caption" && body !== "" && fileKind(files[0]!.mimeType) !== "audio" && body.length <= CAPTION_MAX;
  const own: PlannedMessage[] = body && !captioned ? [{ kind: "text", body }] : [];
  const sent: PlannedMessage[] = files.map((_, index) => ({ kind: "file", index, caption: index === 0 && captioned ? body : null }));
  return position === "after" ? [...sent, ...own] : [...own, ...sent];
}

/**
 * A stable UUID for the n-th message of one send, derived from the send's own id: sending the same ready message twice with the same id
 * (a double click, a retry) reaches the database with the same per-message ids, which it already treats as "never send twice".
 */
export function subRequestId(baseId: string, n: number, hash: (input: string) => string): string {
  const h = hash(`${baseId}:${n}`).padEnd(32, "0").slice(0, 32).split("");
  h[12] = "4";   // version
  h[16] = "89ab"[parseInt(h[16]!, 16) % 4]!;   // variant
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}
