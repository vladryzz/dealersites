import { randomBytes } from "node:crypto";
import { prisma } from "@/db/client";
import { currentKeyId, decryptPII, DecryptError, encryptPII, keyIdOf, type PiiContext } from "./crypto";
import { errorCode } from "./error-code";
import { isExpired } from "./expired";
import { keyCheck } from "./key-check";
import { discardUpload, readIdScan, storeIdScan } from "./storage";

// Encrypts everything again with the key in PII_ENCRYPTION_KEY, while the site runs. The key before it has to be in
// PII_ENCRYPTION_KEY_OLD meanwhile, also on the host. It can be stopped and run again at any time. The command lets only
// one run at a time start, and two at once would do no harm: each change is made only if nothing else has changed it.

const isCurrent = (payload: string) => keyIdOf(payload) === currentKeyId();
const again = (payload: string, context: PiiContext) => encryptPII(decryptPII<unknown>(payload, context), context);

/** `unreadable`: encrypted with a key that is neither of the two, so there is nothing to be done about them. */
export type Rotation = { applications: number; scans: number; apps: number; failed: number; unreadable: number };

export async function rotateKey(): Promise<Rotation> {
  const done: Rotation = { applications: 0, scans: 0, apps: 0, failed: 0, unreadable: 0 };
  const attempt = async (what: string, id: string, work: () => Promise<boolean>, count: "applications" | "scans" | "apps"): Promise<{ isUnreadable: boolean }> => {
    try {
      if (await work()) done[count]++;
      return { isUnreadable: false };
    } catch (error) {
      const isUnreadable = error instanceof DecryptError && error.code === "unknown_key";
      done[isUnreadable ? "unreadable" : "failed"]++;
      console.error(`${what} not encrypted again`, { id, code: errorCode(error) });
      return { isUnreadable };
    }
  };

  for (const { id, totpSecret } of await prisma.user.findMany({ where: { totpSecret: { not: null } }, select: { id: true, totpSecret: true } })) {
    if (!totpSecret || isCurrent(totpSecret)) continue;
    await attempt("Authenticator app", id, async () => {
      const data = { totpSecret: again(totpSecret, { kind: "totp", userId: id }) };
      return (await prisma.user.updateMany({ where: { id, totpSecret }, data })).count === 1;
    }, "apps");
  }

  // What has expired can't be opened any more, with either key. The daily purge deletes it.
  const applications = await prisma.creditApp.findMany({
    where: { NOT: { encrypted: "" } },
    select: { id: true, encrypted: true, idScanKey: true, purgeAfter: true, lead: { select: { dealerSlug: true } } },
  });
  for (const { id, encrypted, idScanKey, purgeAfter, lead } of applications) {
    if (!lead || isExpired({ encrypted, purgeAfter })) continue;
    const owner = { dealerSlug: lead.dealerSlug, creditAppId: id };
    if (!isCurrent(encrypted)) {
      const { isUnreadable } = await attempt("Credit application", id, async () => {
        const data = { encrypted: again(encrypted, { kind: "credit-app", ...owner }) };
        // Only if it is still the same: the purge or the owner may have deleted it.
        return (await prisma.creditApp.updateMany({ where: { id, encrypted }, data })).count === 1;
      }, "applications");
      if (isUnreadable) continue; // and so is its scan
    }
    // A scan that was moved has the key's id in its name, so it need not be loaded again. A new one is moved once for nothing.
    if (idScanKey && !idScanKey.endsWith(`.${currentKeyId()}`)) await attempt("ID scan", id, () => moveScan(idScanKey, owner), "scans");
  }
  if (done.failed === 0) {
    const { id, payload } = keyCheck();
    await prisma.keyCheck.upsert({ where: { id }, create: { id, payload }, update: { payload } });
  }
  return done;
}

/**
 * Stores the scan again under a new name and then deletes the old one. Each of the two is noted as an upload while no
 * application holds it, so the purge deletes what a crash leaves behind.
 */
async function moveScan(from: string, owner: { dealerSlug: string; creditAppId: string }): Promise<boolean> {
  // A new name each time, so that no other run can take this one for its own and delete it.
  const to = `id-scans/${owner.dealerSlug}/${owner.creditAppId}.${randomBytes(8).toString("hex")}.${currentKeyId()}`;
  const { data, contentType } = await readIdScan(from, owner);
  await storeIdScan(to, owner, data, contentType);
  const isMoved = await prisma.$transaction(async (tx) => {
    const { count } = await tx.creditApp.updateMany({ where: { id: owner.creditAppId, idScanKey: from }, data: { idScanKey: to } });
    if (count === 0) return false; // deleted meanwhile
    await tx.idScanUpload.delete({ where: { key: to } });
    await tx.idScanUpload.create({ data: { key: from } });
    return true;
  });
  await discardUpload(isMoved ? from : to);
  return isMoved;
}
