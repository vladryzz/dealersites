import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { errorCode } from "@/credit/error-code";
import { purgeCreditApps } from "@/credit/purge";

export const dynamic = "force-dynamic";
/** Applications that are left when the time runs out are still due on the next run. */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  try {
    return NextResponse.json(await purgeCreditApps());
  } catch (error) {
    const code = errorCode(error);
    console.error("Purge stopped", { code });
    return NextResponse.json({ error: code }, { status: 500 });
  }
}
