import { STRAY_AFTER_MS } from "@/credit/purge";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import type { ImportRun } from "@/generated/prisma/client";
import { STEP_FIELDS, type StepName } from "@/leads/delivery";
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
/** After an email went out, a problem with it is reported within this time, if ever. Mostly it takes seconds. */
const PROVEN_AFTER_MS = HOUR_MS;
/** So many refused forms in an hour are more than a shopper or two who sent too many. */
export const MANY_REFUSALS = 20;

export type ImportState = "ok" | "failed" | "overdue" | "never" | "old-file";
/** DealerCenter sends its file once a day. At an import, one this old means that a new one didn't come. */
const OLD_FILE_MS = 26 * HOUR_MS;

/** Overdue comes before failed: then the job itself doesn't run any more. */
export function importState(last: Pick<ImportRun, "startedAt" | "ok" | "fileChangedAt"> | null, now: Date): ImportState {
  if (!last) return "never";
  if (now.getTime() - last.startedAt.getTime() > JOB_LIMITS_MS["import-inventory"]) return "overdue";
  if (!last.ok) return "failed";
  // Not as of now: a newer file may be waiting for the next import.
  return last.fileChangedAt && last.startedAt.getTime() - last.fileChangedAt.getTime() >= OLD_FILE_MS ? "old-file" : "ok";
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

const FAILURE_TIMES = { replyFailedAt: true, adfFailedAt: true, alertFailedAt: true } as const;

/**
 * The emails of one step that failed within a day, by when they failed: a bounce can be reported long after the
 * lead came in. `worksAgain`: a later one was sent, and nothing bad was reported about it for an hour.
 */
async function failuresOf(step: StepName, dealerSlug: string, now: Date) {
  const { status, problem, sentAt, failedAt } = STEP_FIELDS[step];
  const ofStep = { dealerSlug, ...NOT_HELD };
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const failed = await prisma.lead.findMany({ where: { ...ofStep, [failedAt]: { gte: dayAgo } }, select: FAILURE_TIMES, orderBy: { [failedAt]: "asc" } });
  // However long ago, as a trouble can end long after it.
  const last = await prisma.lead.findFirst({ where: { ...ofStep, [failedAt]: { not: null } }, select: FAILURE_TIMES, orderBy: { [failedAt]: "desc" } });
  const proof = last && (await prisma.lead.findFirst({
    where: { ...ofStep, [status]: "SENT", [problem]: null, [sentAt]: { gt: last[failedAt]!, lte: new Date(now.getTime() - PROVEN_AFTER_MS) } },
    select: { id: true },
  }));
  return { count: failed.length, since: failed[0]?.[failedAt] ?? null, worksAgain: Boolean(proof) };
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
  const newFailures = {
    reply: await failuresOf("reply", dealerSlug, now),
    adf: await failuresOf("adf", dealerSlug, now),
    alert: await failuresOf("alert", dealerSlug, now),
  };

  const refusals = await prisma.refusedForms.findMany({ where: { dealerSlug, startsAt: { gt: dayAgo } }, select: { startsAt: true, forms: true } });
  // Counted by ten minutes, so this is the last 50 to 60.
  const recentRefusals = refusals.filter(({ startsAt }) => startsAt.getTime() > now.getTime() - HOUR_MS);
  const sum = (rows: typeof refusals) => rows.reduce((total, { forms }) => total + forms, 0);

  const newestRun = { orderBy: { startedAt: "desc" }, select: { startedAt: true, ok: true, fileChangedAt: true } } as const;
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
      ? { count: sum(recentRefusals), since: new Date(Math.min(...recentRefusals.map(({ startsAt }) => startsAt.getTime()))) }
      : null,
    overdueDeletions: await countOverdueDeletions(dealerSlug, now),
    importState: importState(lastImport, now),
    lastImport: lastImport?.startedAt ?? null,
    lastGoodImport: lastGood?.startedAt ?? null,
    /** When the file of the last good import was written. */
    lastFile: lastGood?.fileChangedAt ?? null,
  };
}
export type Attention = Awaited<ReturnType<typeof attentionOf>>;
