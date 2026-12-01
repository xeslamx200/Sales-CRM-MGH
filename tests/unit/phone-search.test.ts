import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { phoneAwareQuery, phoneNeedle, whatsappChatLink } from "../../src/lib/phone-search.ts";

/** What the database does: substring match on the stored +E.164 value. */
const finds = (stored: string, typed: string) => { const n = phoneNeedle(typed); return n !== null && stored.includes(n); };

describe("phone search", () => {
  it("finds a stored number typed the way it is dialled", () => {
    for (const [stored, typed] of [
      ["+201001234567", "01001234567"], ["+201001234567", "010 0123 4567"], ["+201001234567", "00201001234567"],
      ["+201001234567", "+20 100 123 4567"], ["+201001234567", "٠١٠٠١٢٣٤٥٦٧"], ["+201001234567", "01234567"], ["+201001234567", "4567"],
      ["+971501234567", "0501234567"], ["+971501234567", "00971501234567"], ["+966512345678", "0512345678"], ["+97455550001", "55550001"],
    ]) assert.ok(finds(stored, typed), `${typed} should find ${stored}`);
  });
  it("keeps short fragments as typed and ignores text without 4 digits", () => {
    assert.equal(phoneNeedle("0123"), "0123");
    assert.equal(phoneNeedle("012345"), "012345");
    assert.equal(phoneNeedle("name"), null);
    assert.equal(phoneNeedle("123"), null);
    assert.ok(!finds("+971501234567", "0501234568"));
  });
  it("changes only a query that is a phone number", () => {
    assert.equal(phoneAwareQuery("0501234567"), "501234567");
    assert.equal(phoneAwareQuery("name 0100"), "name 0100");
    assert.equal(phoneAwareQuery("12"), "12");
  });
  it("builds a wa.me link only from a usable number", () => {
    assert.equal(whatsappChatLink("+201001234567"), "https://wa.me/201001234567");
    assert.equal(whatsappChatLink("97455550001"), "https://wa.me/97455550001");
    assert.equal(whatsappChatLink(null), null);
    assert.equal(whatsappChatLink("0100123"), null);
    assert.equal(whatsappChatLink("+20100/../x"), null);
  });
});
