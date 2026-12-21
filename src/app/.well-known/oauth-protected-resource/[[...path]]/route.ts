import { NextResponse } from "next/server";
import { publicEnv } from "@/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 9728 protected-resource metadata: tells Claude that /api/mcp is protected and that Supabase Auth (the project's OAuth server) is
 * where to sign in. Public by design; it holds no secret.
 */
export function GET() {
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return NextResponse.json({
    resource: `${base}/api/mcp`,
    authorization_servers: [`${publicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/auth/v1`],
    bearer_methods_supported: ["header"],
    resource_name: "CRM Hub",
  }, { headers: { "Cache-Control": "public, max-age=300" } });
}
