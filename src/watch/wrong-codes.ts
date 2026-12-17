import { prisma } from "@/db/client";
import type { Role } from "@/generated/prisma/client";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** So many wrong codes of one login within an hour are more than somebody who mistypes. */
export const MANY_WRONG_CODES = 5;

export type WrongCodes = { userId: string; role: Role; dealerSlug: string | null; since: Date };

/**
 * The logins with many wrong codes in the last 24 hours. Only who gave the right password is asked for a code, so
 * somebody else may know that password. Codes while an app is being set up don't count.
 */
export async function loginsWithWrongCodes(now: Date): Promise<WrongCodes[]> {
  const events = await prisma.loginEvent.findMany({
    where: { ok: false, step: { in: ["CODE", "RECOVERY_CODE"] }, userId: { not: null }, at: { gt: new Date(now.getTime() - DAY_MS - HOUR_MS) } },
    orderBy: { at: "asc" },
    select: { userId: true, at: true, user: { select: { role: true, dealerSlug: true } } },
  });
  const times = new Map<string, Date[]>();
  const found = new Map<string, WrongCodes>();
  for (const { userId, at, user } of events) {
    if (!userId || !user) continue;
    const all = [...(times.get(userId) ?? []), at];
    times.set(userId, all);
    const first = all.at(-MANY_WRONG_CODES);
    const isMany = first && at.getTime() - first.getTime() <= HOUR_MS && at.getTime() > now.getTime() - DAY_MS;
    if (isMany && !found.has(userId)) found.set(userId, { userId, ...user, since: first });
  }
  return [...found.values()];
}
