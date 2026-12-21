import { NextResponse } from "next/server";
import { handleMcpBody } from "@/lib/mcp/protocol.ts";
import { authenticate } from "@/server/mcp/auth";
import { MCP_TOOLS } from "@/server/mcp/tools";
import { publicEnv } from "@/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const appUrl = () => (process.env.APP_URL ?? "").replace(/\/$/, "");

/** Claude learns where to sign in from this challenge (RFC 9728 protected-resource metadata). */
function unauthorized() {
  return new NextResponse(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer resource_metadata="${appUrl()}/.well-known/oauth-protected-resource/api/mcp"` },
  });
}

/** The CRM's MCP endpoint: Claude connects here with a Supabase OAuth token; every query then runs as that person (RLS). */
export async function POST(request: Request) {
  publicEnv();
  const ctx = await authenticate(request);
  if (!ctx) return unauthorized();
  // 120 calls a minute per person (the database counts; if the counter itself fails the call goes through)
  const { data: allowed } = await ctx.db.rpc("rate_limit_hit", { p_action: "mcp", p_key: "", p_limit: 120, p_window_seconds: 60 });
  if (allowed === false) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "30" } });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 }); }
  const reply = await handleMcpBody(body, MCP_TOOLS, ctx);
  return reply.body === null ? new NextResponse(null, { status: reply.status }) : NextResponse.json(reply.body, { status: reply.status, headers: { "Cache-Control": "no-store" } });
}

export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
