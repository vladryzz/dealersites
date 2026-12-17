import { after, type NextRequest } from "next/server";
import { isPlatformRequest } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { noteProblem } from "@/leads/bounce";
import { sendDueNotices } from "@/leads/notice";
import { isSigned, looksSigned, readBody, readReport, webhookKey } from "@/leads/webhook";
import { isDue, noteTime } from "@/watch/last-time";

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
  // Anybody can call this, so what is no report costs nothing more.
  if (!looksSigned(request.headers)) return answer(401);
  const body = await readBody(request);
  if (!body) return answer(413);
  if (!isSigned(key, request.headers, body)) {
    if (isDue("report-refused")) {
      console.warn("Report about an email refused", { code: "bad_signature" });
      after(() => noteTime("report-refused"));
    }
    return answer(401);
  }
  if (isDue("report-accepted")) after(() => noteTime("report-accepted"));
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
