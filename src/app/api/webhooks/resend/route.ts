import { after, type NextRequest } from "next/server";
import { isPlatformRequest } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { noteProblem } from "@/leads/bounce";
import { sendDueNotices } from "@/leads/notice";
import { isSigned, readReport, webhookKey } from "@/leads/webhook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const answer = (status: number) => new Response(null, { status });

/**
 * Resend reports here what became of an email. Only its signature counts. What the event holds is never stored
 * or logged: it has addresses and subjects. After an error Resend sends the event again later.
 */
export async function POST(request: NextRequest) {
  if (!isPlatformRequest(request)) return answer(404);
  const key = webhookKey();
  if (!key) return answer(503);
  const body = Buffer.from(await request.arrayBuffer());
  if (!isSigned(key, request.headers, body)) return answer(401);
  const report = readReport(body);
  if (!report) return answer(200);
  try {
    await noteProblem(report);
  } catch (error) {
    console.error("Report about an email not noted", { code: errorCode(error) });
    return answer(500);
  }
  // At once. If this fails, the retry job does it.
  after(() => sendDueNotices(Date.now() + 40_000));
  return answer(200);
}
