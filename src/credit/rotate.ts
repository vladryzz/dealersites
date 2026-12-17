import { prisma } from "@/db/client";
import { currentKeyId, decryptPII, encryptPII, keyIdOf, type PiiContext } from "./crypto";
import { errorCode } from "./error-code";
import { isExpired } from "./expired";
import { keyCheck } from "./key-check";
import { discardUpload, readIdScan, storeIdScan } from "./storage";

// Encrypts everything again with the key in PII_ENCRYPTION_KEY, while the site runs. The key before it has to be in
// PII_ENCRYPTION_KEY_OLD meanwhile, also on the host. It can be stopped and run again at any time.

const isCurrent = (payload: string) => keyIdOf(payload) === currentKeyId();
const again = (payload: string, context: PiiContext) => encryptPII(decryptPII<unknown>(payload, context), context);

export type Rotation = { applications: number; scans: number; apps: number; failed: number };

export async function rotateKey(): Promise<Rotation> {
  const done: Rotation = { applications: 0, scans: 0, apps: 0, failed: 0 };
  const attempt = async (what: string, id: string, work: () => Promise<boolean>, count: "applications" | "scans" | "apps") => {
    try {
      if (await work()) done[count]++;
    } catch (error) {
      done.failed++;
      console.error(`${what} not encrypted again`, { id, code: errorCode(error) });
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
      await attempt("Credit application", id, async () => {
        const data = { encrypted: again(encrypted, { kind: "credit-app", ...owner }) };
        // Only if it is still the same: the purge or the owner may have deleted it.
        return (await prisma.creditApp.updateMany({ where: { id, encrypted }, data })).count === 1;
      }, "applications");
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
  const to = `id-scans/${owner.dealerSlug}/${owner.creditAppId}.${currentKeyId()}`;
  // Left from a run that was cut off.
  await discardUpload(to);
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
