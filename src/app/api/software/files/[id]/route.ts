import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/server/supabase/server";
import { softwareFileTarget } from "@/server/software";
import { errorKey } from "@/lib/errors.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A file or link of a software project. The user's session decides visibility (RLS); uploads are served through a 60-second signed URL. */
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/software/files/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { data: auth } = await (await createClient()).auth.getClaims();
  if (!auth?.claims?.sub) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.redirect(await softwareFileTarget(id), { status: 302, headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: errorKey(err) }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
}
