import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { defineTool, handleMcpBody, ToolError, toolDescriptor } from "../../src/lib/mcp/protocol.ts";
import { zonedDayStart } from "../../src/lib/mcp/dates.ts";

const tools = [
  defineTool({ name: "echo", title: "Echo", description: "d", readOnly: true, schema: z.object({ text: z.string().max(5), n: z.number().int().default(1) }), run: async (_c: { who: string }, a) => `${a.text}x${a.n}` }),
  defineTool({ name: "boom", title: "Boom", description: "d", readOnly: false, schema: z.object({}), run: async () => { throw new ToolError("nope"); } }),
  defineTool({ name: "crash", title: "Crash", description: "d", readOnly: false, schema: z.object({}), run: async () => { throw new Error("secret internals"); } }),
];
const ctx = { who: "a" };
const call = (body: unknown) => handleMcpBody(body, tools, ctx);

test("initialize answers with a supported version, the tools capability and no secrets", async () => {
  const r = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
  const res = (r.body as { result: { protocolVersion: string; capabilities: Record<string, unknown> } }).result;
  assert.equal(r.status, 200);
  assert.equal(res.protocolVersion, "2025-03-26");
  assert.ok("tools" in res.capabilities);
  assert.equal(((await call({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999" } })).body as { result: { protocolVersion: string } }).result.protocolVersion, "2025-06-18");
});

test("a notification gets no reply (202) and an unknown method an error", async () => {
  assert.deepEqual(await call({ jsonrpc: "2.0", method: "notifications/initialized" }), { status: 202, body: null });
  assert.equal(((await call({ jsonrpc: "2.0", id: 3, method: "nope" })).body as { error: { code: number } }).error.code, -32601);
  assert.equal(((await call({ nonsense: true })).body as { error: { code: number } }).error.code, -32600);
});

test("tools/list describes every tool with a JSON schema and honest hints", async () => {
  const list = ((await call({ jsonrpc: "2.0", id: 4, method: "tools/list" })).body as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> }; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[] } }).result.tools;
  assert.deepEqual(list.map((t) => t.name), ["echo", "boom", "crash"]);
  assert.ok("text" in list[0]!.inputSchema.properties);
  assert.equal(list[0]!.annotations.readOnlyHint, true);
  assert.equal(list[1]!.annotations.readOnlyHint, false);
  assert.ok(!("$schema" in (toolDescriptor(tools[0]!).inputSchema as Record<string, unknown>)));
});

test("tools/call runs with validated arguments; bad arguments and failures come back as tool errors, never as internals", async () => {
  const ok = (await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo", arguments: { text: "hi" } } })).body as { result: { content: { text: string }[]; isError?: boolean } };
  assert.equal(ok.result.content[0]!.text, "hix1");
  const bad = (await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "echo", arguments: { text: "too long here" } } })).body as { result: { isError: boolean; content: { text: string }[] } };
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0]!.text, /Invalid arguments: text/);
  assert.equal(((await call({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "boom" } })).body as { result: { content: { text: string }[] } }).result.content[0]!.text, "nope");
  const crash = (await call({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "crash" } })).body as { result: { isError: boolean; content: { text: string }[] } };
  assert.equal(crash.result.isError, true);
  assert.ok(!crash.result.content[0]!.text.includes("secret"));
  assert.equal(((await call({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "missing" } })).body as { error: { code: number } }).error.code, -32602);
});

test("batches are answered together and over-large ones refused", async () => {
  const r = await call([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]);
  assert.equal((r.body as unknown[]).length, 1);
  assert.equal((await call([])).status, 400);
  assert.equal((await call(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" })))).status, 400);
});

test("a company day starts at its own local midnight", () => {
  assert.equal(zonedDayStart("2026-12-09", "Africa/Cairo").toISOString(), "2026-12-08T22:00:00.000Z");
  assert.equal(zonedDayStart("2026-12-09", "UTC").toISOString(), "2026-12-09T00:00:00.000Z");
  assert.equal(zonedDayStart("2026-12-09", "Asia/Qatar").toISOString(), "2026-12-08T21:00:00.000Z");
});
