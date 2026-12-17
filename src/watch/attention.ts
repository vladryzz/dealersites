import { STRAY_AFTER_MS } from "@/credit/purge";
import { failedApplications } from "@/credit/failures";
import { prisma } from "@/db/client";
import type { DealerConfig } from "@/dealers";
import type { ImportRun } from "@/generated/prisma/client";
import { DUPLICATE } from "@/inventory/feed";
import type { StoredRow } from "@/inventory/import";
import { STEP_FIELDS, type StepName } from "@/leads/delivery";
import { NOT_HELD } from "@/leads/process";
import { JOB_LIMITS_MS } from "./jobs";
import { unusualOpenings } from "./openings";
import { FAILURE_TIMES, worksAgain } from "./proof";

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

export type ImportState = "ok" | "failed" | "overdue" | "never" | "old-file";
/** DealerCenter sends its file once a day. At an import, one this old means that a new one didn't come. */
const OLD_FILE_MS = 26 * HOUR_MS;

type Gaps = Pick<ImportRun, "rows" | "skipped" | "waiting" | "noPrice" | "noMileage" | "noPhoto">;

/**
 * What the last file lacked, or null if nothing that matters. A few cars without a photo or a price are normal.
 * `isSerious`: a tenth of its cars are missing, or half of them have no price, mileage or photo, so the file has
 * probably changed or was never read right.
 */
export function importGaps(last: Gaps | null) {
  if (!last || last.skipped === null) return null;
  const { rows: cars, skipped, noPrice, noMileage, noPhoto, waiting } = last;
  const most = (count: number | null) => count !== null && count >= 2 && count >= cars / 2;
  const isSerious = (skipped >= 2 && skipped >= (cars + skipped) / 10) || [noPrice, noMileage, noPhoto].some(most);
  if (!isSerious && skipped === 0) return null;
  return { isSerious, cars, skipped, noPrice: noPrice ?? 0, noMileage: noMileage ?? 0, noPhoto: noPhoto ?? 0, waiting: waiting ?? 0 };
}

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
    where: {
      purgeAfter: { lt: new Date(missed) },
      OR: [
        { lead: { dealerSlug }, NOT: { encrypted: "" } },
        // By its name: the owner may have deleted the lead.
        { idScanKey: { startsWith: `id-scans/${dealerSlug}/` } },
      ],
    },
  });
  // Scans that no application holds.
  const strays = await prisma.idScanUpload.count({
    where: { key: { startsWith: `id-scans/${dealerSlug}/` }, createdAt: { lt: new Date(missed - STRAY_AFTER_MS) } },
  });
  return applications + strays;
}

/** The emails of one step that failed within a day, by when they failed: a bounce can be reported long after the lead came in. */
async function failuresOf(step: StepName, dealerSlug: string, now: Date) {
  const { failedAt } = STEP_FIELDS[step];
  const failed = await prisma.lead.findMany({
    where: { dealerSlug, ...NOT_HELD, [failedAt]: { gte: new Date(now.getTime() - DAY_MS) } },
    select: FAILURE_TIMES,
    orderBy: { [failedAt]: "asc" },
  });
  return { count: failed.length, since: failed[0]?.[failedAt] ?? null, worksAgain: await worksAgain(step, dealerSlug, null, now) };
}

/** How many of a dealer's latest replies say whether Claude writes them. */
const LATEST_REPLIES = 5;

/**
 * The replies that were sent from the dealer's template, which means that Claude failed or is turned off. The
 * shoppers got an answer all the same, so nothing else would show it.
 */
async function templatesOf(dealerSlug: string, now: Date) {
  const replies = await prisma.lead.findMany({
    where: { dealerSlug, ...NOT_HELD, replySentAt: { not: null }, replySource: { not: null } },
    orderBy: { replySentAt: "desc" },
    take: 500,
    select: { replySentAt: true, replySource: true, replyReason: true },
  });
  const count = (group: typeof replies) => {
    const templates = group.filter(({ replySource }) => replySource === "TEMPLATE");
    return { replies: group.length, templates: templates.length, since: templates.at(-1)?.replySentAt ?? null, reasons: templates.map(({ replyReason }) => replyReason) };
  };
  return {
    latest: count(replies.slice(0, LATEST_REPLIES)),
    ofDay: count(replies.filter(({ replySentAt }) => replySentAt!.getTime() >= now.getTime() - DAY_MS)),
  };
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
  // What the owner was told about, or is about to be.
  const known = await prisma.trouble.findMany({
    where: { key: { in: [`${dealerSlug}:reply`, `${dealerSlug}:template`] }, OR: [{ isOn: true }, { toldOn: true }] },
    select: { key: true },
  });
  const isKnown = (kind: string) => known.some(({ key }) => key === `${dealerSlug}:${kind}`);

  const refusals = await prisma.refusedForms.findMany({ where: { dealerSlug, startsAt: { gt: dayAgo } }, select: { startsAt: true, forms: true } });
  // Counted by ten minutes, so this is the last 50 to 60.
  const recentRefusals = refusals.filter(({ startsAt }) => startsAt.getTime() > now.getTime() - HOUR_MS);
  const sum = (rows: typeof refusals) => rows.reduce((total, { forms }) => total + forms, 0);

  const newestRun = { orderBy: { startedAt: "desc" }, select: { startedAt: true, ok: true, fileChangedAt: true, rows: true, skipped: true, noPrice: true, noMileage: true, noPhoto: true, waiting: true, skippedRows: true } } as const;
  const lastImport = await prisma.importRun.findFirst({ where: { dealerSlug }, ...newestRun });
  const lastGood = lastImport?.ok ? lastImport : await prisma.importRun.findFirst({ where: { dealerSlug, ok: true }, ...newestRun });
  return {
    newHeldLeads,
    lateLeads: late._count,
    lateSince: late._min.createdAt,
    newFailures,
    isReplyTroubleKnown: isKnown("reply"),
    templates: { ...(await templatesOf(dealerSlug, now)), isTroubleKnown: isKnown("template") },
    newFailedSteps: newFailures.reply.count + newFailures.adf.count + newFailures.alert.count,
    refusedForms: sum(refusals),
    manyRefusals: sum(recentRefusals) >= MANY_REFUSALS
      ? { count: sum(recentRefusals), since: new Date(Math.min(...recentRefusals.map(({ startsAt }) => startsAt.getTime()))) }
      : null,
    overdueDeletions: await countOverdueDeletions(dealerSlug, now),
    failedApplications: await failedApplications(dealerSlug, now),
    unusualOpenings: await unusualOpenings({ dealerSlug }, now),
    importState: importState(lastImport, now),
    importGaps: importGaps(lastGood),
    /** What the last import couldn't use, also if its file was rejected. Not the rows whose car came again. */
    skippedRows: ((lastImport?.skippedRows ?? []) as StoredRow[]).filter(({ reason }) => reason !== DUPLICATE),
    lastImport: lastImport?.startedAt ?? null,
    lastGoodImport: lastGood?.startedAt ?? null,
    /** When the file of the last good import was written. */
    lastFile: lastGood?.fileChangedAt ?? null,
  };
}
export type Attention = Awaited<ReturnType<typeof attentionOf>>;
