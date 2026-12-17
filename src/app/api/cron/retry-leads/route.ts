import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/auth/cron";
import { errorCode } from "@/credit/error-code";
import { queueHeldNotices } from "@/leads/held-notice";
import { sendDueNotices } from "@/leads/notice";
import { retryDueLeads } from "@/leads/retry";
import { forgetVisitors } from "@/visitor/forget";
import { noteProgress, recordSuccess } from "@/watch/jobs";
import { checkForTrouble } from "@/watch/owner-alert";
import { testScanStorage } from "@/watch/storage-test";

export const dynamic = "force-dynamic";
/**
 * Covers LEADS_PER_RUN leads of at most about 40 seconds each, one after the other: 240 seconds. Notices go
 * out in the time that is left, and the next run sends the rest.
 */
export const maxDuration = 300;
const LAST_NOTICE_MS = 265_000;
const onProgress = () => noteProgress("retry-leads");

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  const start = Date.now();
  // The leads first: nothing else may delay them.
  const leads = await retryDueLeads(onProgress).catch((error) => {
    console.error("Leads could not be retried", { code: errorCode(error) });
    return null;
  });
  await queueHeldNotices();
  const isChecked = await checkForTrouble(leads === null ? {} : { ranNow: "retry-leads" });
  // With a check that fails nobody would hear of any trouble, so that counts as a job that doesn't work.
  const isDone = leads !== null && isChecked;
  if (isDone) await recordSuccess("retry-leads");
  const notices = await sendDueNotices(start + LAST_NOTICE_MS, onProgress);
  const visitorKeys = await forgetVisitors().catch((error) => {
    console.error("Visitors' keys could not be deleted", { code: errorCode(error) });
    return null;
  });
  // Last, as it may wait for the storage. What it finds is in the email of the next run.
  if (Date.now() - start < LAST_NOTICE_MS) await testScanStorage();
  return NextResponse.json({ leads, notices, visitorKeys }, { status: isDone ? 200 : 500 });
}
