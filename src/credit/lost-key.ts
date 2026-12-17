import { resetSecondStep } from "@/auth/second-step";
import { prisma } from "@/db/client";
import { decryptPII, DecryptError, type PiiContext } from "./crypto";
import { keyCheck, keyState } from "./key-check";

// The last way out when every copy of PII_ENCRYPTION_KEY is gone: from now on the new key is the right one. What the
// lost key encrypted can't be read again. It stays where it is until its 90 days are over, in case a copy turns up.

export type Lost = { applications: number; scans: number; logins: number };

async function findLost() {
  const state = await keyState();
  if (state === "missing") throw new Error("PII_ENCRYPTION_KEY is missing or not a valid key. Nothing was changed.");
  if (state === "ok") throw new Error("The key that was used until now still works, so nothing is lost. To change it, use pnpm rotate-key. Nothing was changed.");
  const applications = await prisma.creditApp.findMany({
    where: { NOT: { encrypted: "" }, purgeAfter: { gt: new Date() } },
    select: { id: true, encrypted: true, idScanKey: true, lead: { select: { dealerSlug: true } } },
  });
  const users = await prisma.user.findMany({ where: { totpSecret: { not: null } }, select: { id: true, totpSecret: true } });
  return {
    applications: applications.filter(
      ({ id, encrypted, lead }) => lead && !opens(encrypted, { kind: "credit-app", dealerSlug: lead.dealerSlug, creditAppId: id }),
    ),
    users: users.filter(({ id, totpSecret }) => !opens(totpSecret!, { kind: "totp", userId: id })),
  };
}

function opens(payload: string, context: PiiContext): boolean {
  try {
    decryptPII(payload, context);
    return true;
  } catch (error) {
    if (error instanceof DecryptError) return false;
    throw error;
  }
}

const numbers = ({ applications, users }: Awaited<ReturnType<typeof findLost>>): Lost => ({
  applications: applications.length,
  scans: applications.filter(({ idScanKey }) => idScanKey).length,
  logins: users.length,
});

/** What can't be read any more. Changes nothing. Throws if the key isn't lost. */
export const whatIsLost = async (): Promise<Lost> => numbers(await findLost());

/** Makes the new key the right one. Logins whose app can't be checked any more set up a new one. */
export async function acceptLostKey(): Promise<Lost> {
  const lost = await findLost();
  await prisma.$transaction(
    async (tx) => {
      for (const { id } of lost.users) await resetSecondStep(tx, id);
      const { id, payload } = keyCheck();
      await tx.keyCheck.upsert({ where: { id }, create: { id, payload }, update: { payload } });
    },
    { timeout: 30_000 },
  );
  return numbers(lost);
}
