import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";

/** A report that Resend didn't sign with our secret, and one that it did. */
export type ReportEvent = "report-refused" | "report-accepted";
/** The daily test of the storage for ID scans (storage-test.ts). */
export type Event = ReportEvent | "scan-storage-ok" | "scan-storage-failed";

/** Anybody can cause these as often as they like, so each server writes them down at most once in this time. */
const NOTE_EVERY_MS = 60_000;
const noted = new Map<ReportEvent, number>();

/** Whether it is time to write this down again. Then the caller does. */
export function isDue(what: ReportEvent): boolean {
  const now = Date.now();
  if (now - (noted.get(what) ?? -Infinity) < NOTE_EVERY_MS) return false;
  noted.set(what, now);
  // The next real one is written down at once, as it matters which came last.
  if (what === "report-refused") noted.delete("report-accepted");
  return true;
}

/** Never throws. */
export async function noteTime(what: Event): Promise<void> {
  const at = new Date();
  try {
    await prisma.lastTime.upsert({ where: { what }, create: { what, at }, update: { at }, select: { what: true } });
  } catch (error) {
    console.error("Time not noted", { what, code: errorCode(error) });
  }
}

export async function lastTimes(): Promise<Map<Event, Date>> {
  const rows = await prisma.lastTime.findMany();
  return new Map(rows.map(({ what, at }) => [what as Event, at]));
}
