import { prisma } from "@/db/client";
import { errorCode } from "@/credit/error-code";
import type { WebsiteState } from "@/generated/prisma/client";

/** How long an answer about one dealer is remembered. A change reaches every server within this. */
const REMEMBER_MS = 15_000;
/** The most a page waits for the database to say. */
const WAIT_MS = 1_000;
/** After a question failed, how long before the database is asked again. */
const RETRY_AFTER_MS = 5_000;

/** For the owner's and the dealer's pages. Always asks the database; a dealer without a row is active. */
export async function readAccount(slug: string): Promise<{ state: WebsiteState; since: Date | null }> {
  const row = await prisma.dealerAccount.findUnique({ where: { dealerSlug: slug } });
  return row ? { state: row.websiteState, since: row.since } : { state: "ACTIVE", since: null };
}

type Memory = {
  /** The last known answer, if the database ever gave one. */
  paused?: boolean;
  /** When the question that gave it was asked. */
  askedAt?: number;
  /** When the last question failed, until one is answered. */
  failedAt?: number;
  /** The number of the question that made this entry. Only a later one may change it. */
  question: number;
};

// One entry per dealer that has a website here, so they don't grow without bound.
const memory = new Map<string, Memory>();
const asking = new Map<string, Promise<boolean>>();
let questions = 0;

/**
 * For the middleware: whether the dealer's website is paused. Remembers an answer for 15 seconds, asks the
 * database once for many requests at once, and never takes longer than a second or throws. When the database
 * can't say, the last known answer counts, and otherwise the website is open.
 */
export function isPaused(slug: string, now: number = Date.now()): Promise<boolean> {
  const known = memory.get(slug);
  if (known?.paused !== undefined && now - known.askedAt! < REMEMBER_MS) return Promise.resolve(known.paused);
  if (known?.failedAt !== undefined && now - known.failedAt < RETRY_AFTER_MS) return Promise.resolve(known.paused ?? false);
  const running = asking.get(slug);
  if (running) return running;
  const question = ask(slug, now).finally(() => asking.delete(slug));
  asking.set(slug, question);
  return question;
}

async function ask(slug: string, now: number): Promise<boolean> {
  const number = ++questions;
  const remember = (change: Omit<Memory, "question">) => {
    const current = memory.get(slug);
    if (current && current.question > number) return; // a later question was answered first
    memory.set(slug, { ...current, ...change, question: number });
  };
  const failed = (error: unknown) => {
    console.error("Website state not read", { code: errorCode(error) });
    remember({ failedAt: now });
    return memory.get(slug)?.paused ?? false;
  };

  // The query goes on after the wait: a late answer still updates the memory, a late failure is only logged.
  const query = readAccount(slug).then(({ state }) => {
    remember({ paused: state === "PAUSED", askedAt: now, failedAt: undefined });
    return state === "PAUSED";
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(failed({ code: "timeout" })), WAIT_MS);
  });
  try {
    return await Promise.race([query.catch(failed), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
