import { NextResponse, type NextRequest } from "next/server";
import { isAuthorizedCron } from "@/server/cron";
import { runAgentOnce } from "@/server/ai-agent/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The AI agent's worker, called every minute by Vercel Cron. It answers customer messages that have waited a few seconds on numbers where the
 * agent is switched on (and, while the number is in test mode, only on the listed test conversations). Receiving messages never depends on it.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) return new NextResponse("unauthorized", { status: 401 });
  try {
    const tally = await runAgentOnce(4);
    return NextResponse.json({ ok: true, ...tally });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
