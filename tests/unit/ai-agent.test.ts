import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt, buildTurns, parseDecision, REPLY_MAX } from "../../src/lib/ai/agent.ts";
import { AiProviderError, ask, askAnthropic, askGemini, normalizeTurns, type Fetch } from "../../src/lib/ai/providers.ts";

const reply = (status: number, body: unknown): Fetch => (async () => new Response(JSON.stringify(body), { status })) as Fetch;

test("the prompt carries the company rules, the approved facts, the ready messages and the customer's name", () => {
  const p = buildSystemPrompt({
    companyName: "MGH", customerFirstName: "Sara", now: new Date("2026-12-11T10:00:00Z"),
    knowledge: [{ title: "Tone", content: "Be warm", kind: "rule" }, { title: "Course A", content: "Price 1000 EGP", kind: "info" }],
    readyMessages: [{ id: "id-1", title: "Axes", body: "Here are the axes", files: 3 }],
  });
  assert.match(p, /MGH/);
  assert.match(p, /- Tone: Be warm/);
  assert.match(p, /### Course A\nPrice 1000 EGP/);
  assert.match(p, /id-1 \| Axes \| Here are the axes \(\+3/);
  assert.match(p, /Sara/);
  assert.match(p, /2026-12-11T10:00:00.000Z/);
});

test("with nothing taught yet the prompt says so instead of leaving the section empty", () => {
  const p = buildSystemPrompt({ companyName: "X", customerFirstName: "", now: new Date(0), knowledge: [], readyMessages: [] });
  assert.match(p, /لا توجد معلومات مسجّلة/);
  assert.match(p, /لا توجد رسائل جاهزة/);
  assert.match(p, /غير معروف/);
});

test("one very long entry cannot swallow the whole prompt", () => {
  const p = buildSystemPrompt({ companyName: "X", customerFirstName: "", now: new Date(0), knowledge: [{ title: "Big", content: "x".repeat(100_000), kind: "info" }], readyMessages: [] });
  assert.ok(p.length < 12_000);
});

test("turns: customer and staff and agent messages, files named, empty ones skipped by the provider", () => {
  const turns = buildTurns([
    { direction: "inbound", byStaff: false, type: "text", body: "hello" },
    { direction: "outbound", byStaff: true, type: "text", body: "hi, one moment" },
    { direction: "outbound", byStaff: false, type: "text", body: "agent answer" },
    { direction: "inbound", byStaff: false, type: "image", body: null },
    { direction: "inbound", byStaff: false, type: "audio", body: null, transcript: "what is the price" },
  ]);
  assert.deepEqual(turns, [
    { role: "customer", text: "hello" },
    { role: "assistant", text: "[موظف] hi, one moment" },
    { role: "assistant", text: "agent answer" },
    { role: "customer", text: "[صورة]" },
    { role: "customer", text: "[رسالة صوتية] what is the price" },
  ]);
});

test("normalizeTurns merges the same speaker, drops empties and starts with the customer", () => {
  assert.deepEqual(normalizeTurns([
    { role: "assistant", text: "old" }, { role: "customer", text: "a" }, { role: "customer", text: "b" }, { role: "assistant", text: " " }, { role: "assistant", text: "c" },
  ]), [{ role: "customer", text: "a\nb" }, { role: "assistant", text: "c" }]);
});

const offered = new Set(["a", "b", "c"]);

test("parseDecision: a normal answer", () => {
  assert.deepEqual(parseDecision('{"reply":"أهلاً","ready_message_ids":["a"],"handoff":false,"handoff_reason":""}', offered),
    { reply: "أهلاً", readyMessageIds: ["a"], handoff: false, handoffReason: "" });
});

test("parseDecision: a code fence is tolerated, unknown ids are dropped, at most two ids", () => {
  const d = parseDecision('```json\n{"reply":"x","ready_message_ids":["zzz","a","a","b","c"]}\n```', offered);
  assert.deepEqual(d.readyMessageIds, ["a", "b"]);
});

test("parseDecision: a hand-over keeps its reason and the reassuring reply", () => {
  const d = parseDecision('{"reply":"زميلي هيتابع","handoff":true,"handoff_reason":"asks for refund"}', offered);
  assert.equal(d.handoff, true);
  assert.equal(d.reply, "زميلي هيتابع");
  assert.equal(d.handoffReason, "asks for refund");
});

test("parseDecision: an answer that says nothing becomes a hand-over", () => {
  const d = parseDecision('{"reply":"","ready_message_ids":["nope"],"handoff":false}', offered);
  assert.equal(d.handoff, true);
  assert.equal(d.handoffReason, "no_answer");
});

test("parseDecision: a reply longer than allowed is handed to a person, not cut in half", () => {
  const d = parseDecision(JSON.stringify({ reply: "x".repeat(REPLY_MAX + 1) }), offered);
  assert.equal(d.reply, "");
  assert.equal(d.handoff, true);
});

test("parseDecision: anything but the agreed JSON is an error", () => {
  assert.throws(() => parseDecision("sure, here you go", offered), /ai.bad_json/);
  assert.throws(() => parseDecision('{"reply": 5}', offered), /ai.bad_json/);
});

test("Gemini: sends the key in a header, asks for JSON, and reads the text and token counts", async () => {
  let seen: { url: string; headers: Record<string, string>; body: { contents: { role: string }[]; generationConfig: { responseMimeType: string } } } | null = null;
  const fetchImpl: Fetch = (async (url: string, init: RequestInit) => {
    seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: '{"reply":"hi"}' }] } }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 8 },
    }));
  }) as Fetch;
  const r = await askGemini({ apiKey: "k".repeat(30), model: "gemini-flash-latest", request: { system: "s", turns: [{ role: "customer", text: "hello" }] }, fetchImpl });
  assert.deepEqual(r, { text: '{"reply":"hi"}', tokensIn: 120, tokensOut: 8, tokensThought: null });
  assert.ok(seen!.url.includes("/models/gemini-flash-latest:generateContent"));
  assert.ok(!seen!.url.includes("kkkk"), "the key is never in the URL");
  assert.equal(seen!.headers["x-goog-api-key"], "k".repeat(30));
  assert.equal(seen!.body.generationConfig.responseMimeType, "application/json");
  assert.equal(seen!.body.contents[0]!.role, "user");
});

