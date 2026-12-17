import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/db/client";
import { deleteObject, getObjectText, putObjectText } from "@/storage/bucket";
import { decryptPII, encryptPII, type PiiContext } from "./crypto";
import type { ScanType } from "./scan";

// ID scans, encrypted before they leave this process. `IdScanUpload` notes every upload that no credit
// application holds yet, so a crash can't leave a scan behind that nobody knows about. Finding those by
// listing the bucket instead would delete another environment's scans if two ever shared one.

/** A short code as an error. Safe to log. */
class StorageError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Where a local file would be, or null to use the bucket. */
function localFile(key: string): string | null {
  const setting = process.env.ID_SCAN_STORAGE;
  if (!setting) return null;
  if (setting !== "file") throw new StorageError("unknown_storage");
  // `next start` in the e2e run counts as production too, which is what E2E_BUILD is for.
  const isE2e = process.env.E2E_BUILD === "1";
  if (process.env.VERCEL || (process.env.NODE_ENV === "production" && !isE2e)) {
    throw new StorageError("file_storage_in_production");
  }
  return path.join(process.cwd(), isE2e ? ".id-scans-e2e" : ".id-scans", `${key.replace(/[^\w-]+/g, "-")}.txt`);
}

/** Whether the settings are there. Whether they are right only a test can tell (src/watch/storage-test.ts). */
export const isScanStorageSet = () =>
  Boolean(process.env.ID_SCAN_STORAGE) || ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"].every((name) => process.env[name]);

/** The application a scan belongs to. Its scan can't be read as any other's. */
type ScanOwner = { dealerSlug: string; creditAppId: string };
const scanContext = ({ dealerSlug, creditAppId }: ScanOwner): PiiContext => ({ kind: "id-scan", dealerSlug, creditAppId });

/** Encrypts a scan and stores it. From then on it must end up in a credit application or be discarded. */
export async function storeIdScan(key: string, owner: ScanOwner, bytes: Buffer, contentType: ScanType): Promise<void> {
  const payload = encryptPII({ contentType, data: bytes.toString("base64") }, scanContext(owner));
  const file = localFile(key);
  await prisma.idScanUpload.create({ data: { key } });
  if (!file) return putObjectText(key, payload);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, payload, { flag: "wx", mode: 0o600 });
}

/** Somebody is waiting for it on the page. */
const READ_TIMEOUT_MS = 10_000;

export async function readIdScan(key: string, owner: ScanOwner): Promise<{ contentType: ScanType; data: Buffer }> {
  const file = localFile(key);
  const payload = file ? await readFile(file, "utf8") : await getObjectText(key, READ_TIMEOUT_MS);
  const { contentType, data } = decryptPII<{ contentType: ScanType; data: string }>(payload, scanContext(owner));
  return { contentType, data: Buffer.from(data, "base64") };
}

/** Deletes a stored scan. One that is already gone is fine. */
export async function deleteIdScan(key: string): Promise<void> {
  const file = localFile(key);
  return file ? rm(file, { force: true }) : deleteObject(key);
}

/**
 * Deletes an upload unless a credit application holds it by now, and says whether it did. Saving the
 * application removes the same note, so the two can't both happen: one waits for the other here. If
 * the scan can't be deleted the note stays, and the purge tries again.
 */
export async function discardUpload(key: string): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      const { count } = await tx.idScanUpload.deleteMany({ where: { key } });
      if (count > 0) await deleteIdScan(key);
      return count > 0;
    },
    { timeout: 15_000 },
  );
}
