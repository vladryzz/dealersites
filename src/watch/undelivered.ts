import { prisma } from "@/db/client";
import type { DeliveryProblem } from "@/generated/prisma/client";
import { ownerAddressMark } from "./owner-address";
import { worksAgain } from "./proof";

// Our emails about how things are going can fail like any other. No email tells about that, or there would be
// a loop: /admin shows it, and for the owner's emails /api/health as well.

/** Waiting longer than this, an email isn't just having a hiccup. */
const WAITS_LONG_MS = 15 * 60_000;
/** Of the email that goes to the owner once a day while their emails fail (owner-alert.ts). */
export const TEST_SUBJECT = "Test: do our alerts arrive?";
const DAY_MS = 24 * 60 * 60_000;
/** /admin shows a problem until a later email went out, but not for longer than this. */
const SHOWN_DAYS = 30;

type Problem = DeliveryProblem | "GIVEN_UP" | "WAITING";
export type Undelivered = { problem: Problem; since: Date };

/**
 * What is wrong with our emails to the owner or to one dealer, going by the latest that isn't on its way any
 * more. A problem counts for SHOWN_DAYS after it became known, and one that may be only for now for a day. It is
 * over sooner once the owner's address has changed, or an alert about a lead has reached the dealer. A daily test
 * to the owner that failed too doesn't make it count longer.
 * `forHealth`: for a day only, and without the daily tests, also while one is being sent. Otherwise /api/health would
 * fail every day for one broken address, and hide other problems.
 */
export async function undelivered(to: "owner" | { dealerSlug: string }, now: Date, { forHealth = false } = {}): Promise<Undelivered | null> {
  const days = forHealth ? 1 : SHOWN_DAYS;
  const rows = await prisma.notice.findMany({
    where: to === "owner" ? { kind: "OWNER", NOT: { subject: TEST_SUBJECT, ...(!forHealth && { failedAt: { not: null } }) } } : to,
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { createdAt: true, failedAt: true, problem: true, nextAttemptAt: true, sentTo: true },
  });
  const latest = rows.find(({ nextAttemptAt }) => nextAttemptAt === null);
  if (latest?.failedAt) {
    const { failedAt, sentTo, problem } = latest;
    const isRecent = now.getTime() - failedAt.getTime() < (problem === "BOUNCED_OTHER" ? Math.min(days, 1) : days) * DAY_MS;
    const isRepaired = async () =>
      to === "owner" ? sentTo !== null && sentTo !== ownerAddressMark() : worksAgain("alert", to.dealerSlug, failedAt, now);
    if (isRecent && !(await isRepaired())) return { problem: problem ?? "GIVEN_UP", since: failedAt };
  }
  const waiting = rows.findLast(({ createdAt, nextAttemptAt }) => nextAttemptAt && now.getTime() - createdAt.getTime() > WAITS_LONG_MS);
  return waiting ? { problem: "WAITING", since: waiting.createdAt } : null;
}

/** After "Then". What lifts the block that follows a permanent bounce or a complaint: Resend calls the page "Suppressions". */
export const UNBLOCK = "look for the address under Suppressions in your Resend account and remove it there. Until then Resend sends nothing to it.";

/** For the owner's page. `addresses`: how many the email went to. */
export function undeliveredWords(problem: Problem, to: "owner" | "dealer", addresses: number): { label: string; what: string; todo: string } {
  const isOwner = to === "owner";
  const one = (preposition: string) => (addresses > 1 ? ` ${preposition} at least one address` : "");
  const email = isOwner ? "Our last email to you" : "Our last email to the dealer";
  const address = isOwner ? "the address in OWNER_ALERT_EMAIL" : "the dealer's alert address";
  const risk = isOwner ? "You may not hear about it when something breaks." : "They may not hear about held leads or emails that failed.";
  const words = {
    back: { what: `${email} came back${one("from")}. ${risk}`, todo: `Check that ${address} is right. Then ${UNBLOCK}` },
    backForNow: { what: `${email} came back${one("from")}, maybe only for now. ${risk}`, todo: `Check that ${address} is right and that its mailbox isn't full.` },
    spam: {
      what: `${email} was marked as spam${one("at")}. ${risk}`,
      todo: `${isOwner ? "Find it in your spam folder and mark it" : "Ask the dealer to find it in their spam folder and mark it"} as not spam. Then ${UNBLOCK}`,
    },
    unsent: { what: `${email} couldn't be sent${problem === "FAILED" ? one("to") : ""}. ${risk}`, todo: `Check that Resend is working, that your account there is in order and that ${address} is right.` },
    waiting: { what: `An email to ${isOwner ? "you" : "the dealer"} has been waiting for more than 15 minutes. We are still trying.`, todo: "Check that Resend is working and that your account there is in order." },
  };
  const KINDS: Record<Problem, keyof typeof words> = {
    BOUNCED: "back", SUPPRESSED: "back", BOUNCED_OTHER: "backForNow", COMPLAINED: "spam", FAILED: "unsent", GIVEN_UP: "unsent", WAITING: "waiting",
  };
  const { what, todo } = words[KINDS[problem]];
  const label = isOwner ? "Your alerts don't arrive" : "Emails to them fail";
  // An alert about a lead proves the dealer's address only after an hour without a report (proof.ts).
  const ends = isOwner
    ? "We send a test once a day, and this warning goes away with the first email that arrives."
    : "This warning goes away within about an hour of the next email that arrives.";
  return { label, what, todo: problem === "WAITING" ? todo : `${todo} ${ends}` };
}
