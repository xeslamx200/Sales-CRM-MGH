import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CAPTION_MAX, fileKind, firstName, planQuickReply, renderQuickReplyText, subRequestId } from "../../src/lib/quick-replies.ts";

test("the text can be its own message before or after the files", () => {
  const files = [{ mimeType: "image/jpeg" }, { mimeType: "image/png" }];
  const bare = [{ kind: "file", index: 0, caption: null }, { kind: "file", index: 1, caption: null }];
  assert.deepEqual(planQuickReply("Hi", files, "before"), [{ kind: "text", body: "Hi" }, ...bare]);
  assert.deepEqual(planQuickReply("Hi", files, "after"), [...bare, { kind: "text", body: "Hi" }]);
  assert.deepEqual(planQuickReply("", files, "after"), bare);
  assert.deepEqual(planQuickReply("Hi", [], "after"), [{ kind: "text", body: "Hi" }]);
});

test("firstName takes the first word and ignores placeholders and numbers", () => {
  assert.equal(firstName("Eslam Hany"), "Eslam");
  assert.equal(firstName("  أحمد  علي "), "أحمد");
  assert.equal(firstName("—"), "");
  assert.equal(firstName("+201001234567"), "");
  assert.equal(firstName(null), "");
});

test("{{name}} is filled in, in any spacing or case", () => {
  assert.equal(renderQuickReplyText("Hello {{name}}!", "Eslam Hany"), "Hello Eslam!");
  assert.equal(renderQuickReplyText("Hi {{ NAME }}, welcome {{name}}", "Sara"), "Hi Sara, welcome Sara");
});

test("without a usable name the placeholder leaves no stray space or comma gap", () => {
  assert.equal(renderQuickReplyText("Hello {{name}}, welcome", null), "Hello, welcome");
  assert.equal(renderQuickReplyText("أهلاً {{name}} ، تفضل", "—"), "أهلاً، تفضل");
  assert.equal(renderQuickReplyText("Dear {{name}}.", ""), "Dear.");
});

test("text only is one text message; nothing at all is nothing", () => {
  assert.deepEqual(planQuickReply("hello", []), [{ kind: "text", body: "hello" }]);
  assert.deepEqual(planQuickReply("   ", []), []);
});

test("the text becomes the caption of the first picture and the others follow bare", () => {
  const plan = planQuickReply("The axes", [{ mimeType: "image/jpeg" }, { mimeType: "image/png" }, { mimeType: "application/pdf" }]);
  assert.deepEqual(plan, [
    { kind: "file", index: 0, caption: "The axes" },
    { kind: "file", index: 1, caption: null },
    { kind: "file", index: 2, caption: null },
  ]);
});

test("audio carries no caption, so the text goes first", () => {
  assert.deepEqual(planQuickReply("Listen", [{ mimeType: "audio/ogg" }]), [{ kind: "text", body: "Listen" }, { kind: "file", index: 0, caption: null }]);
});

test("a text longer than a caption goes first as its own message", () => {
  const long = "x".repeat(CAPTION_MAX + 1);
  assert.deepEqual(planQuickReply(long, [{ mimeType: "image/jpeg" }]), [{ kind: "text", body: long }, { kind: "file", index: 0, caption: null }]);
  const fits = "x".repeat(CAPTION_MAX);
  assert.deepEqual(planQuickReply(fits, [{ mimeType: "image/jpeg" }]), [{ kind: "file", index: 0, caption: fits }]);
});

test("files without text are sent as they are", () => {
  assert.deepEqual(planQuickReply("", [{ mimeType: "video/mp4" }]), [{ kind: "file", index: 0, caption: null }]);
});

test("fileKind", () => {
  assert.equal(fileKind("image/png"), "image");
  assert.equal(fileKind("video/mp4"), "video");
  assert.equal(fileKind("audio/ogg"), "audio");
  assert.equal(fileKind("application/pdf"), "document");
});

test("subRequestId is a valid UUID, stable for the same send and different per message", () => {
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const base = "6b3f2b0e-6f55-4f0c-9d6c-0d1d0f3a8b11";
  const a = subRequestId(base, 0, sha);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(subRequestId(base, 0, sha), a);
  assert.notEqual(subRequestId(base, 1, sha), a);
  assert.notEqual(subRequestId("another-send", 0, sha), a);
});
