/** One WhatsApp number as an entry under "WhatsApp inbox" in the side menu. */
export type InboxNumber = { id: string; name: string; phone: string; unread: number };

/**
 * The menu entries: every number the viewer may see, with how many of its conversations have unread messages. `unreadRows` is one row per
 * unread conversation. With fewer than two numbers there is nothing to separate, so no entries are shown.
 */
export function inboxNumberEntries(
  accounts: readonly { id: string; display_name: string; phone_e164: string }[],
  unreadRows: readonly { whatsapp_account_id: string }[],
): InboxNumber[] {
  if (accounts.length < 2) return [];
  const unread = new Map<string, number>();
  for (const r of unreadRows) unread.set(r.whatsapp_account_id, (unread.get(r.whatsapp_account_id) ?? 0) + 1);
  return accounts.map((a) => ({ id: a.id, name: a.display_name, phone: a.phone_e164, unread: unread.get(a.id) ?? 0 }));
}
