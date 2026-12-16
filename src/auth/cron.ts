import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Constant-time check of `Authorization: Bearer ${CRON_SECRET}`. An unset or empty secret refuses all.
 * Every route under /api/cron/ must call it: the middleware lets those paths through on any host.
 */
export function isCronRequest(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
