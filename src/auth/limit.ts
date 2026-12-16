import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";
import { prisma } from "@/db/client";
import { secretFor } from "./secret";

// Limits guessing at passwords. Kept in the database, so it holds on every server instance.

export const WINDOW_MS = 15 * 60 * 1000;

/**
 * Failures within the window after which no more are checked. One address runs into its own limit long
 * before the account's, so a single stranger can't lock a dealer out. Many addresses together could,
 * but not for a browser that signed in before: that one has only its own limit.
 */
export const ATTEMPT_LIMITS = { accountAndAddress: 5, address: 20, account: 50, knownBrowser: 10 };

export type LoginSource = {
  /** Trimmed and in lowercase. */
  email: string;
  address: string;
  /** Set if this browser signed in to this account before. */
  browserId?: string;
};

const keyed = (text: string) => createHmac("sha256", secretFor("login-attempts")).update(text).digest("hex");

/** One visitor with IPv6 has a whole network of addresses: its first 64 bits. */
function network(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!isIPv6(address)) return address;
  const [start, end] = address.split("%")[0].split("::");
  const groups = start ? start.split(":") : [];
  const rest = end ? end.split(":") : [];
  if (end !== undefined) groups.push(...Array(8 - groups.length - rest.length).fill("0"), ...rest);
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

const keysOf = ({ email, address, browserId }: LoginSource) => ({
  accountKey: keyed(`account:${email}`),
  addressKey: keyed(`address:${network(address)}`),
  browserKey: browserId ? keyed(`browser:${browserId}`) : null,
});

/**
 * Counts an attempt as failed before its password is checked, so that simultaneous ones can't all
 * pass. False if there were too many; that one isn't counted, so trying again never extends the wait.
 */
export async function startAttempt(source: LoginSource): Promise<boolean> {
  const { accountKey, addressKey, browserKey } = keysOf(source);
  const now = new Date();
  const recent = { at: { gt: new Date(now.getTime() - WINDOW_MS) } };
  return prisma.$transaction(async (tx) => {
    // Always in the same order, so two logins can't wait for each other.
    for (const key of [accountKey, addressKey].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`login:${key}`}))`;
    }
    const limits = browserKey
      ? [{ where: { accountKey, browserKey }, limit: ATTEMPT_LIMITS.knownBrowser }]
      : [
          { where: { accountKey, addressKey, browserKey: null }, limit: ATTEMPT_LIMITS.accountAndAddress },
          { where: { addressKey }, limit: ATTEMPT_LIMITS.address },
          { where: { accountKey, browserKey: null }, limit: ATTEMPT_LIMITS.account },
        ];
    for (const { where, limit } of limits) {
      if ((await tx.loginAttempt.count({ where: { ...where, ...recent } })) >= limit) return false;
    }
    await tx.loginAttempt.create({ data: { accountKey, addressKey, browserKey, at: now } });
    return true;
  });
}

/** After a success: forgets this visitor's failures, and everybody's that no longer count. */
export async function clearAttempts(source: LoginSource): Promise<void> {
  const { accountKey, addressKey, browserKey } = keysOf(source);
  await prisma.loginAttempt.deleteMany({
    where: {
      OR: [
        { accountKey, ...(browserKey ? { browserKey } : { addressKey, browserKey: null }) },
        { at: { lte: new Date(Date.now() - WINDOW_MS) } },
      ],
    },
  });
}
