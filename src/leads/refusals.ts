import { after } from "next/server";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import type { RefusalRule } from "@/generated/prisma/client";

// How many forms were turned away, per dealer, hour and rule. Nothing about the forms themselves. In a
// flood one write covers all refusals since the last, so that counting them costs next to nothing.

type Refusals = { dealerSlug: string; rule: RefusalRule; forms: number };

const HOUR_MS = 60 * 60 * 1000;
const LOG_EVERY_MS = 60_000;

const uncounted = new Map<string, Refusals>();
const unlogged = new Map<string, { forms: number; lastAt: number }>();
let isWriting = false;

export function noteRefusal(dealerSlug: string, rule: RefusalRule): void {
  const name = `${dealerSlug}:${rule}`;
  const forms = (uncounted.get(name)?.forms ?? 0) + 1;
  uncounted.set(name, { dealerSlug, rule, forms });
  log(dealerSlug, rule, name);
  after(writeRefusals);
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
    while (uncounted.size > 0) {
      const batch = [...uncounted.values()];
      uncounted.clear();
      const hour = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS);
      for (const { dealerSlug, rule, forms } of batch) {
        await prisma.refusedForms.upsert({
          where: { dealerSlug_hour_rule: { dealerSlug, hour, rule } },
          create: { dealerSlug, hour, rule, forms },
          update: { forms: { increment: forms } },
          select: { forms: true },
        });
      }
    }
  } catch (error) {
    console.error("Refused forms could not be counted", { code: errorCode(error) });
  } finally {
    isWriting = false;
  }
}
