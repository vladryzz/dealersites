import { prisma } from "@/db/client";
import type { DeliveryProblem, Lead } from "@/generated/prisma/client";
import { STEP_FIELDS, STEP_NAMES, type StepName } from "./delivery";
import { isLeadId } from "./lead-id";
import type { ProblemReport } from "./webhook";

// An email that was sent didn't arrive. The lead shows it, and the owner is told (watch/troubles.ts). Reports can come twice,
// late and in any order, so each changes a row only if it is worse than what is there.

/**
 * Notes a reported problem on the lead whose email it is about. Does nothing if the email isn't one of ours, or if this is known already.
 */
export async function noteProblem(report: ProblemReport): Promise<void> {
  const found = await findLead(report);
  if (!found) return noteNoticeProblem(report);
  const { lead, step } = found;
  const { problem } = report;
  const column = STEP_FIELDS[step].problem;
  await prisma.lead.updateMany({
    where: { id: lead.id, OR: [{ [column]: null }, { [column]: { in: milderThan(problem) } }] },
    data: { [column]: problem, [STEP_FIELDS[step].failedAt]: new Date() },
  });
}

/** What a new report replaces. An email that didn't arrive is worse than one marked as spam, and worst if it never will. */
function milderThan(problem: DeliveryProblem): DeliveryProblem[] {
  if (problem === "COMPLAINED") return [];
  return problem === "BOUNCED_OTHER" ? ["COMPLAINED"] : ["COMPLAINED", "BOUNCED_OTHER"];
}

const COLUMNS = { id: true, adfEmailId: true } as const;
type FoundLead = Pick<Lead, keyof typeof COLUMNS>;

/**
 * By the provider's id of the email. If nobody has noted that id yet, by the tag: a report can be faster
 * than the answer to our own request, and that answer can get lost.
 */
async function findLead({ emailId, tag }: ProblemReport): Promise<{ lead: FoundLead; step: StepName } | null> {
  const steps = STEP_NAMES;
  const byId = await prisma.lead.findFirst({ where: { OR: steps.map((step) => ({ [STEP_FIELDS[step].emailId]: emailId })) }, select: COLUMNS });
  if (byId) return { lead: byId, step: steps.find((step) => byId[STEP_FIELDS[step].emailId] === emailId)! };

  const [, id, step] = /^lead-(\w+)-(adf)$/.exec(tag ?? "") ?? [];
  if (!isLeadId(id)) return null;
  const byTag = await prisma.lead.findUnique({ where: { id }, select: COLUMNS });
  return byTag && byTag[STEP_FIELDS[step as StepName].emailId] === null ? { lead: byTag, step: step as StepName } : null;
}

/** The owner's page shows it (watch/undelivered.ts). An email about an email that bounced would start a loop. */
async function noteNoticeProblem({ emailId, tag, problem }: ProblemReport): Promise<void> {
  const [, id] = /^[a-z]+-(\w{1,64})-notice$/.exec(tag ?? "") ?? [];
  const notice = await prisma.notice.findFirst({ where: { OR: [{ emailId }, ...(id ? [{ id }] : [])] }, select: { id: true, kind: true, dealerSlug: true } });
  if (!notice) return;
  await prisma.notice.updateMany({
    where: { id: notice.id, OR: [{ problem: null }, { problem: { in: milderThan(problem) } }] },
    data: { problem, failedAt: new Date() },
  });
  console.error("Notice didn't arrive", { notice: notice.id, kind: notice.kind, dealer: notice.dealerSlug, code: problem.toLowerCase() });
}
