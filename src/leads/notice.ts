import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { getDealer } from "@/dealers";
import type { Notice, NoticeKind, Prisma } from "@/generated/prisma/client";
import { ownerAddresses, ownerAddressMark } from "@/watch/owner-address";
import { alertAddresses, EmailFailure, fromAddress, ownerFromAddress, sendEmail } from "./email";
import { LEASE_MS, MAX_ATTEMPTS, RETRY_DELAYS_MINUTES } from "./process";

// Our emails to dealers and the owner that aren't part of a lead's steps. A row per email works like those
// steps: one run has it at a time, its text is saved before it is sent, and a retry repeats it with the same
// key. Whoever writes one makes sure that there is only one (held-notice.ts, bounce.ts, watch/owner-alert.ts).

/** The start of the idempotency key. Never changed while emails with it may still be due. */
const KEY_PREFIX: Record<NoticeKind, string> = { HELD: "held", REPLY_PROBLEM: "reply", ADF_PROBLEM: "dealercenter", OWNER: "owner" };

/** The columns of a new one, due at once. */
export const newNotice = (now: Date, text: { subject: string; text: string }) => ({ ...text, lastTriedAt: now, nextAttemptAt: now });

/**
 * Sends the notices that are due, the owner's first and the others by age, and says how many went out. Starts
 * none after `until`. Never throws, and one that fails doesn't stop the others.
 */
export async function sendDueNotices(until = Infinity, onProgress: () => Promise<void> = async () => {}): Promise<number> {
  let sent = 0;
  try {
    const oldest = { orderBy: { createdAt: "asc" }, take: 50, select: { id: true } } as const;
    const isDue = { nextAttemptAt: { lte: new Date() } };
    const forOwner = await prisma.notice.findMany({ where: { ...isDue, kind: "OWNER" }, ...oldest });
    const forDealers = await prisma.notice.findMany({ where: { ...isDue, kind: { not: "OWNER" } }, ...oldest });
    for (const { id } of [...forOwner, ...forDealers]) {
      if (Date.now() >= until) break;
      const notice = await claim(id);
      if (notice && (await send(notice))) sent++;
      await onProgress();
    }
  } catch (error) {
    console.error("Notices stopped", { code: errorCode(error) });
  }
  return sent;
}

/** Takes it for LEASE_MS in one atomic update, so of several runs only one gets it. */
async function claim(id: string): Promise<Notice | null> {
  const now = new Date();
  const { count } = await prisma.notice.updateMany({
    where: { id, nextAttemptAt: { lte: now } },
    data: { lastTriedAt: now, nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
  });
  return count === 1 ? prisma.notice.findUnique({ where: { id } }) : null;
}

function envelope({ dealerSlug }: Notice): { from: string; to: string[] } {
  if (dealerSlug === null) return { from: ownerFromAddress(), to: ownerAddresses() };
  const dealer = getDealer(dealerSlug);
  return { from: fromAddress(dealer), to: alertAddresses(dealer) };
}

async function send(notice: Notice): Promise<boolean> {
  const { id, kind, subject, text, attempts } = notice;
  let emailId: string | null = null;
  let problem: string | null = null;
  const sentTo = kind === "OWNER" ? ownerAddressMark() : null;
  try {
    ({ id: emailId } = await sendEmail({ ...envelope(notice), subject, text, idempotencyKey: `${KEY_PREFIX[kind]}/${id}/notice` }));
  } catch (error) {
    problem = error instanceof EmailFailure ? error.reason : "unexpected";
    console.error("Notice not sent", { notice: id, kind, dealer: notice.dealerSlug, attempt: attempts, code: problem });
  }
  const now = new Date();
  const givenUp = problem !== null && attempts >= MAX_ATTEMPTS;
  try {
    await prisma.$transaction([
      prisma.notice.updateMany({
        // Unless another run took it over meanwhile.
        where: { id, nextAttemptAt: notice.nextAttemptAt },
        data: {
          lastTriedAt: now,
          emailId,
          sentTo,
          sentAt: problem === null ? now : null,
          ...(givenUp && { failedAt: now }),
          nextAttemptAt: problem === null || givenUp ? null : new Date(now.getTime() + RETRY_DELAYS_MINUTES[attempts - 1] * 60_000),
        },
      }),
      ...(problem === null ? whenSent(id, now) : givenUp ? whenGivenUp(id) : []),
    ]);
  } catch (error) {
    // Its time will pass, and then it is repeated with the same key, so it doesn't go out twice.
    console.error("Notice not noted as sent", { notice: id, code: errorCode(error) });
  }
  return problem === null;
}

/** What the owner knows now. As text with a cast, so that the session's time zone plays no part. */
const whenSent = (noticeId: string, now: Date): Prisma.PrismaPromise<unknown>[] => [
  prisma.$executeRaw`
    UPDATE "Trouble" SET "toldOn" = "isOn", "toldCount" = "count", "toldAt" = CAST(${now.toISOString()} AS timestamp), "noticeId" = NULL
    WHERE "noticeId" = ${noticeId}`,
];

/** The next email tells about the same leads and troubles again. */
const whenGivenUp = (id: string): Prisma.PrismaPromise<unknown>[] => [
  prisma.lead.updateMany({ where: { heldNoticeId: id }, data: { heldNoticeId: null } }),
  prisma.trouble.updateMany({ where: { noticeId: id }, data: { noticeId: null } }),
];
