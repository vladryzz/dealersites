import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { errorCode } from "@/credit/error-code";
import { sendHeldNotices } from "@/leads/held-notice";
import { retryDueLeads } from "@/leads/retry";
import { forgetVisitors } from "@/visitor/forget";

export const dynamic = "force-dynamic";
/**
 * Covers LEADS_PER_RUN leads of at most about 40 seconds each, one after the other: 240 seconds. Then at
 * most one email per dealer, each of at most 8 seconds.
 */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  const leads = await retryDueLeads();
  const heldNotices = await sendHeldNotices();
  const visitorKeys = await forgetVisitors().catch((error) => {
    console.error("Visitors' keys could not be deleted", { code: errorCode(error) });
    return null;
  });
  return NextResponse.json({ leads, heldNotices, visitorKeys });
}
