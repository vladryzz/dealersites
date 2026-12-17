import { prisma } from "@/db/client";
import { MAX_ATTEMPTS, NOT_HELD, processLead, STEPS } from "./process";

/** One after the other within the cron route's `maxDuration`. The rest is due again a minute later. */
export const LEADS_PER_RUN = 6;

/** A younger lead belongs to the run that starts right after its form was sent. */
const FIRST_RUN_MS = 45_000;

/** Processes the leads that are due, oldest due first. Returns how many it took on. Says after each that it is done with it. */
export async function retryDueLeads(onProgress: () => Promise<void> = async () => {}): Promise<number> {
  const now = new Date();
  await closeInterrupted(now);
  const due = await prisma.lead.findMany({
    where: {
      ...NOT_HELD,
      nextAttemptAt: { lte: now },
      createdAt: { lt: new Date(now.getTime() - FIRST_RUN_MS) },
      attempts: { lt: MAX_ATTEMPTS },
    },
    orderBy: { nextAttemptAt: "asc" },
    take: LEADS_PER_RUN,
    select: { id: true },
  });
  // processLead never throws, so one lead can't stop the others.
  for (const { id } of due) {
    await processLead(id);
    await onProgress();
  }
  return due.length;
}

/** Leads whose last attempt died halfway: nothing will try them again, so they must show as FAILED. */
async function closeInterrupted(now: Date): Promise<void> {
  const dead = { ...NOT_HELD, nextAttemptAt: { lte: now }, attempts: { gte: MAX_ATTEMPTS } };
  const results = await prisma.$transaction([
    // While the texts still say which emails may have arrived.
    prisma.lead.updateMany({ where: { ...dead, adfStatus: { not: "SENT" }, adfText: { not: null } }, data: { adfUnclear: true } }),
    prisma.lead.updateMany({ where: { ...dead, dealerAlertStatus: { not: "SENT" }, alertText: { not: null } }, data: { alertUnclear: true } }),
    ...STEPS.map(({ status, failedAt }) =>
      prisma.lead.updateMany({ where: { ...dead, [status]: { not: "SENT" } }, data: { [status]: "FAILED", [failedAt]: now } }),
    ),
    prisma.lead.updateMany({
      where: dead,
      data: { nextAttemptAt: null, lastError: "run:interrupted", adfText: null, alertSubject: null, alertText: null },
    }),
  ]);
  const count = results.at(-1)!.count;
  if (count > 0) console.error("Leads given up after a dead last attempt", { count });
}
