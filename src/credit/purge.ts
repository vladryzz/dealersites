import { prisma } from "@/db/client";
import { errorCode } from "./error-code";
import { deleteIdScan, discardUpload } from "./storage";

/** An upload without an application for this long has none coming: the host stops a request after a minute. */
const STRAY_AFTER_MS = 60 * 60 * 1000;

/**
 * Deletes the applications whose time is up, and scans that were uploaded for an application that was
 * never saved. What fails stays as it is, so the next run tries it again.
 */
export async function purgeCreditApps() {
  const now = new Date();
  const counts = { purged: 0, strayScans: 0, failed: 0 };

  const due = await prisma.creditApp.findMany({
    where: { purgedAt: null, purgeAfter: { lte: now } },
    select: { id: true, leadId: true, idScanKey: true },
    orderBy: { purgeAfter: "asc" },
  });
  for (const { id, leadId, idScanKey } of due) {
    try {
      // First, because the key is needed to try again.
      if (idScanKey) await deleteIdScan(idScanKey);
      const [{ count }] = await prisma.$transaction([
        prisma.creditApp.updateMany({
          where: { id, purgedAt: null },
          data: { encrypted: "", idScanKey: null, purgedAt: new Date() },
        }),
        // The old key was computed from the application.
        prisma.lead.update({ where: { id: leadId }, data: { idempotencyKey: `purged:${leadId}` }, select: { id: true } }),
      ]);
      counts.purged += count;
    } catch (error) {
      counts.failed++;
      console.error("Credit application could not be purged", { creditApp: id, code: errorCode(error) });
    }
  }

  const strays = await prisma.idScanUpload.findMany({ where: { createdAt: { lt: new Date(now.getTime() - STRAY_AFTER_MS) } } });
  for (const { key } of strays) {
    try {
      if (await discardUpload(key)) counts.strayScans++;
    } catch (error) {
      counts.failed++;
      console.error("Stray ID scan could not be deleted", { key, code: errorCode(error) });
    }
  }
  return counts;
}
