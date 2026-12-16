import type { Prisma } from "@/generated/prisma/client";
import { DATABASE_LIMITS_MS } from "./limits";

/**
 * Takes a lock that lasts until the transaction ends. False if somebody else held it for too long. Asks
 * again and again, because a wait on the server would count as a query without an answer. If this server
 * then falls silent, the database ends the transaction, so nobody else waits for long.
 */
export async function takeLock(tx: Prisma.TransactionClient, name: string, patienceMs: number): Promise<boolean> {
  const giveUpAt = performance.now() + patienceMs;
  for (;;) {
    const [{ isOurs }] = await tx.$queryRaw<{ isOurs: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext(${name})) AS "isOurs",
        set_config('idle_in_transaction_session_timeout', ${String(DATABASE_LIMITS_MS.idleWithLock)}, true)`;
    if (isOurs) return true;
    if (performance.now() >= giveUpAt) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
