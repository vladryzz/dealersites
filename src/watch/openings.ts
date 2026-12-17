import { prisma } from "@/db/client";

const DAY_MS = 24 * 60 * 60_000;

/**
 * So many different applications opened by one login within 24 hours are unusual. A used-car lot gets a few
 * applications a week, so this is more than a month's worth: no working day looks like that, but copying them all does.
 * Opening the same one again doesn't count.
 */
export const MANY_OPENINGS = 15;

/** How many applications the busiest login of a dealer, or of the owners, opened within 24 hours, if that is unusual. */
export async function unusualOpenings(whose: { dealerSlug: string } | { role: "OWNER" }, now: Date): Promise<number | null> {
  const opened = await prisma.creditAppAccess.findMany({
    where: { user: whose, at: { gt: new Date(now.getTime() - DAY_MS) } },
    distinct: ["userId", "creditAppId"],
    select: { userId: true },
  });
  const counts = new Map<string, number>();
  for (const { userId } of opened) counts.set(userId, (counts.get(userId) ?? 0) + 1);
  const most = Math.max(0, ...counts.values());
  return most >= MANY_OPENINGS ? most : null;
}
