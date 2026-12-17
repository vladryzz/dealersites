import type { SessionUser } from "@/auth/session";
import { prisma } from "@/db/client";
import type { CreditApp, Prisma } from "@/generated/prisma/client";
import { isLeadId } from "@/leads/lead-id";
import { errorCode } from "./error-code";
import { deleteIdScan } from "./storage";

type Application = Pick<CreditApp, "id" | "leadId" | "idScanKey">;

/** Empties an application. Says whether there was anything in it. With a scan it is purged once that is gone too. */
export async function clearApplication(tx: Prisma.TransactionClient, { id, leadId, idScanKey }: Application, extra: Prisma.CreditAppUpdateManyMutationInput = {}): Promise<boolean> {
  const { count } = await tx.creditApp.updateMany({
    where: { id, NOT: { encrypted: "" } },
    data: { ...extra, encrypted: "", ...(!idScanKey && { purgedAt: new Date() }) },
  });
  // The old key was computed from the application.
  if (leadId) await tx.lead.update({ where: { id: leadId }, data: { idempotencyKey: `purged:${leadId}` }, select: { id: true } });
  return count > 0;
}

/** Deletes the scan of an application that is empty already, and says whether this run did it. */
export async function deleteScanOf({ id, idScanKey }: Pick<CreditApp, "id" | "idScanKey">): Promise<boolean> {
  if (!idScanKey) return false;
  await deleteIdScan(idScanKey);
  // Only now, because the key is needed to try again.
  const { count } = await prisma.creditApp.updateMany({ where: { id, idScanKey }, data: { idScanKey: null, purgedAt: new Date() } });
  return count > 0;
}

export type Deletion = { state: "deleted"; dealerSlug: string } | { state: "missing" };

/**
 * For the owner only: deletes an application before its time, or with `withLead` everything about the shopper. What
 * stays is a line that says who did it and when, and the record of who had opened the application. Neither says
 * anything about the shopper.
 */
export async function deleteEarly(owner: SessionUser, leadId: unknown, { withLead }: { withLead: boolean }): Promise<Deletion> {
  if (owner.role !== "OWNER" || !isLeadId(leadId)) return { state: "missing" };
  const found = await prisma.$transaction(async (tx) => {
    const lead = await tx.lead.findUnique({
      where: { id: leadId },
      select: { dealerSlug: true, creditApp: { select: { id: true, leadId: true, idScanKey: true, encrypted: true } } },
    });
    if (!lead || (!withLead && !lead.creditApp?.encrypted)) return null;
    const { dealerSlug, creditApp } = lead;
    const now = new Date();
    if (creditApp?.encrypted) await clearApplication(tx, creditApp, { purgeAfter: now, deletedEarlyAt: now });
    if (withLead) {
      // The row with the record of openings stays, empty and without its lead.
      if (creditApp) await tx.creditApp.update({ where: { id: creditApp.id }, data: { leadId: null }, select: { id: true } });
      await tx.lead.delete({ where: { id: leadId }, select: { id: true } });
    }
    await tx.ownerAction.create({ data: { kind: withLead ? "DELETED_LEAD" : "DELETED_APPLICATION", byUserId: owner.id, dealerSlug, leadId } });
    return { dealerSlug, creditApp };
  });
  if (!found) return { state: "missing" };
  const { dealerSlug, creditApp } = found;
  try {
    if (creditApp) await deleteScanOf(creditApp);
  } catch (error) {
    // Nobody can open it any more. If the purge can't delete it either, the owner hears about an overdue deletion.
    console.error("ID scan left for the purge", { creditApp: creditApp?.id, code: errorCode(error) });
  }
  return { state: "deleted", dealerSlug };
}
