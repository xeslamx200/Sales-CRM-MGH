import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/server/supabase/server";
import { quickReplyFileUrl } from "@/server/whatsapp/quick-replies";
import { errorKey } from "@/lib/errors.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A file of a ready message, for the previews. The user's session decides visibility (RLS on quick_replies: the active messages of their
 * companies); the file is served by Storage through a 60-second signed URL, so nothing public links to it.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/quick-replies/[id]/[index]">) {
  const { id, index } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{1,2}$/.test(index)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const url = await quickReplyFileUrl(id, Number(index));
    return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    const key = errorKey(err);
    return NextResponse.json({ error: key }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
}
