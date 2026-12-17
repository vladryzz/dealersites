import { prisma } from "@/db/client";
import type { DeliveryProblem } from "@/generated/prisma/client";

// Our emails about how things are going can fail like any other. No email tells about that, or there would be
// a loop: /admin shows it, and for the owner's emails /api/health as well.

/** Waiting longer than this, an email isn't just having a hiccup. */
const WAITS_LONG_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** /admin shows a problem until a later email went out, but not for longer than this. */
const SHOWN_DAYS = 30;

export type Undelivered = DeliveryProblem | "GIVEN_UP" | "WAITING";

/**
 * What is wrong with our emails to the owner or to one dealer, going by the latest that isn't on its way any
 * more. A problem counts for `days` after it became known. One small query.
 */
export async function undelivered(to: "owner" | { dealerSlug: string }, now: Date, days = SHOWN_DAYS): Promise<Undelivered | null> {
  const rows = await prisma.notice.findMany({
    where: to === "owner" ? { kind: "OWNER" } : to,
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { createdAt: true, failedAt: true, problem: true, nextAttemptAt: true },
  });
  const latest = rows.find(({ nextAttemptAt }) => nextAttemptAt === null);
  if (latest?.failedAt && now.getTime() - latest.failedAt.getTime() < days * DAY_MS) return latest.problem ?? "GIVEN_UP";
  const isWaiting = rows.some(({ createdAt, nextAttemptAt }) => nextAttemptAt && now.getTime() - createdAt.getTime() > WAITS_LONG_MS);
  return isWaiting ? "WAITING" : null;
}

/** After "Then". What lifts the block that follows a permanent bounce or a complaint: Resend calls the page "Suppressions". */
export const UNBLOCK = "look for the address under Suppressions in your Resend account and remove it there. Until then Resend sends nothing to it.";

/** For the owner's page. `addresses`: how many the email went to. */
export function undeliveredWords(problem: Undelivered, to: "owner" | "dealer", addresses: number): { label: string; what: string; todo: string } {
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
  const KINDS: Record<Undelivered, keyof typeof words> = {
    BOUNCED: "back", SUPPRESSED: "back", BOUNCED_OTHER: "backForNow", COMPLAINED: "spam", FAILED: "unsent", GIVEN_UP: "unsent", WAITING: "waiting",
  };
  return { label: isOwner ? "Your alerts don't arrive" : "Emails to them fail", ...words[KINDS[problem]] };
}
