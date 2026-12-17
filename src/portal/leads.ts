import { dealerScope, type SessionUser } from "@/auth/session";
import { isExpired } from "@/credit/expired";
import { prisma } from "@/db/client";
import { isLeadId } from "@/leads/lead-id";

export const LEADS_PER_PAGE = 50;

/**
 * One page of the leads this user may see, newest first. `before` is the last lead of the page before
 * it. Null if that isn't one of theirs: it must not tell them whether such a lead exists.
 */
export async function listLeads(user: SessionUser, { before, dealerSlug }: { before?: string; dealerSlug?: string } = {}) {
  // Both conditions hold, so asking for another dealer's leads finds none.
  const mine = { AND: [dealerScope(user), dealerSlug ? { dealerSlug } : {}] };
  const last =
    before !== undefined && isLeadId(before)
      ? await prisma.lead.findFirst({ where: { id: before, ...mine }, select: { id: true, createdAt: true } })
      : null;
  if (before !== undefined && !last) return null;

  const rows = await prisma.lead.findMany({
    where: {
      ...mine,
      ...(last && { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LEADS_PER_PAGE + 1,
    select: {
      id: true, type: true, firstName: true, lastName: true, tradeInfo: true, createdAt: true,
      replyStatus: true, replySentAt: true, replyUnclear: true, adfStatus: true, adfUnclear: true,
      dealerAlertStatus: true, alertUnclear: true, heldReason: true,
      replyProblem: true, adfProblem: true, alertProblem: true,
      vehicle: { select: { year: true, make: true, model: true, trim: true } },
    },
  });
  const leads = rows.slice(0, LEADS_PER_PAGE);
  return { leads, older: rows.length > LEADS_PER_PAGE ? leads.at(-1)!.id : null };
}

export type ListedLead = NonNullable<Awaited<ReturnType<typeof listLeads>>>["leads"][number];

/**
 * One lead if this user may see it, or null, whether it belongs to another dealer or doesn't exist.
 * Of a credit application it says only what is stored, never what is in it.
 */
export async function getLead(user: SessionUser, id: string) {
  if (!isLeadId(id)) return null;
  const found = await prisma.lead.findFirst({
    where: { id, ...dealerScope(user) },
    include: { vehicle: true, creditApp: { select: { encrypted: true, idScanKey: true, purgeAfter: true } } },
  });
  if (!found) return null;
  const { creditApp, ...lead } = found;
  if (!creditApp) return { lead, application: null };
  // "expired": its time is up, but the purge hasn't deleted it yet.
  const state = !isExpired(creditApp) ? "stored" : creditApp.encrypted === "" ? "deleted" : "expired";
  const scan = !creditApp.idScanKey ? "none" : state === "stored" ? "stored" : "deleting";
  return { lead, application: { state, scan, deleteAt: creditApp.purgeAfter } as const };
}
