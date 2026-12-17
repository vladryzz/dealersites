import { randomUUID } from "node:crypto";
import { isPiiKeyReady } from "@/credit/crypto";
import { errorCode } from "@/credit/error-code";
import { discardUpload, readIdScan, storeIdScan } from "@/credit/storage";
import { withTimeout } from "@/leads/timeout";
import { lastTimes, noteTime } from "./last-time";

const DAY_MS = 24 * 60 * 60_000;
/** While it is broken, so that the owner soon hears when it works again. */
const RETRY_MS = 10 * 60_000;
/** The job that calls this has to end in time. */
const TIMEOUT_MS = 20_000;
const CONTENT = Buffer.from("A test of the storage. It holds nothing personal.");

/** Since when the storage for ID scans has failed its tests, or null. */
export async function scanStorageBrokenSince(): Promise<Date | null> {
  const times = await lastTimes();
  const failed = times.get("scan-storage-failed");
  const worked = times.get("scan-storage-ok");
  return failed && (!worked || failed > worked) ? failed : null;
}

/**
 * Once a day stores, reads and deletes a file the way an ID scan is, but with nothing personal in it. If it can't be
 * deleted, its note stays and the daily purge tries again. Never throws.
 */
export async function testScanStorage(): Promise<void> {
  // Without a key there are no scans either, and the owner hears about that.
  if (!isPiiKeyReady()) return;
  try {
    const times = await lastTimes();
    const [failed, worked] = [times.get("scan-storage-failed")?.getTime() ?? 0, times.get("scan-storage-ok")?.getTime() ?? 0];
    if (Date.now() - Math.max(failed, worked) < (failed > worked ? RETRY_MS : DAY_MS)) return;
  } catch (error) {
    console.error("Storage not tested", { code: errorCode(error) });
    return;
  }
  try {
    await withTimeout(TIMEOUT_MS, () => Object.assign(new Error(), { code: "timeout" }), runTest);
    await noteTime("scan-storage-ok");
  } catch (error) {
    console.error("Storage for ID scans failed its test", { code: errorCode(error) });
    await noteTime("scan-storage-failed");
  }
}

async function runTest(): Promise<void> {
  const owner = { dealerSlug: "storage-test", creditAppId: randomUUID() };
  const key = `id-scans/${owner.dealerSlug}/${owner.creditAppId}`;
  await storeIdScan(key, owner, CONTENT, "image/png");
  const { data } = await readIdScan(key, owner);
  if (!data.equals(CONTENT)) throw Object.assign(new Error(), { code: "changed" });
  await discardUpload(key);
}
