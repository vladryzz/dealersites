import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import type { HeldNotice } from "@/generated/prisma/client";
import { portalUrl } from "./alert";
import { alertAddresses, EmailFailure, fromAddress, sendEmail } from "./email";
import { HELD_NOTICE_EVERY_MS } from "./limits";
import { LEASE_MS, MAX_ATTEMPTS, RETRY_DELAYS_MINUTES } from "./process";

// Tells a dealer that leads are held, at most once an hour. A row per email works like a lead's steps:
// one job has it at a time, its text is saved before it is sent, and a retry repeats it with the same key.

/** For the retry job. Returns how many emails went out. Never throws, and one dealer can't stop the others. */
export async function sendHeldNotices(): Promise<number> {
  let sent = 0;
  for (const dealer of allDealers()) {
    try {
      const notice = await takeNotice(dealer);
      if (notice && (await send(notice, dealer))) sent++;
    } catch (error) {
      console.error("Email about held leads stopped", { dealer: dealer.slug, code: errorCode(error) });
    }
  }
  return sent;
}

/** The dealer's unsent email if it is due, or a new one if an hour has passed and leads were held since. */
async function takeNotice(dealer: DealerConfig): Promise<HeldNotice | null> {
  const { slug: dealerSlug } = dealer;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`held-notice:${dealerSlug}`}))`;
    const now = new Date();
    const taken = { lastTriedAt: now, nextAttemptAt: new Date(now.getTime() + LEASE_MS) };
    const last = await tx.heldNotice.findFirst({ where: { dealerSlug }, orderBy: { createdAt: "desc" } });
    if (last?.nextAttemptAt) {
      if (last.nextAttemptAt > now) return null;
      return tx.heldNotice.update({ where: { id: last.id }, data: { ...taken, attempts: { increment: 1 } } });
    }
    if (last && now.getTime() - last.lastTriedAt.getTime() < HELD_NOTICE_EVERY_MS) return null;

    const leads = await tx.lead.findMany({ where: { dealerSlug, heldReason: { not: null }, heldNoticeId: null }, select: { id: true } });
    if (leads.length === 0) return null;
    const notice = await tx.heldNotice.create({ data: { dealerSlug, ...buildNotice(dealer, leads.length), ...taken, attempts: 1 } });
    await tx.lead.updateMany({ where: { id: { in: leads.map(({ id }) => id) } }, data: { heldNoticeId: notice.id } });
    return notice;
  });
}

async function send(notice: HeldNotice, dealer: DealerConfig): Promise<boolean> {
  const { id, subject, text, attempts } = notice;
  let problem: string | null = null;
  try {
    await sendEmail({ from: fromAddress(dealer), to: alertAddresses(dealer), subject, text, idempotencyKey: `held/${id}/notice` });
  } catch (error) {
    problem = error instanceof EmailFailure ? error.reason : "unexpected";
  }
  const now = Date.now();
  const givenUp = problem !== null && attempts >= MAX_ATTEMPTS;
  if (problem !== null) console.error("Email about held leads not sent", { dealer: dealer.slug, notice: id, attempt: attempts, code: problem });
  await prisma.$transaction([
    prisma.heldNotice.updateMany({
      // Unless another job took it over meanwhile.
      where: { id, nextAttemptAt: notice.nextAttemptAt },
      data: {
        lastTriedAt: new Date(now),
        sentAt: problem === null ? new Date(now) : null,
        nextAttemptAt: problem === null || givenUp ? null : new Date(now + RETRY_DELAYS_MINUTES[attempts - 1] * 60_000),
      },
    }),
    // The next email counts them again.
    ...(givenUp ? [prisma.lead.updateMany({ where: { heldNoticeId: id }, data: { heldNoticeId: null } })] : []),
  ]);
  return problem === null;
}

/** Only their number: whatever a shopper typed stays in the portal. */
function buildNotice(dealer: DealerConfig, count: number): { subject: string; text: string } {
  const portal = portalUrl("");
  const leads = count === 1 ? "1 lead" : `${count} leads`;
  return {
    subject: `${leads} held on your website`,
    text: [
      `We held ${leads} from the ${dealer.name} website since our last email like this one.`,
      "A lead is held when it looks like spam or when too many come in at once. Nothing was sent for it: the shopper got no reply, and it is not in DealerCenter.",
      `Please take a look: ${portal ?? "open the dealer portal."}`,
      "If a lead looks real, contact the shopper yourself and enter the lead in DealerCenter.",
      "You get this email at most once an hour.",
    ].join("\n\n"),
  };
}
