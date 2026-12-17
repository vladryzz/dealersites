import { STRAY_AFTER_MS } from "@/credit/purge";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import type { ImportRun } from "@/generated/prisma/client";
import { failedSteps, type StepName } from "@/leads/delivery";
import { NOT_HELD } from "@/leads/process";
import { JOB_LIMITS_MS } from "./jobs";

// What makes a dealer need attention. /admin and the emails to the owner both ask here, so they always agree.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * After this an unsent step is trouble, whatever its status says: a first run takes a minute at most, the
 * retry job comes within the next, and its own run takes one too. A step is marked FAILED only after six
 * attempts, and never if that job is dead.
 */
const LATE_MS = 3 * 60_000;
/** The purge runs once a day, at times a little later than the day before. Whatever is this much over its time was missed by it. */
const DELETION_OVERDUE_MS = JOB_LIMITS_MS["purge-pii"];
/** So many refused forms in an hour are more than a shopper or two who sent too many. */
export const MANY_REFUSALS = 20;

export type ImportState = "ok" | "failed" | "overdue" | "never";

/** Overdue comes before failed: then the job itself doesn't run any more. */
export function importState(last: Pick<ImportRun, "startedAt" | "ok"> | null, now: Date): ImportState {
  if (!last) return "never";
  if (now.getTime() - last.startedAt.getTime() > JOB_LIMITS_MS["import-inventory"]) return "overdue";
  return last.ok ? "ok" : "failed";
}

/** Credit applications and ID scans that the purge should have deleted long ago. */
async function countOverdueDeletions(dealerSlug: string, now: Date): Promise<number> {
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

/** How one dealer is doing right now. */
export async function attentionOf({ slug: dealerSlug }: DealerConfig, now: Date) {
  const dayAgo = new Date(now.getTime() - DAY_MS);
  // Somebody should look at these, as long as the shopper may still be waiting.
  const newHeldLeads = await prisma.lead.count({ where: { dealerSlug, heldReason: { not: null }, createdAt: { gte: dayAgo } } });
  // However old they are: an old one still needs somebody.
  const late = await prisma.lead.aggregate({
    where: {
      dealerSlug,
      ...NOT_HELD,
      createdAt: { lt: new Date(now.getTime() - LATE_MS) },
      OR: [{ replyStatus: "PENDING" }, { adfStatus: "PENDING" }, { dealerAlertStatus: "PENDING" }],
    },
    _count: true,
    _min: { createdAt: true },
  });
  // For a day, by when they failed: a bounce can be reported long after the lead came in.
  const failedLeads = await prisma.lead.findMany({
    where: { dealerSlug, ...NOT_HELD, failedAt: { gte: dayAgo } },
    select: { failedAt: true, replyStatus: true, replyProblem: true, adfStatus: true, adfProblem: true, dealerAlertStatus: true, alertProblem: true },
    orderBy: { failedAt: "asc" },
  });
  const failuresOf = (step: StepName) => {
    const leads = failedLeads.filter((lead) => failedSteps(lead).includes(step));
    return { count: leads.length, since: leads[0]?.failedAt ?? null };
  };
  const newFailures = { reply: failuresOf("reply"), adf: failuresOf("adf"), alert: failuresOf("alert") };

  // Counted by the hour, so this can reach back almost 25.
  const refusals = await prisma.refusedForms.findMany({
    where: { dealerSlug, hour: { gt: new Date(now.getTime() - 25 * HOUR_MS) } },
    select: { hour: true, forms: true },
  });
  // This hour on the clock and the one before: together they hold any 60 minutes that end now.
  const recentRefusals = refusals.filter(({ hour }) => hour.getTime() > now.getTime() - 2 * HOUR_MS);
  const sum = (rows: typeof refusals) => rows.reduce((total, { forms }) => total + forms, 0);

  const newestRun = { orderBy: { startedAt: "desc" }, select: { startedAt: true, ok: true } } as const;
  const lastImport = await prisma.importRun.findFirst({ where: { dealerSlug }, ...newestRun });
  const lastGood = lastImport?.ok ? lastImport : await prisma.importRun.findFirst({ where: { dealerSlug, ok: true }, ...newestRun });
  return {
    newHeldLeads,
    lateLeads: late._count,
    lateSince: late._min.createdAt,
    newFailures,
    newFailedSteps: newFailures.reply.count + newFailures.adf.count + newFailures.alert.count,
    refusedForms: sum(refusals),
    manyRefusals: sum(recentRefusals) >= MANY_REFUSALS
      ? { count: sum(recentRefusals), since: new Date(Math.min(...recentRefusals.map(({ hour }) => hour.getTime()))) }
      : null,
    overdueDeletions: await countOverdueDeletions(dealerSlug, now),
    importState: importState(lastImport, now),
    lastImport: lastImport?.startedAt ?? null,
    lastGoodImport: lastGood?.startedAt ?? null,
  };
}
export type Attention = Awaited<ReturnType<typeof attentionOf>>;
