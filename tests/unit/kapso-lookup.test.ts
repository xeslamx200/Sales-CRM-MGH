import { test } from "node:test";
import assert from "node:assert/strict";
import { keepCustomer, lookupDigits } from "../../src/lib/kapso/lookup.ts";
import type { HistoryRow } from "../../src/lib/kapso/history.ts";

test("lookupDigits reads the usual ways a number is typed", () => {
  assert.equal(lookupDigits("01005410606"), "201005410606");
  assert.equal(lookupDigits("+20 100 541 0606"), "201005410606");
  assert.equal(lookupDigits("00201005410606"), "201005410606");
  assert.equal(lookupDigits("201005410606"), "201005410606");
  assert.equal(lookupDigits("٠١٠٠٥٤١٠٦٠٦"), "201005410606");
  assert.equal(lookupDigits("5555 0001"), "97455550001");
  assert.equal(lookupDigits("+974 5555 0001"), "97455550001");
  assert.equal(lookupDigits("97455550001"), "97455550001");
});

test("lookupDigits refuses what it cannot read with confidence", () => {
  assert.equal(lookupDigits(""), null);
  assert.equal(lookupDigits("abc"), null);
  assert.equal(lookupDigits("12345"), null);
  assert.equal(lookupDigits("0100541"), null);
  assert.equal(lookupDigits("4412345678"), null);   // no + and not a known country code
});

const row = (id: string, ph: string | null): HistoryRow => ({ id, d: ph ? "i" : "o", ts: 1, ph, bs: null, nm: null, ty: "text", b: "x", st: "sent" });

test("keepCustomer keeps the exact number and the staff replies of its conversations only", () => {
  const items = [
    { row: row("a", "201005410606"), cid: "k1" },
    { row: row("b", null), cid: "k1" },             // reply in the same Kapso conversation
    { row: row("c", "2010054106061"), cid: "k2" },  // a longer number that also matched the partial filter
    { row: row("d", null), cid: "k2" },
    { row: row("e", null), cid: null },
  ];
  assert.deepEqual(keepCustomer(items, "201005410606").map((x) => x.row.id), ["a", "b"]);
});

import { parseLookup } from "../../src/lib/kapso/lookup.ts";

test("parseLookup tells a phone number from a username", () => {
  assert.deepEqual(parseLookup("01005410606"), { kind: "phone", digits: "201005410606" });
  assert.deepEqual(parseLookup("@Ahmed.Ali_99"), { kind: "username", username: "ahmed.ali_99" });
  assert.deepEqual(parseLookup("sara.m"), { kind: "username", username: "sara.m" });
  assert.equal(parseLookup("ab"), null);
  assert.equal(parseLookup("hello world"), null);
  assert.equal(parseLookup("12345"), null);
});
