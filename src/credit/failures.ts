import { prisma } from "@/db/client";
import { errorCode } from "./error-code";

// Credit applications that weren't saved as far as we can tell, through no fault of the shopper: how many per dealer,
// when and why, as a short code. Nothing about the application. Without the database nothing is counted, but then /api/health fails.

const COUNTED_BY_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const KEPT_DAYS = 30;

/** Never throws: the shopper's answer must not depend on it. */
export async function noteFailedApplication(dealerSlug: string, code: string): Promise<void> {
  const lastAt = new Date();
  const startsAt = new Date(Math.floor(lastAt.getTime() / COUNTED_BY_MS) * COUNTED_BY_MS);
  try {
    await prisma.failedApplications.upsert({
      where: { dealerSlug_startsAt_code: { dealerSlug, startsAt, code } },
      create: { dealerSlug, startsAt, code, forms: 1, lastAt },
      update: { forms: { increment: 1 }, lastAt },
      select: { forms: true },
    });
  } catch (error) {
    console.error("Failed application not counted", { dealer: dealerSlug, code: errorCode(error) });
  }
}

/**
 * The failures of the last 24 hours, or null if there are none or a later application was saved. One that failed
 * because its ID scan couldn't be stored needs a later one with a scan, as the shopper may have sent it again without.
 */
export async function failedApplications(dealerSlug: string, now: Date): Promise<{ count: number; since: Date } | null> {
  const rows = await prisma.failedApplications.findMany({ where: { dealerSlug, lastAt: { gt: new Date(now.getTime() - DAY_MS) } }, orderBy: { startsAt: "asc" } });
  const open = [];
  for (const row of rows) {
    const needsScan = row.code === SCAN_FAILURE;
    const later = await prisma.lead.findFirst({
      where: { dealerSlug, createdAt: { gt: row.lastAt }, creditApp: needsScan ? { idScanKey: { not: null } } : { isNot: null } },
      select: { id: true },
    });
    if (!later) open.push(row);
  }
  return open.length > 0 ? { count: open.reduce((sum, { forms }) => sum + forms, 0), since: open[0].startsAt } : null;
}

export const SCAN_FAILURE = "id_storage";

/** For the daily purge. */
export async function deleteOldFailures(): Promise<number> {
  const { count } = await prisma.failedApplications.deleteMany({ where: { lastAt: { lt: new Date(Date.now() - KEPT_DAYS * DAY_MS) } } });
  return count;
}
