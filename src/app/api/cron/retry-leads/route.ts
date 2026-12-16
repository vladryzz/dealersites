import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { retryDueLeads } from "@/leads/retry";

export const dynamic = "force-dynamic";
/** Covers LEADS_PER_RUN leads of at most about 40 seconds each, one after the other: 240 seconds. */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  return NextResponse.json({ leads: await retryDueLeads() });
}
