import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { planOutgoing } from "../../src/lib/ai/plan.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const file = (name: string, mime = "image/jpeg") => ({ storage_path: `quick-replies/c1/abc/${name}`, mime_type: mime, filename: name, size: 1000 });
const decision = (over: Partial<{ reply: string; readyMessageIds: string[] }> = {}) => ({ reply: "", readyMessageIds: [] as string[], handoff: false, handoffReason: "", ...over });
const offered = [
  { id: "r1", title: "المحاور", body: "أهلاً {{name}}، دي المحاور", attachments: [file("a.jpg"), file("b.jpg")] },
  { id: "r2", title: "سعر", body: "تفاصيل", attachments: [] },
];

test("a plain reply is one text message", () => {
  const { plan, copies } = planOutgoing({ decision: decision({ reply: "أهلاً بيك" }), offered }, "conv1", "run1", null, hash);
  assert.deepEqual(plan, [{ kind: "text", body: "أهلاً بيك" }]);
  assert.equal(copies.length, 0);
});

test("a ready message with files goes first: caption on the first file, files copied into the conversation folder", () => {
  const { plan, copies } = planOutgoing({ decision: decision({ reply: "لو عندك سؤال قولي", readyMessageIds: ["r1"] }), offered }, "conv1", "run1", "Eslam Hany", hash);
  assert.equal(plan.length, 3);
  const first = plan[0]!;
  assert.equal(first.kind, "file");
  assert.equal(first.kind === "file" && first.caption, "أهلاً Eslam، دي المحاور");
  assert.equal(plan[1]!.kind === "file" && plan[1]!.caption, null);
  assert.deepEqual(plan[2], { kind: "text", body: "لو عندك سؤال قولي" });
  assert.equal(copies.length, 2);
  for (const c of copies) assert.match(c.to, /^outbound\/conv1\/[0-9a-f]{18}\/[^/]+$/);
  assert.notEqual(copies[0]!.to, copies[1]!.to);
});

test("the same run plans the same paths (a retry never copies or sends something new)", () => {
  const d = decision({ readyMessageIds: ["r1"] });
  const a = planOutgoing({ decision: d, offered }, "conv1", "run1", null, hash);
  const b = planOutgoing({ decision: d, offered }, "conv1", "run1", null, hash);
  assert.deepEqual(a, b);
  const other = planOutgoing({ decision: d, offered }, "conv1", "run2", null, hash);
  assert.notDeepEqual(a.copies, other.copies);
});

test("an id that was not offered is ignored; a text-only ready message is just text", () => {
  const { plan } = planOutgoing({ decision: decision({ readyMessageIds: ["nope", "r2"] }), offered }, "conv1", "run1", null, hash);
  assert.deepEqual(plan, [{ kind: "text", body: "تفاصيل" }]);
});

test("a hand-over with no words plans nothing", () => {
  const { plan } = planOutgoing({ decision: { ...decision(), handoff: true, handoffReason: "needs_person" }, offered }, "conv1", "run1", null, hash);
  assert.equal(plan.length, 0);
});
