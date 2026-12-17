import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import type { DeliveryProblem, Lead, NoticeKind } from "@/generated/prisma/client";
import { formatMoment } from "@/portal/format";
import { portalUrl } from "./alert";
import { STEP_FIELDS, STEP_NAMES, type StepName } from "./delivery";
import { isLeadId } from "./lead-id";
import { newNotice } from "./notice";
import type { ProblemReport } from "./webhook";

// An email that was sent didn't arrive. The lead shows it, and the dealer is told. Reports can come twice,
// late and in any order, so each changes a row only if it is worse than what is there.

/**
 * Notes a reported problem on the lead whose email it is about, and writes the email to the dealer for
 * sendDueNotices. Does nothing if the email isn't one of ours, or if this is known already.
 */
export async function noteProblem(report: ProblemReport): Promise<void> {
  const found = await findLead(report);
  if (!found) return noteNoticeProblem(report);
  const { lead, step } = found;
  const { problem } = report;
  const column = STEP_FIELDS[step].problem;
  const kind = NOTICE_KINDS[step];
  const dealer = allDealers().find(({ slug }) => slug === lead.dealerSlug);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.lead.updateMany({
      where: { id: lead.id, OR: [{ [column]: null }, { [column]: { in: milderThan(problem) } }] },
      data: { [column]: problem, [STEP_FIELDS[step].failedAt]: now },
    });
    if (count === 0 || !kind || !dealer) return;
    await tx.notice.createMany({
      data: { kind, dealerSlug: dealer.slug, leadId: lead.id, ...newNotice(now, buildNotice({ lead, problem, kind, dealer })) },
      skipDuplicates: true,
    });
  });
}

/** What a new report replaces. An email that didn't arrive is worse than one marked as spam, and worst if it never will. */
function milderThan(problem: DeliveryProblem): DeliveryProblem[] {
  if (problem === "COMPLAINED") return [];
  return problem === "BOUNCED_OTHER" ? ["COMPLAINED"] : ["COMPLAINED", "BOUNCED_OTHER"];
}

/** Who is told by an email of its own. A bounced alert is for the owner, whose alerts count it (watch/troubles.ts). */
const NOTICE_KINDS: Record<StepName, Exclude<NoticeKind, "HELD" | "OWNER"> | null> = { reply: "REPLY_PROBLEM", adf: "ADF_PROBLEM", alert: null };

const COLUMNS = { id: true, dealerSlug: true, createdAt: true, phone: true, replyEmailId: true, adfEmailId: true, alertEmailId: true } as const;
type FoundLead = Pick<Lead, keyof typeof COLUMNS>;

/**
 * By the provider's id of the email. If nobody has noted that id yet, by the tag: a report can be faster
 * than the answer to our own request, and that answer can get lost.
 */
async function findLead({ emailId, tag }: ProblemReport): Promise<{ lead: FoundLead; step: StepName } | null> {
  const steps = STEP_NAMES;
  const byId = await prisma.lead.findFirst({ where: { OR: steps.map((step) => ({ [STEP_FIELDS[step].emailId]: emailId })) }, select: COLUMNS });
  if (byId) return { lead: byId, step: steps.find((step) => byId[STEP_FIELDS[step].emailId] === emailId)! };

  const [, id, step] = /^lead-(\w+)-(reply|adf|alert)$/.exec(tag ?? "") ?? [];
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

/** Nothing that the shopper typed: that stays in the portal, behind the login. */
function buildNotice({ lead, problem, kind, dealer }: {
  lead: FoundLead;
  problem: DeliveryProblem;
  kind: "REPLY_PROBLEM" | "ADF_PROBLEM";
  dealer: DealerConfig;
}): { subject: string; text: string } {
  const { subject, what, todo } = kind === "REPLY_PROBLEM" ? replyWords(problem, lead.phone !== null) : adfWords(problem);
  return {
    subject,
    text: [
      what,
      `The lead came in from the ${dealer.name} website on ${formatMoment(lead.createdAt, dealer.timeZone)}.`,
      `What to do: ${todo}`,
      `Open the lead: ${portalUrl(`/leads/${lead.id}`) ?? "sign in to the dealer portal."}`,
    ].join("\n\n"),
  };
}

function replyWords(problem: DeliveryProblem, hasPhone: boolean) {
  if (problem === "COMPLAINED") {
    return {
      subject: "A shopper marked our reply as spam",
      what: "A shopper got our automatic reply and marked it as spam.",
      todo: `Please don't email them again.${hasPhone ? " You can still call them. The number is on the lead's page." : ""}`,
    };
  }
  const subject = "Our reply didn't reach a shopper";
  if (problem === "FAILED") {
    return {
      subject,
      what: "Our automatic reply to a shopper could not be sent. They have not heard from us.",
      todo: hasPhone ? "Please email or call them yourself." : "Please email them yourself. They gave no phone number.",
    };
  }
  if (problem === "BOUNCED_OTHER") {
    return {
      subject,
      what: "Our automatic reply to a shopper came back. Their mailbox didn't take it, maybe only for now: it can be full or out of reach. They have not heard from us.",
      todo: hasPhone ? "Please call them. The number is on the lead's page." : "They gave no phone number. Please write to them yourself: by now it may arrive.",
    };
  }
  return {
    subject,
    what: "Our automatic reply to a shopper came back: their email address doesn't work, or their mailbox refused it. They have not heard from us.",
    todo: hasPhone
      ? "Please call them instead. The number is on the lead's page."
      : "They gave no phone number. Look at the email address on the lead's page. If you see a typing mistake in it, write to the right address.",
  };
}

const adfWords = (problem: DeliveryProblem) =>
  problem === "COMPLAINED"
    ? {
        subject: "Please check a lead in DealerCenter",
        what: "DealerCenter's mailbox marked our email with a lead as spam, so the lead may be missing there.",
        todo: "Please look for it in DealerCenter. If it isn't there, enter it yourself.",
      }
    : {
        subject: "A lead didn't reach DealerCenter",
        what: "Our email with a lead did not reach DealerCenter, so the lead is not there.",
        todo: "Please enter it in DealerCenter yourself.",
      };
