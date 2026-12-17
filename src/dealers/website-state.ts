import { errorCode } from "@/credit/error-code";
import type { WebsiteState } from "@/generated/prisma/client";

/** How long an answer about one dealer is remembered. A change reaches every server within this. */
const REMEMBER_MS = 15_000;
/** The most a page waits for the database to say. */
const WAIT_MS = 1_000;
/** After a question failed, how long before the database is asked again. */
const RETRY_AFTER_MS = 5_000;

type Account = { state: WebsiteState; since: Date | null };

/** Always asks the database; a dealer without a row is active. */
export async function readAccount(slug: string): Promise<Account> {
  // Loaded only now: without DATABASE_URL it throws, and then the middleware couldn't answer for any address.
  const { prisma } = await import("@/db/client");
  const row = await prisma.dealerAccount.findUnique({ where: { dealerSlug: slug } });
  return row ? { state: row.websiteState, since: row.since } : { state: "ACTIVE", since: null };
}

/**
 * For the owner's and the dealer's pages, which have more to show than this: null if the database can't say within
 * a second. Then the page must not claim any state.
 */
export async function tryReadAccount(slug: string): Promise<Account | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject({ code: "timeout" }), WAIT_MS);
  });
  try {
    return await Promise.race([readAccount(slug), timeout]);
  } catch (error) {
    console.error("Website state not read", { code: errorCode(error) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type Memory = {
  /** The last known answer, if the database ever gave one. */
  paused?: boolean;
  /** When the question that gave it was asked. */
  askedAt?: number;
  /** When the last question failed, until one is answered. */
  failedAt?: number;
  /** The number of the last question that was answered, or 0. What an earlier one brings no longer counts. */
  answered: number;
};

// One entry per dealer that has a website here, so they don't grow without bound.
const memory = new Map<string, Memory>();
const asking = new Map<string, Promise<boolean>>();
let questions = 0;

/**
 * For the middleware: whether the dealer's website is paused. Remembers an answer for 15 seconds, asks the
 * database once for many requests at once, and never takes longer than a second or throws. When the database
 * can't say, the last known answer counts, and otherwise the website is open. Only for the slug of a dealer who
 * exists, so resolve the host first: each slug asked for costs a question and is remembered for good.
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
  const started = performance.now();
  let hasFailed = false;
  const failed = (error: unknown) => {
    console.error("Website state not read", { code: errorCode(error) });
    const known: Memory = memory.get(slug) ?? { answered: 0 };
    // Only its first failure counts: after the wait, the query usually fails as well.
    if (!hasFailed && known.answered < number) memory.set(slug, { ...known, failedAt: now + performance.now() - started });
    hasFailed = true;
    return known.paused ?? false;
  };

  // The query goes on after the wait: a late answer still updates the memory, a late failure is only logged.
  const query = readAccount(slug).then(({ state }) => {
    const paused = state === "PAUSED";
    if ((memory.get(slug)?.answered ?? 0) < number) memory.set(slug, { paused, askedAt: now, answered: number });
    return paused;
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
