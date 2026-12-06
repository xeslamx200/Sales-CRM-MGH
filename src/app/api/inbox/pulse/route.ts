import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/server/supabase/server";
import { COMPANY_COOKIE, getViewer } from "@/server/auth/viewer";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pulseQueries(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  return Promise.all([
    supabase.from("conversations").select("last_message_at").in("company_id", ids).not("last_message_at", "is", null)
      .order("last_message_at", { ascending: false }).limit(1),
    supabase.from("conversations").select("id", { count: "exact", head: true }).in("company_id", ids).gt("unread_count", 0),
  ]);
}

/**
 * A very small answer for the live inbox: the time of the latest message and how many conversations are unread, for the conversations this
 * person may see in the active company (RLS decides). The browser compares it with the previous answer and refreshes the page when it changes,
 * so a new WhatsApp message shows up without a manual refresh. No message text, name or number is ever returned here.
 */
export async function GET() {
  const supabase = await createClient();
  // local check of the session token (no request to the Auth server); getViewer then reads the profile and companies in one round trip
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return new NextResponse(null, { status: 401 });
  // Fast path: the company being worked in is in a cookie, so there is no need to load the whole viewer (profile, companies, roles: 4 queries)
  // on every poll. RLS still decides what is counted; a cookie that is not one of the user's companies finds nothing and falls through to the full path.
  const wanted = (await cookies()).get(COMPANY_COOKIE)?.value;
  let ids: string[] | null = wanted && UUID.test(wanted) ? [wanted] : null;
  let [latest, unread] = ids ? await pulseQueries(supabase, ids) : [null, null];
  if (!ids || latest?.error || unread?.error || !latest?.data?.length) {
    const viewer = await getViewer();
    ids = viewer.scopeCompanyIds;
    if (ids.length === 0) return NextResponse.json({ token: "0|0" }, { headers: { "Cache-Control": "no-store" } });
    [latest, unread] = await pulseQueries(supabase, ids);
  }
  if (!latest || !unread) return NextResponse.json({ token: null }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (latest.error || unread.error) return NextResponse.json({ token: null }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ token: `${latest.data?.[0]?.last_message_at ?? "0"}|${unread.count ?? 0}` }, { headers: { "Cache-Control": "no-store" } });
}
