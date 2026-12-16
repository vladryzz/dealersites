import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import type { ImportRun } from "@/generated/prisma/client";
import type { StepLead } from "./status";

/** Every shopper is promised a reply this soon. */
const PROMISE_MS = 30_000;
export const FIGURE_DAYS = 30;
const HOUR_MS = 60 * 60 * 1000;
/** Imports run every 3 hours (vercel.json), and one may start a little late. */
const IMPORT_OVERDUE_MS = 3.5 * HOUR_MS;

/**
 * The figures of some leads. Null means that there is nothing to count. A lead without a reply is late
 * once its 30 seconds are over, or an outage would look like a good result.
 */
export function leadFigures(leads: StepLead[], now: Date) {
  const replyTimes = leads.flatMap(({ createdAt, replySentAt }) => (replySentAt ? [replySentAt.getTime() - createdAt.getTime()] : []));
  replyTimes.sort((a, b) => a - b);
  const middle = replyTimes.length / 2;
  const median = (replyTimes[Math.ceil(middle) - 1] + replyTimes[Math.floor(middle)]) / 2;

  const inTime = replyTimes.filter((ms) => ms <= PROMISE_MS).length;
  const decided = leads.filter((lead) => lead.replySentAt || now.getTime() - lead.createdAt.getTime() > PROMISE_MS).length;
  const statuses = leads.flatMap((lead) => [lead.replyStatus, lead.adfStatus, lead.dealerAlertStatus]);
  return {
    leads: leads.length,
    medianReplyMs: replyTimes.length > 0 ? median : null,
    // Rounded down, so that 100 means all of them.
    withinPercent: decided > 0 ? Math.floor((inTime / decided) * 100) : null,
    failedSteps: statuses.filter((status) => status === "FAILED").length,
  };
}

export type ImportState = "ok" | "failed" | "overdue" | "never";

/** Overdue comes before failed: then the job itself doesn't run any more. */
export function importState(last: Pick<ImportRun, "startedAt" | "ok"> | null, now: Date): ImportState {
  if (!last) return "never";
  if (now.getTime() - last.startedAt.getTime() > IMPORT_OVERDUE_MS) return "overdue";
  return last.ok ? "ok" : "failed";
}

async function overviewOf(dealer: DealerConfig, now: Date) {
  const { slug: dealerSlug } = dealer;
  const newestRun = { orderBy: { startedAt: "desc" }, select: { startedAt: true, ok: true } } as const;
  const leads = await prisma.lead.findMany({
    where: { dealerSlug, createdAt: { gt: new Date(now.getTime() - FIGURE_DAYS * 24 * HOUR_MS) } },
    select: { createdAt: true, replyStatus: true, replySentAt: true, replyUnclear: true, adfStatus: true, dealerAlertStatus: true },
  });
  const lastImport = await prisma.importRun.findFirst({ where: { dealerSlug }, ...newestRun });
  const lastGood = await prisma.importRun.findFirst({ where: { dealerSlug, ok: true }, ...newestRun });
  return {
    dealer,
    ...leadFigures(leads, now),
    importState: importState(lastImport, now),
    lastImport: lastImport?.startedAt ?? null,
    lastGoodImport: lastGood?.startedAt ?? null,
  };
}

export type DealerOverview = Awaited<ReturnType<typeof overviewOf>>;

/** For the owner only: every dealer with the figures of the last FIGURE_DAYS days. */
export async function dealerOverview(now = new Date()): Promise<DealerOverview[]> {
  const overviews: DealerOverview[] = [];
  for (const dealer of allDealers()) overviews.push(await overviewOf(dealer, now));
  return overviews;
}

/** For the owner only. Three days of imports. */
export const recentImports = (dealerSlug: string) =>
  prisma.importRun.findMany({ where: { dealerSlug }, orderBy: { startedAt: "desc" }, take: 24 });
