import { deleteOldAttempts } from "@/auth/limit";
import { deleteOldLogins } from "@/auth/login-log";
import { prisma } from "@/db/client";
import { clearApplication, deleteScanOf } from "./delete";
import { errorCode } from "./error-code";
import { deleteOldFailures } from "./failures";
import { deleteOldRefusals } from "@/leads/refusals";
import { forgetVisitors } from "@/visitor/forget";
import { discardUpload } from "./storage";

/** An upload without an application for this long has none coming: the host stops a request after a minute. */
export const STRAY_AFTER_MS = 60 * 60 * 1000;
/** No deletion starts later than this. The last one may take 10 seconds, and the host stops the run after 300. */
const BUDGET_MS = 240_000;

/**
 * Clears the applications whose time is up, then deletes their ID scans and those that were uploaded
 * for an application that was never saved. Clearing needs only the database, so a storage problem
 * can't delay it. What fails or is left over stays noted for the next run. What else has a time limit
 * is deleted here too: login attempts, records of logins, visitors' keys and counts of forms.
 */
export async function purgeCreditApps() {
  const start = Date.now();
  const counts = { cleared: 0, scansDeleted: 0, strayScans: 0, loginAttempts: 0, logins: 0, visitorKeys: 0, refusalCounts: 0, failureCounts: 0, failed: 0, left: 0, codes: [] as string[] };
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
  for (const app of due) {
    try {
      if (await prisma.$transaction((tx) => clearApplication(tx, app))) counts.cleared++;
    } catch (error) {
      noteFailure("Credit application could not be cleared", { creditApp: app.id }, error);
    }
  }

  const chores = [
    ["loginAttempts", "Old login attempts", deleteOldAttempts],
    ["logins", "Old records of logins", deleteOldLogins],
    ["visitorKeys", "Visitors' keys", forgetVisitors],
    ["refusalCounts", "Old counts of refused forms", deleteOldRefusals],
    ["failureCounts", "Old counts of failed applications", deleteOldFailures],
  ] as const;
  for (const [name, what, chore] of chores) {
    try {
      counts[name] = await chore();
    } catch (error) {
      noteFailure(`${what} could not be deleted`, {}, error);
    }
  }

  const cleared = await prisma.creditApp.findMany({
    where: { ...isDue, encrypted: "", idScanKey: { not: null } },
    select: { id: true, idScanKey: true },
  });
  const strays = await prisma.idScanUpload.findMany({ where: { createdAt: { lt: new Date(start - STRAY_AFTER_MS) } } });
  const deletions = shuffled([
    ...cleared.map((app) => async () => {
      try {
        if (await deleteScanOf(app)) counts.scansDeleted++;
      } catch (error) {
        noteFailure("ID scan could not be deleted", { creditApp: app.id }, error);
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

/** In a new order on every run, so that scans which hang each time can't always use up the time of the others. */
function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
