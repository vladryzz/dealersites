import { createHmac } from "node:crypto";
import { prisma } from "@/db/client";
import { networks } from "@/visitor/address";
import { secretFor } from "./secret";

// Limits guessing at passwords. Kept in the database, so it holds on every server instance.

export const WINDOW_MS = 15 * 60 * 1000;

/**
 * Failures within the window after which no more are checked. One address runs into its own limit long
 * before the account's, so a single stranger can't lock a dealer out. Somebody with a /48 of IPv6 has
 * 65,536 addresses in our sense, so that network has limits too. They are higher, because it can also
 * hold several customers. Hundreds of addresses together could use up the account's limit, but a
 * browser that signed in before has only its own.
 */
export const ATTEMPT_LIMITS = { accountAndAddress: 5, address: 20, accountAndNetwork: 20, network: 100, account: 500, knownBrowser: 10 };
/**
 * For the codes of the second step. Whoever gets there knows the password already, so the account's limit is low:
 * of a million codes three are right at a time, and 10 guesses in 15 minutes find one in about a year.
 */
export const CODE_LIMITS: typeof ATTEMPT_LIMITS = { ...ATTEMPT_LIMITS, account: 10 };

export type LoginSource = {
  /** Whose password: the email, trimmed and in lowercase. For a code, the user's id after "code:". */
  email: string;
  /** Null if the host didn't say. */
  address: string | null;
  /** Set if this browser signed in to this account before. */
  browserId?: string;
};

const keyed = (text: string) => createHmac("sha256", secretFor("login-attempts")).update(text).digest("hex");

function keysOf({ email, address, browserId }: LoginSource) {
  const { visitor, customer } = address === null ? { visitor: null, customer: null } : networks(address);
  return {
    accountKey: keyed(`account:${email}`),
    addressKey: visitor && keyed(`address:${visitor}`),
    networkKey: customer && keyed(`network:${customer}`),
    browserKey: browserId ? keyed(`browser:${browserId}`) : null,
  };
}

/**
 * Counts an attempt as failed before its password is checked, so that simultaneous ones can't all
 * pass. False if there were too many; that one isn't counted, so trying again never extends the wait.
 */
export async function startAttempt(source: LoginSource, most = ATTEMPT_LIMITS): Promise<boolean> {
  const keys = keysOf(source);
  const { accountKey, addressKey, networkKey, browserKey } = keys;
  const now = new Date();
  const recent = { at: { gt: new Date(now.getTime() - WINDOW_MS) } };
  return prisma.$transaction(async (tx) => {
    // Always in the same order, so two logins can't wait for each other.
    for (const key of [accountKey, addressKey, networkKey].filter((key) => key !== null).sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`login:${key}`}))`;
    }
    const limits = browserKey
      ? [{ where: { accountKey, browserKey }, limit: most.knownBrowser }]
      : [
          // Without an address there is nothing to tell strangers apart by, so they don't share a limit.
          ...(addressKey
            ? [
                { where: { accountKey, addressKey, browserKey: null }, limit: most.accountAndAddress },
                { where: { addressKey }, limit: most.address },
              ]
            : []),
          ...(networkKey
            ? [
                { where: { accountKey, networkKey, browserKey: null }, limit: most.accountAndNetwork },
                { where: { networkKey }, limit: most.network },
              ]
            : []),
          { where: { accountKey, browserKey: null }, limit: most.account },
        ];
    for (const { where, limit } of limits) {
      if ((await tx.loginAttempt.count({ where: { ...where, ...recent } })) >= limit) return false;
    }
    await tx.loginAttempt.create({ data: { ...keys, at: now } });
    return true;
  });
}

/** After a success: forgets this visitor's failures. */
export async function clearAttempts(source: LoginSource): Promise<void> {
  const { accountKey, addressKey, browserKey } = keysOf(source);
  await prisma.loginAttempt.deleteMany({
    where: { accountKey, ...(browserKey ? { browserKey } : { addressKey, browserKey: null }) },
  });
}

/** For the daily purge: deletes the attempts that no longer count, and says how many. */
export async function deleteOldAttempts(): Promise<number> {
  const { count } = await prisma.loginAttempt.deleteMany({ where: { at: { lte: new Date(Date.now() - WINDOW_MS) } } });
  return count;
}