test("Gemini: errors become stable codes with no provider text", async () => {
  const run = (status: number) => askGemini({ apiKey: "k".repeat(30), model: "m", request: { system: "s", turns: [{ role: "customer", text: "x" }] }, fetchImpl: reply(status, { error: { message: "secret customer text" } }) });
  await assert.rejects(run(429), (e: AiProviderError) => e.code === "ai.http_429" && !e.message.includes("secret"));
  await assert.rejects(run(403), (e: AiProviderError) => e.code === "ai.http_403");
  await assert.rejects(askGemini({ apiKey: "k".repeat(30), model: "m", request: { system: "s", turns: [{ role: "customer", text: "x" }] }, fetchImpl: reply(200, { promptFeedback: { blockReason: "SAFETY" } }) }), (e: AiProviderError) => e.code === "ai.blocked");
  await assert.rejects(askGemini({ apiKey: "k".repeat(30), model: "m", request: { system: "s", turns: [{ role: "customer", text: "x" }] }, fetchImpl: reply(200, { candidates: [] }) }), (e: AiProviderError) => e.code === "ai.empty");
});

test("Gemini: a model name that could break out of the URL is refused", async () => {
  await assert.rejects(askGemini({ apiKey: "k".repeat(30), model: "../x?key=1", request: { system: "s", turns: [{ role: "customer", text: "x" }] }, fetchImpl: reply(200, {}) }), (e: AiProviderError) => e.code === "ai.bad_model");
});

test("Anthropic: reads the text and usage", async () => {
  const r = await askAnthropic({ apiKey: "k".repeat(30), model: "claude-haiku-5-5", request: { system: "s", turns: [{ role: "customer", text: "hello" }] },
    fetchImpl: reply(200, { content: [{ type: "text", text: '{"reply":"ok"}' }], usage: { input_tokens: 50, output_tokens: 5 } }) });
  assert.deepEqual(r, { text: '{"reply":"ok"}', tokensIn: 50, tokensOut: 5 });
});

test("ask: no key means a clear 'not configured', picked by provider", async () => {
  await assert.rejects(ask({ provider: "gemini" }, { system: "s", turns: [{ role: "customer", text: "x" }] }), (e: AiProviderError) => e.code === "ai.not_configured");
  await assert.rejects(ask({ provider: "anthropic", geminiKey: "k".repeat(30) }, { system: "s", turns: [{ role: "customer", text: "x" }] }), (e: AiProviderError) => e.code === "ai.not_configured");
});

import { selectKnowledge } from "../../src/lib/ai/agent.ts";

