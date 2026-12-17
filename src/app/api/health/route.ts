import type { NextRequest } from "next/server";
import { isPlatformRequest } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { withTimeout } from "@/leads/timeout";
import { isOverdue } from "@/watch/jobs";
import { undelivered } from "@/watch/undelivered";

export const dynamic = "force-dynamic";

/** Whoever asks, and however often: each server asks the database at most once in this time, with two small queries. */
const ASK_EVERY_MS = 5_000;
const TIMEOUT_MS = 4_000;
let last: { at: number; answer: Promise<boolean> } | undefined;

async function isHealthy(): Promise<boolean> {
  try {
    return await withTimeout(
      TIMEOUT_MS,
      () => Object.assign(new Error(), { code: "timeout" }),
      async () => {
        const now = new Date();
        const job = await prisma.jobRun.findUnique({ where: { name: "retry-leads" } });
        return job !== null && !isOverdue("retry-leads", job, now) && (await undelivered("owner", now, { forHealth: true })) === null;
      },
    );
  } catch (error) {
    console.error("Health check failed", { code: errorCode(error) });
    return false;
  }
}

/**
 * For an outside monitor: 200 if the database answers, the retry job works and the owner's alerts arrive, else
 * 503. The last, because nothing else can speak when email itself is down. Nothing more, as anybody can ask.
 */
export async function GET(request: NextRequest) {
  if (!isPlatformRequest(request)) return new Response(null, { status: 404 });
  const now = Date.now();
  if (!last || now - last.at >= ASK_EVERY_MS) last = { at: now, answer: isHealthy() };
  return new Response(null, { status: (await last.answer) ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
