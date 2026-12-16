import { STRAY_AFTER_MS } from "@/credit/purge";
import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import type { ImportRun } from "@/generated/prisma/client";
import { NOT_HELD } from "@/leads/process";
import type { StepLead } from "./status";

/** Every shopper is promised a reply this soon. */
const PROMISE_MS = 30_000;
export const FIGURE_DAYS = 30;
const HOUR_MS = 60 * 60 * 1000;
/** Imports run every 3 hours (vercel.json), and one may start a little late. */
const IMPORT_OVERDUE_MS = 3.5 * HOUR_MS;

/**
 * After this an unsent step is trouble, whatever its status says: a first run takes a minute at most, the
 * retry job comes within the next, and its own run takes one too. A step is marked FAILED only after six
 * attempts, and never if that job is dead.
 */
const LATE_MS = 3 * 60_000;
/** The purge runs once a day, at times a little later than the day before. Whatever is this much over its time was missed by it. */
const DELETION_OVERDUE_MS = 26 * HOUR_MS;

/**
 * The figures of some leads. Null means that there is nothing to count. A lead without a reply is late
 * once its 30 seconds are over, or an outage would look like a good result. Held leads are counted, but
 * nothing is to be sent for them, so they say nothing about how well that works.
 */
export function leadFigures(all: StepLead[], now: Date) {
  const leads = all.filter(({ heldReason }) => heldReason === null);
  const replyTimes = leads.flatMap(({ createdAt, replySentAt }) => (replySentAt ? [replySentAt.getTime() - createdAt.getTime()] : []));
  replyTimes.sort((a, b) => a - b);
  const middle = replyTimes.length / 2;
  const median = (replyTimes[Math.ceil(middle) - 1] + replyTimes[Math.floor(middle)]) / 2;

  const inTime = replyTimes.filter((ms) => ms <= PROMISE_MS).length;
  const decided = leads.filter((lead) => lead.replySentAt || now.getTime() - lead.createdAt.getTime() > PROMISE_MS).length;
  const statuses = leads.flatMap((lead) => [lead.replyStatus, lead.adfStatus, lead.dealerAlertStatus]);
  return {
    leads: all.length,
    heldLeads: all.length - leads.length,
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

/** Credit applications and ID scans that the purge should have deleted long ago. */
async function overdueDeletions(dealerSlug: string, now: Date): Promise<number> {
  const missed = now.getTime() - DELETION_OVERDUE_MS;
  const applications = await prisma.creditApp.count({
    where: { lead: { dealerSlug }, purgeAfter: { lt: new Date(missed) }, OR: [{ NOT: { encrypted: "" } }, { idScanKey: { not: null } }] },
  });
  // Scans that no application holds.
  const strays = await prisma.idScanUpload.count({
    where: { key: { startsWith: `id-scans/${dealerSlug}/` }, createdAt: { lt: new Date(missed - STRAY_AFTER_MS) } },
  });
  return applications + strays;
}

async function overviewOf(dealer: DealerConfig, now: Date) {
  const { slug: dealerSlug } = dealer;
  const newestRun = { orderBy: { startedAt: "desc" }, select: { startedAt: true, ok: true } } as const;
  const leads = await prisma.lead.findMany({
    where: { dealerSlug, createdAt: { gt: new Date(now.getTime() - FIGURE_DAYS * 24 * HOUR_MS) } },
    select: { createdAt: true, replyStatus: true, replySentAt: true, replyUnclear: true, adfStatus: true, adfUnclear: true, dealerAlertStatus: true, alertUnclear: true, heldReason: true },
  });
  // However old they are: an old one still needs somebody.
  const lateLeads = await prisma.lead.count({
    where: {
      dealerSlug,
      ...NOT_HELD,
      createdAt: { lt: new Date(now.getTime() - LATE_MS) },
      OR: [{ replyStatus: "PENDING" }, { adfStatus: "PENDING" }, { dealerAlertStatus: "PENDING" }],
    },
  });
  const refused = await prisma.refusedForms.aggregate({
    // Counted by the hour, so this can reach back almost 25.
    where: { dealerSlug, hour: { gt: new Date(now.getTime() - 25 * HOUR_MS) } },
    _sum: { forms: true },
  });
  const lastImport = await prisma.importRun.findFirst({ where: { dealerSlug }, ...newestRun });
  const lastGood = await prisma.importRun.findFirst({ where: { dealerSlug, ok: true }, ...newestRun });
  return {
    dealer,
    ...leadFigures(leads, now),
    /** Somebody should look at these, as long as the shopper may still be waiting. */
    newHeldLeads: leads.filter(({ heldReason, createdAt }) => heldReason && now.getTime() - createdAt.getTime() <= 24 * HOUR_MS).length,
    refusedForms: refused._sum.forms ?? 0,
    lateLeads,
    overdueDeletions: await overdueDeletions(dealerSlug, now),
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
