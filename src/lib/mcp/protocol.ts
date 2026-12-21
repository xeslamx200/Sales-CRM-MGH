/**
 * The Model Context Protocol over HTTP ("Streamable HTTP", stateless, JSON replies): just enough JSON-RPC for Claude's connectors to
 * initialize, list the tools and call them. Pure (no framework, no database) so it is unit-tested.
 */
import { z } from "zod";

export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_INFO = { name: "crm-hub", version: "1.0.0" } as const;

export type ToolResult = { text: string };

/** A tool as the protocol sees it: arguments arrive as unchecked JSON and are validated here. */
export type McpTool<C> = {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  schema: z.ZodType;
  call: (ctx: C, rawArguments: unknown) => Promise<ToolResult>;
};

export function defineTool<C, S extends z.ZodType>(def: {
  name: string; title: string; description: string; readOnly: boolean; schema: S;
  run: (ctx: C, args: z.output<S>) => Promise<string>;
}): McpTool<C> {
  return {
    name: def.name, title: def.title, description: def.description, readOnly: def.readOnly, schema: def.schema,
    call: async (ctx, raw) => ({ text: await def.run(ctx, def.schema.parse(raw ?? {})) }),
  };
}

/** A failure the person should read (wrong id, not allowed ...), shown to Claude as the tool's error text. */
export class ToolError extends Error {}

type Json = Record<string, unknown>;
export type RpcReply = { status: number; body: unknown };

const rpcError = (id: unknown, code: number, message: string): Json => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export function toolDescriptor<C>(t: McpTool<C>): Json {
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(t.schema) as Json;
  return {
    name: t.name, title: t.title, description: t.description, inputSchema,
    annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
  };
}

async function handleOne<C>(msg: unknown, tools: readonly McpTool<C>[], ctx: C): Promise<Json | null> {
  if (!isObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(isObject(msg) ? msg.id : null, -32600, "Invalid request");
  const { id, method } = msg;
  const params = isObject(msg.params) ? msg.params : {};
  if (id === undefined) return null;   // a notification (for example notifications/initialized): no reply
  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : SUPPORTED_VERSIONS[0];
      return { jsonrpc: "2.0", id, result: { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
        instructions: "CRM data of the companies the signed-in person manages. Answer from tool results only; never invent customers, numbers or messages." } };
    }
    case "ping": return { jsonrpc: "2.0", id, result: {} };
    case "tools/list": return { jsonrpc: "2.0", id, result: { tools: tools.map((t) => toolDescriptor(t)) } };
    case "tools/call": {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(params.name)}`);
      try {
        const out = await tool.call(ctx, params.arguments);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: out.text }] } };
      } catch (e) {
        const text = e instanceof ToolError ? e.message
          : e instanceof z.ZodError ? `Invalid arguments: ${e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`
          : "The request could not be completed.";
        return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text }] } };
      }
    }
    default: return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/** One HTTP POST body (a message or a batch of them) to the reply to send. */
export async function handleMcpBody<C>(body: unknown, tools: readonly McpTool<C>[], ctx: C): Promise<RpcReply> {
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > 20) return { status: 400, body: rpcError(null, -32600, "Invalid batch") };
    const replies = (await Promise.all(body.map((m) => handleOne(m, tools, ctx)))).filter((r): r is Json => r !== null);
    return replies.length === 0 ? { status: 202, body: null } : { status: 200, body: replies };
  }
  const reply = await handleOne(body, tools, ctx);
  return reply === null ? { status: 202, body: null } : { status: 200, body: reply };
}
