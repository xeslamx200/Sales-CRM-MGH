/**
 * Phone numbers are stored in E.164 (+971501234567) and searched by substring. People type them the way they dial them: with the local
 * trunk "0" (050 123 4567) or the "00" international prefix (00971...), which are not part of the stored number. These helpers drop them.
 */

/** Fewer digits than this and a leading zero is treated as part of the searched fragment, not as a prefix. */
const MIN_AFTER_PREFIX = 7;

/** Arabic-Indic and Persian digits to ASCII. */
const asciiDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 0xf));

/** The digits to look for inside a stored phone number, or null when the text holds fewer than 4 digits. */
export function phoneNeedle(text: string): string | null {
  const digits = asciiDigits(text).replace(/\D/g, "");
  if (digits.length < 4) return null;
  const bare = digits.replace(digits.startsWith("00") ? /^00/ : /^0/, "");
  return bare.length >= MIN_AFTER_PREFIX ? bare : digits;
}

/** For the global search (it matches digits itself): a query that is only a phone number is reduced to the part that can match. */
export function phoneAwareQuery(query: string): string {
  const onlyPhone = /^[\d٠-٩۰-۹\s()+.-]+$/.test(query);
  return onlyPhone ? phoneNeedle(query) ?? query : query;
}

/** wa.me link that opens the chat with this customer in WhatsApp on the same device; null when there is no usable number. */
export function whatsappChatLink(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/[\s()+.-]/g, "");
  return /^[1-9]\d{6,14}$/.test(digits) ? `https://wa.me/${digits}` : null;
}
