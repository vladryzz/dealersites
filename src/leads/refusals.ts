import { after } from "next/server";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import type { RefusalRule } from "@/generated/prisma/client";

// How many forms were turned away, per dealer, ten minutes and rule. Nothing about the forms themselves. In a
// flood one write covers all refusals since the last, so that counting them costs next to nothing.

type Refusals = { dealerSlug: string; startsAt: Date; rule: RefusalRule; forms: number };

const HOUR_MS = 60 * 60 * 1000;
const COUNTED_BY_MS = 10 * 60_000;
const LOG_EVERY_MS = 60_000;

/** So many counts are kept while the database can't take them. With more, the oldest are dropped. */
export const MOST_UNCOUNTED = 500;

const uncounted = new Map<string, Refusals>();
const unlogged = new Map<string, { forms: number; lastAt: number }>();
let isWriting = false;

/** Counts it after the response. */
export function noteRefusal(dealerSlug: string, rule: RefusalRule): void {
  note(dealerSlug, rule);
  after(writeRefusals);
}

/** Counts it now, for whoever runs after the response already. */
export function countRefusal(dealerSlug: string, rule: RefusalRule): Promise<void> {
  note(dealerSlug, rule);
  return writeRefusals();
}

function note(dealerSlug: string, rule: RefusalRule) {
  keep({ dealerSlug, startsAt: new Date(Math.floor(Date.now() / COUNTED_BY_MS) * COUNTED_BY_MS), rule, forms: 1 });
  log(dealerSlug, rule, `${dealerSlug}:${rule}`);
}

function keep(refusals: Refusals) {
  const name = `${refusals.dealerSlug}:${refusals.rule}:${refusals.startsAt.getTime()}`;
  uncounted.set(name, { ...refusals, forms: refusals.forms + (uncounted.get(name)?.forms ?? 0) });
  if (uncounted.size <= MOST_UNCOUNTED) return;
  const [[oldest]] = [...uncounted].sort(([, a], [, b]) => a.startsAt.getTime() - b.startsAt.getTime());
  uncounted.delete(oldest);
}

/** At most one line a minute per dealer and rule. It says how many there were since the line before. */
function log(dealer: string, rule: RefusalRule, name: string) {
  const { forms, lastAt } = unlogged.get(name) ?? { forms: 0, lastAt: 0 };
  const isDue = Date.now() - lastAt >= LOG_EVERY_MS;
  unlogged.set(name, isDue ? { forms: 0, lastAt: Date.now() } : { forms: forms + 1, lastAt });
  if (isDue) console.warn("Forms refused", { dealer, code: rule.toLowerCase(), forms: forms + 1 });
}

async function writeRefusals(): Promise<void> {
  if (isWriting) return; // that run takes these along
  isWriting = true;
  try {
    for (let next = takeOne(); next; next = takeOne()) {
      const { dealerSlug, startsAt, rule, forms } = next;
      try {
        await prisma.refusedForms.upsert({
          where: { dealerSlug_startsAt_rule: { dealerSlug, startsAt, rule } },
          create: { dealerSlug, startsAt, rule, forms },
          update: { forms: { increment: forms } },
          select: { forms: true },
        });
      } catch (error) {
        keep(next); // for the next time somebody is refused
        throw error;
      }
    }
  } catch (error) {
    console.error("Refused forms could not be counted", { code: errorCode(error) });
  } finally {
    isWriting = false;
  }
}

function takeOne(): Refusals | undefined {
  const [first] = uncounted;
  if (!first) return undefined;
  uncounted.delete(first[0]);
  return first[1];
}

/** /admin shows the last 24 hours. */
const KEPT_DAYS = 30;

/** For the daily purge: deletes the counts that nobody needs any more, and says how many. */
export async function deleteOldRefusals(): Promise<number> {
  const { count } = await prisma.refusedForms.deleteMany({ where: { startsAt: { lt: new Date(Date.now() - KEPT_DAYS * 24 * HOUR_MS) } } });
  return count;
}