const big = (t: string, c: string) => ({ title: t, content: c.padEnd(700, " ."), kind: "info" as const });
test("selectKnowledge: rules and short facts always go, long items only when they match, the rest are listed by title", () => {
  const all = [
    { title: "قاعدة", content: "لا تذكر أسعارًا", kind: "rule" as const },
    { title: "عن نهج", content: "هاتف وعنوان", kind: "info" as const },
    big("دورة إعلانات إنستغرام", "إعلانات إنستقرام ميتا"),
    big("دورة التسويق العصبي", "سلوك المستهلك"),
    big("المواعيد في الدوحة", "الدوحة ديسمبر"),
  ];
  const r = selectKnowledge(all, "عايز مواعيد الدوحة", { top: 1 });
  assert.deepEqual(r.shown.map((k) => k.title), ["قاعدة", "عن نهج", "المواعيد في الدوحة"]);
  assert.deepEqual(r.others, ["دورة إعلانات إنستغرام", "دورة التسويق العصبي"]);
  const none = selectKnowledge(all, "مساء الخير");
  assert.deepEqual(none.shown.map((k) => k.title), ["قاعدة", "عن نهج"]);
  assert.equal(none.others.length, 3);
});

test("askGemini turns thinking off, and asks again without that setting when the model refuses it", async () => {
  const bodies: { generationConfig: { thinkingConfig?: unknown } }[] = [];
  const fake: typeof fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    if (bodies.length === 1) return new Response("{}", { status: 400 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"reply\":\"x\"}" }] } }] }), { status: 200 });
  };
  const r = await askGemini({ apiKey: "k".repeat(30), model: "gemini-x", request: { system: "s", turns: [{ role: "customer", text: "hi" }] }, fetchImpl: fake });
  assert.equal(r.text, "{\"reply\":\"x\"}");
  assert.deepEqual(bodies[0]!.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.equal(bodies[1]!.generationConfig.thinkingConfig, undefined);
});

import { pickGeminiModels } from "../../src/lib/ai/providers.ts";
test("pickGeminiModels: newest stable flash, then newest stable flash-lite; previews and special models are skipped", () => {
  const names = ["models/gemini-2.0-flash", "models/gemini-2.5-flash", "models/gemini-2.5-flash-lite", "models/gemini-3-flash-preview", "models/gemini-2.5-flash-image", "models/gemini-2.5-pro", "models/gemini-2.5-flash-preview-tts", "models/gemini-2.0-flash-lite"];
  assert.deepEqual(pickGeminiModels(names), ["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  assert.deepEqual(pickGeminiModels(["models/gemma-3"]), []);
});

test("ask: a slow first model is followed by the next one; a refused key is not retried", async () => {
  const calls: string[] = [];
  const mk = (first: () => Response | Promise<Response>): Fetch => async (url) => {
    const u = String(url);
    calls.push(u.includes(":generateContent") ? u.split("/models/")[1]!.split(":")[0]! : "list");
    if (u.includes("/models?")) return new Response(JSON.stringify({ models: [
      { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.5-flash-lite", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 });
    if (u.includes("gemini-2.5-flash:")) return first();
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }), { status: 200 });
  };
  const req = { system: "s", turns: [{ role: "customer" as const, text: "hi" }] };
  const slow = await ask({ provider: "gemini", geminiKey: "k".repeat(30) }, req, mk(() => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }));
  assert.equal(slow.model, "gemini-2.5-flash-lite");
  assert.deepEqual(slow.attempts, ["gemini-2.5-flash:ai.timeout", "gemini-2.5-flash-lite:ok"]);
  calls.length = 0;
  await assert.rejects(ask({ provider: "gemini", geminiKey: "k".repeat(30) }, req, mk(() => new Response("{}", { status: 403 }))), (e: AiProviderError) => e.code === "ai.http_403" && e.detail === "gemini-2.5-flash:ai.http_403");
  assert.ok(!calls.includes("gemini-2.5-flash-lite"), "a refused key is not tried again on another model");
});

import { buildRouterPrompt, parseRouterAnswer } from "../../src/lib/ai/agent.ts";
test("router: the prompt numbers the items; the answer is read leniently but only valid, distinct numbers survive", () => {
  const p = buildRouterPrompt([{ title: "دورة كلود للأعمال", content: "ورشة تطبيقية\nمكثفة" }, { title: "المواعيد", content: "الدوحة" }]);
  assert.ok(p.includes("1 | دورة كلود للأعمال | ورشة تطبيقية مكثفة"));
  assert.ok(p.includes("2 | المواعيد | الدوحة"));
  assert.deepEqual(parseRouterAnswer('{"ids":[2,1,2,"1",9,0,1.5]}', 2), [1, 0]);
  assert.deepEqual(parseRouterAnswer('```json\n{"ids":[]}\n```', 2), []);
  assert.equal(parseRouterAnswer("not json", 2), null);
  assert.equal(parseRouterAnswer('{"x":1}', 2), null);
  assert.equal(parseRouterAnswer('{"ids":[1,2,3,4,5,6,7,8]}', 8)!.length, 6);
});
