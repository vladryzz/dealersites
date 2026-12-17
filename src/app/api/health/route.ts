import type { NextRequest } from "next/server";
import { isPlatformRequest } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { withTimeout } from "@/leads/timeout";
import { isStopped } from "@/watch/jobs";

export const dynamic = "force-dynamic";

/** Whoever asks, and however often: each server asks the database at most once in this time. */
const ASK_EVERY_MS = 5_000;
const TIMEOUT_MS = 4_000;
let last: { at: number; answer: Promise<boolean> } | undefined;

async function isHealthy(): Promise<boolean> {
  try {
    const job = await withTimeout(
      TIMEOUT_MS,
      () => Object.assign(new Error(), { code: "timeout" }),
      () => prisma.jobRun.findUnique({ where: { name: "retry-leads" } }),
    );
    return !isStopped("retry-leads", job?.lastSuccessAt ?? null, new Date());
  } catch (error) {
    console.error("Health check failed", { code: errorCode(error) });
    return false;
  }
}

/** For an outside monitor: 200 if the database answers and the retry job works, else 503. Nothing more, as anybody can ask. */
export async function GET(request: NextRequest) {
  if (!isPlatformRequest(request)) return new Response(null, { status: 404 });
  const now = Date.now();
  if (!last || now - last.at >= ASK_EVERY_MS) last = { at: now, answer: isHealthy() };
  return new Response(null, { status: (await last.answer) ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
