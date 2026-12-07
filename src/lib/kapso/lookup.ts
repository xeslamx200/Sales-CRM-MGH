/**
 * "Look up a WhatsApp number" (inbox, admins): pure helpers, no I/O.
 */
import type { HistoryRow } from "./history.ts";

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
// country codes accepted without "+" / "00" (the countries the companies work with); anything else must be typed with "+" or "00"
const KNOWN_CODES = ["20", "974", "966", "971", "965", "973", "968", "962", "964", "961", "212", "216", "213", "249", "218"];

/**
 * What the user typed -> the customer's WhatsApp id (international digits, no "+"), or null when it cannot be read with confidence.
 * Accepted: "+20 100 541 0606", "0020…", "201005410606", an Egyptian mobile "01005410606", a Qatari local number "55550001".
 */
export function lookupDigits(input: string): string | null {
  let s = String(input ?? "").replace(ARABIC_DIGITS, (ch) => {
    const c = ch.charCodeAt(0);
    return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
  }).trim();
  if (!/^[+\d\s().\-‎‏]+$/.test(s)) return null;
  const plus = s.startsWith("+");
  s = s.replace(/\D/g, "");
  let d: string | null = null;
  if (plus) d = s;
  else if (s.startsWith("00")) d = s.slice(2);
  else if (/^01[0125]\d{8}$/.test(s)) d = "20" + s.slice(1);        // Egyptian mobile, local form
  else if (/^[3-7]\d{7}$/.test(s)) d = "974" + s;                    // Qatari local number (8 digits)
  else if (s.length >= 10 && KNOWN_CODES.some((c) => s.startsWith(c))) d = s;
  return d && /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

/**
 * Kapso's phone filter is a partial match: keep only the messages of THIS customer. A message counts when its phone is exactly the number, or when
 * it has no phone (a staff reply) but belongs to a Kapso conversation in which the number was seen.
 */
export function keepCustomer(items: { row: HistoryRow; cid: string | null }[], digits: string): { row: HistoryRow; cid: string | null }[] {
  const cids = new Set(items.filter((x) => x.row.ph === digits && x.cid).map((x) => x.cid as string));
  return items.filter((x) => x.row.ph === digits || (x.row.ph === null && x.cid !== null && cids.has(x.cid)));
}

export type LookupQuery = { kind: "phone"; digits: string } | { kind: "username"; username: string };

/**
 * A phone number or a WhatsApp username (letters, digits, "." and "_", with or without a leading "@"; compared without case). Null when it is neither.
 */
export function parseLookup(input: string): LookupQuery | null {
  const s = String(input ?? "").trim();
  if (!s) return null;
  const u = s.replace(/^@/, "");
  if (/^[A-Za-z0-9._]{3,35}$/.test(u) && /[A-Za-z]/.test(u)) return { kind: "username", username: u.toLowerCase() };
  const digits = lookupDigits(s);
  return digits ? { kind: "phone", digits } : null;
}
