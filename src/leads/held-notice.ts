import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { allDealers, type DealerConfig } from "@/dealers";
import { portalUrl } from "./alert";
import { HELD_NOTICE_EVERY_MS } from "./limits";
import { newNotice } from "./notice";

/**
 * Writes the emails that tell dealers about held leads, for sendDueNotices: at most one an hour for each
 * dealer. Never throws, and one dealer can't stop the others.
 */
export async function queueHeldNotices(): Promise<void> {
  for (const dealer of allDealers()) {
    try {
      await queueNotice(dealer);
    } catch (error) {
      console.error("Email about held leads stopped", { dealer: dealer.slug, code: errorCode(error) });
    }
  }
}

/** Only if none is on its way, an hour has passed since the last one, and leads were held since. */
async function queueNotice(dealer: DealerConfig): Promise<void> {
  const { slug: dealerSlug } = dealer;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`held-notice:${dealerSlug}`}))`;
    const now = new Date();
    const last = await tx.notice.findFirst({ where: { dealerSlug, kind: "HELD" }, orderBy: { createdAt: "desc" } });
    if (last && (last.nextAttemptAt || now.getTime() - last.lastTriedAt.getTime() < HELD_NOTICE_EVERY_MS)) return;

    const leads = await tx.lead.findMany({ where: { dealerSlug, heldReason: { not: null }, heldNoticeId: null }, select: { id: true } });
    if (leads.length === 0) return;
    const notice = await tx.notice.create({ data: { kind: "HELD", dealerSlug, ...newNotice(now, buildNotice(dealer, leads.length)) } });
    await tx.lead.updateMany({ where: { id: { in: leads.map(({ id }) => id) } }, data: { heldNoticeId: notice.id } });
  });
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
