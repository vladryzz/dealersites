import { prisma } from "@/db/client";
import { STEP_FIELDS, type StepName } from "@/leads/delivery";
import { NOT_HELD } from "@/leads/process";

/** After an email went out, a problem with it is reported within this time, if ever. Mostly it takes seconds. */
const PROVEN_AFTER_MS = 60 * 60 * 1000;
export const FAILURE_TIMES = { replyFailedAt: true, adfFailedAt: true, alertFailedAt: true } as const;

/**
 * Whether a dealer's emails of one step work again after a failure: a later one was sent, and nothing bad was
 * reported about it for an hour. One that failed after `failedAt` has to be followed by a good one too.
 */
export async function worksAgain(step: StepName, dealerSlug: string, failedAt: Date | null, now: Date): Promise<boolean> {
  const fields = STEP_FIELDS[step];
  const ofStep = { dealerSlug, ...NOT_HELD };
  // However long ago, as a trouble can end long after it.
  const last = await prisma.lead.findFirst({ where: { ...ofStep, [fields.failedAt]: { not: null } }, select: FAILURE_TIMES, orderBy: { [fields.failedAt]: "desc" } });
  const failures = [failedAt, last?.[fields.failedAt]].flatMap((time) => (time ? [time.getTime()] : []));
  if (failures.length === 0) return false;
  const proof = await prisma.lead.findFirst({
    where: {
      ...ofStep,
      [fields.status]: "SENT",
      [fields.problem]: null,
      [fields.sentAt]: { gt: new Date(Math.max(...failures)), lte: new Date(now.getTime() - PROVEN_AFTER_MS) },
    },
    select: { id: true },
  });
  return proof !== null;
}
