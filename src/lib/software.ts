/** Software section: the fixed lists and the progress arithmetic (pure, no I/O). */
export const SOFTWARE_STAGES = ["proposal", "documentation", "design", "development", "testing", "delivery"] as const;
export type SoftwareStage = (typeof SOFTWARE_STAGES)[number];
export const SOFTWARE_STATUSES = ["new", "proposal_sent", "in_progress", "delivered", "on_hold", "canceled"] as const;
export type SoftwareStatus = (typeof SOFTWARE_STATUSES)[number];
/** A stopped project (paused or the client walked away): only the software team or a company admin moves a project into or out of these. */
export const STOP_STATUSES = ["on_hold", "canceled"] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];
export const isStopped = (s: string): s is StopStatus => (STOP_STATUSES as readonly string[]).includes(s);
export const STOP_REASON_MAX = 1000;
/** Badge colours per status (a canceled project reads red, a paused one grey). */
export const SOFTWARE_STATUS_TONE: Record<SoftwareStatus, "info" | "primary" | "warning" | "success" | "neutral" | "danger"> = {
  new: "info", proposal_sent: "primary", in_progress: "warning", delivered: "success", on_hold: "neutral", canceled: "danger",
};
export const SOFTWARE_FILE_KINDS = ["proposal", "documentation", "spec", "other"] as const;
export type SoftwareFileKind = (typeof SOFTWARE_FILE_KINDS)[number];

/** Uploads accepted for a project (documents and pictures), and the size limit. */
export const SOFTWARE_UPLOAD_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "text/markdown": "md",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/zip": "zip",
};
export const SOFTWARE_MAX_UPLOAD = 25 * 1024 * 1024;

export const asStage = (v: unknown): SoftwareStage => (SOFTWARE_STAGES as readonly string[]).includes(v as string) ? (v as SoftwareStage) : "development";
export const asStatus = (v: unknown): SoftwareStatus => (SOFTWARE_STATUSES as readonly string[]).includes(v as string) ? (v as SoftwareStatus) : "new";
export const asFileKind = (v: unknown): SoftwareFileKind => (SOFTWARE_FILE_KINDS as readonly string[]).includes(v as string) ? (v as SoftwareFileKind) : "other";

/** A file chosen under a stage keeps the closest of the four stored kinds (the stage itself is kept through the item it is attached to). */
export function kindForStage(stage: SoftwareStage): SoftwareFileKind {
  return stage === "proposal" ? "proposal" : stage === "documentation" ? "documentation" : stage === "design" ? "spec" : "other";
}

export type Progress = { total: number; delivered: number; remaining: number; percent: number };

/** Delivered versus remaining over a list of items (an empty list is 0%). */
export function progressOf(items: readonly { is_delivered: boolean }[]): Progress {
  const total = items.length;
  const delivered = items.filter((i) => i.is_delivered).length;
  return { total, delivered, remaining: total - delivered, percent: total === 0 ? 0 : Math.round((delivered / total) * 100) };
}

/** Per-stage progress, in the fixed stage order (stages with no items are kept, at 0 of 0). */
export function progressByStage(items: readonly { stage: string; is_delivered: boolean }[]): Record<SoftwareStage, Progress> {
  const out = {} as Record<SoftwareStage, Progress>;
  for (const s of SOFTWARE_STAGES) out[s] = progressOf(items.filter((i) => i.stage === s));
  return out;
}

/** A website typed by hand: accept "acme.com" and make it a link; anything that is not http(s) is rejected (null). */
export function normalizeWebsite(raw: string): string | null {
  const v = raw.trim();
  if (v === "") return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  return /^https?:\/\/[^\s]+$/i.test(withScheme) && withScheme.length <= 300 ? withScheme : null;
}

/** Time zones offered for a meeting: Egypt (the team's) first, Qatar (the usual client) second. */
export const MEETING_ZONES: { tz: string; ar: string; en: string }[] = [
  { tz: "Africa/Cairo", ar: "مصر", en: "Egypt" },
  { tz: "Asia/Qatar", ar: "قطر", en: "Qatar" },
  { tz: "Asia/Riyadh", ar: "السعودية", en: "Saudi Arabia" },
  { tz: "Asia/Dubai", ar: "الإمارات", en: "UAE" },
  { tz: "Asia/Kuwait", ar: "الكويت", en: "Kuwait" },
  { tz: "Asia/Bahrain", ar: "البحرين", en: "Bahrain" },
  { tz: "Asia/Muscat", ar: "عُمان", en: "Oman" },
  { tz: "Asia/Amman", ar: "الأردن", en: "Jordan" },
  { tz: "Europe/London", ar: "لندن", en: "London" },
];
export const MEETING_STATUSES = ["planned", "done", "canceled"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export const asMeetingStatus = (v: unknown): MeetingStatus => (MEETING_STATUSES as readonly string[]).includes(v as string) ? (v as MeetingStatus) : "planned";
