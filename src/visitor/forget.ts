import { prisma } from "@/db/client";
import { LEAD_LIMITS } from "@/leads/limits";

/**
 * Deletes the visitors' keys that no longer count, and says how many. /privacy promises this within 48
 * hours. They count for one, and both the retry job and the daily purge do this.
 */
export async function forgetVisitors(): Promise<number> {
  const { count } = await prisma.lead.updateMany({
    where: { visitorKey: { not: null }, createdAt: { lte: new Date(Date.now() - LEAD_LIMITS.visitor.withinMs) } },
    data: { visitorKey: null },
  });
  return count;
}
