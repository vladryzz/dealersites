import { deleteOldAttempts } from "@/auth/limit";
import { prisma } from "@/db/client";
import { errorCode } from "./error-code";
import { LEAD_LIMITS } from "@/leads/limits";
import { deleteIdScan, discardUpload } from "./storage";

/** An upload without an application for this long has none coming: the host stops a request after a minute. */
export const STRAY_AFTER_MS = 60 * 60 * 1000;
/** No deletion starts later than this. The last one may take 10 seconds, and the host stops the run after 300. */
const BUDGET_MS = 240_000;

/**
 * Clears the applications whose time is up, then deletes their ID scans and those that were uploaded
 * for an application that was never saved. Clearing needs only the database, so a storage problem
 * can't delay it. What fails or is left over stays noted for the next run. Login attempts and visitors'
 * keys that no longer count are deleted here too.
 */
export async function purgeCreditApps() {
  const start = Date.now();
  const counts = { cleared: 0, scansDeleted: 0, strayScans: 0, loginAttempts: 0, visitorKeys: 0, failed: 0, left: 0, codes: [] as string[] };
  const noteFailure = (message: string, what: object, error: unknown) => {
    const code = errorCode(error);
    counts.failed++;
    if (!counts.codes.includes(code)) counts.codes.push(code);
    console.error(message, { ...what, code });
  };

  const isDue = { purgeAfter: { lte: new Date(start) } };
  const due = await prisma.creditApp.findMany({
    where: { ...isDue, NOT: { encrypted: "" } },
    select: { id: true, leadId: true, idScanKey: true },
    orderBy: { purgeAfter: "asc" },
  });
  for (const { id, leadId, idScanKey } of due) {
    try {
      const [{ count }] = await prisma.$transaction([
        prisma.creditApp.updateMany({
          where: { id, NOT: { encrypted: "" } },
          // With a scan it is purged once that is gone too.
          data: { encrypted: "", ...(!idScanKey && { purgedAt: new Date() }) },
        }),
        // The old key was computed from the application.
        prisma.lead.update({ where: { id: leadId }, data: { idempotencyKey: `purged:${leadId}` }, select: { id: true } }),
      ]);
      counts.cleared += count;
    } catch (error) {
      noteFailure("Credit application could not be cleared", { creditApp: id }, error);
    }
  }

  try {
    counts.loginAttempts = await deleteOldAttempts();
  } catch (error) {
    noteFailure("Old login attempts could not be deleted", {}, error);
  }

  try {
    counts.visitorKeys = await forgetVisitors();
  } catch (error) {
    noteFailure("Visitors' keys could not be deleted", {}, error);
  }

  const cleared = await prisma.creditApp.findMany({
    where: { ...isDue, encrypted: "", idScanKey: { not: null } },
    select: { id: true, idScanKey: true },
  });
  const strays = await prisma.idScanUpload.findMany({ where: { createdAt: { lt: new Date(start - STRAY_AFTER_MS) } } });
  const deletions = shuffled([
    ...cleared.map(({ id, idScanKey }) => async () => {
      try {
        await deleteIdScan(idScanKey!);
        // Only now, because the key is needed to try again.
        const { count } = await prisma.creditApp.updateMany({ where: { id, idScanKey }, data: { idScanKey: null, purgedAt: new Date() } });
        counts.scansDeleted += count;
      } catch (error) {
        noteFailure("ID scan could not be deleted", { creditApp: id }, error);
      }
    }),
    ...strays.map(({ key }) => async () => {
      try {
        if (await discardUpload(key)) counts.strayScans++;
      } catch (error) {
        noteFailure("Stray ID scan could not be deleted", { key }, error);
      }
    }),
  ]);
  for (const [done, deleteNext] of deletions.entries()) {
    if (Date.now() - start >= BUDGET_MS) {
      counts.left = deletions.length - done;
      break;
    }
    await deleteNext();
  }
  return counts;
}

/** The privacy page promises this within 48 hours. The keys count for one hour, and this runs every 24. */
async function forgetVisitors(): Promise<number> {
  const { count } = await prisma.lead.updateMany({
    where: { visitorKey: { not: null }, createdAt: { lte: new Date(Date.now() - LEAD_LIMITS.visitor.withinMs) } },
    data: { visitorKey: null },
  });
  return count;
}

/** In a new order on every run, so that scans which hang each time can't always use up the time of the others. */
function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
