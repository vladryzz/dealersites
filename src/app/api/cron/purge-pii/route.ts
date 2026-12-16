import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { errorCode } from "@/credit/error-code";
import { purgeCreditApps } from "@/credit/purge";

export const dynamic = "force-dynamic";
/** The purge stops by itself before this. */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  try {
    const counts = await purgeCreditApps();
    const isComplete = counts.failed === 0 && counts.left === 0;
    // A failed job is what the host's monitoring sees.
    if (!isComplete) console.error("Purge incomplete", counts);
    return NextResponse.json(counts, { status: isComplete ? 200 : 500 });
  } catch (error) {
    const code = errorCode(error);
    console.error("Purge stopped", { code });
    return NextResponse.json({ error: code }, { status: 500 });
  }
}
