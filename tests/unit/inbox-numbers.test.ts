import { test } from "node:test";
import assert from "node:assert/strict";
import { inboxNumberEntries } from "../../src/lib/inbox-numbers.ts";

const a = { id: "a", display_name: "NAHJ", phone_e164: "+97400000001" };
const b = { id: "b", display_name: "NAHJ 2", phone_e164: "+97400000002" };

test("inbox menu: each number gets its own unread count, in the order given", () => {
  const rows = [{ whatsapp_account_id: "b" }, { whatsapp_account_id: "b" }, { whatsapp_account_id: "elsewhere" }];
  assert.deepEqual(inboxNumberEntries([a, b], rows), [
    { id: "a", name: "NAHJ", phone: "+97400000001", unread: 0 },
    { id: "b", name: "NAHJ 2", phone: "+97400000002", unread: 2 },
  ]);
});

test("inbox menu: one number (or none) needs no entries", () => {
  assert.deepEqual(inboxNumberEntries([a], [{ whatsapp_account_id: "a" }]), []);
  assert.deepEqual(inboxNumberEntries([], []), []);
});
