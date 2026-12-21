import { test } from "node:test";
import assert from "node:assert/strict";
import { SOFTWARE_STAGES, asStage, asStatus, normalizeWebsite, progressByStage, progressOf } from "../../src/lib/software.ts";

test("progress counts delivered over total and rounds the percent", () => {
  assert.deepEqual(progressOf([]), { total: 0, delivered: 0, remaining: 0, percent: 0 });
  assert.deepEqual(progressOf([{ is_delivered: true }, { is_delivered: false }, { is_delivered: false }]), { total: 3, delivered: 1, remaining: 2, percent: 33 });
  assert.equal(progressOf([{ is_delivered: true }, { is_delivered: true }]).percent, 100);
});

test("per-stage progress keeps every stage, in order, even the empty ones", () => {
  const by = progressByStage([{ stage: "proposal", is_delivered: true }, { stage: "development", is_delivered: false }, { stage: "development", is_delivered: true }]);
  assert.deepEqual(Object.keys(by), [...SOFTWARE_STAGES]);
  assert.equal(by.proposal.percent, 100);
  assert.equal(by.development.percent, 50);
  assert.equal(by.testing.total, 0);
});

test("a website typed by hand becomes a link; non-http schemes are refused", () => {
  assert.equal(normalizeWebsite("acme.com"), "https://acme.com");
  assert.equal(normalizeWebsite("  http://acme.com/x "), "http://acme.com/x");
  assert.equal(normalizeWebsite(""), null);
  assert.equal(normalizeWebsite("javascript:alert(1)"), null);
  assert.equal(normalizeWebsite("a b"), null);
});

test("unknown stage or status values fall back to safe defaults", () => {
  assert.equal(asStage("nope"), "development");
  assert.equal(asStatus("nope"), "new");
  assert.equal(asStatus("delivered"), "delivered");
});
