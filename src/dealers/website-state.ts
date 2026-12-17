import { errorCode } from "@/credit/error-code";
import { DATABASE_LIMITS_MS } from "@/db/limits";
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

/** What `work` comes to, or a failure with the code "timeout" after `ms`. It goes on after that, and nobody hears how it ends. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject({ code: "timeout" }), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const logFailure = (error: unknown) => console.error("Website state not read", { code: errorCode(error) });

/**
 * For the owner's and the dealer's pages, which have more to show than this: null if the database can't say within
 * a second. Then the page must not claim any state.
 */
const orNull = <T>(work: Promise<T>): Promise<T | null> =>
  within(WAIT_MS, work).catch((error) => {
    logFailure(error);
    return null;
  });

export const tryReadAccount = (slug: string) => orNull(readAccount(slug));

/** The state of every dealer who has one, with one question. The others are active. */
export const tryReadStates = () => orNull(readStates());

async function readStates(): Promise<Map<string, WebsiteState>> {
  const { prisma } = await import("@/db/client");
  const rows = await prisma.dealerAccount.findMany({ select: { dealerSlug: true, websiteState: true } });
  return new Map(rows.map(({ dealerSlug, websiteState }) => [dealerSlug, websiteState]));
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

/** A question to the database, shared by everybody who wants to know meanwhile. */
type Question = {
  /** Once its answer is in the memory, or it has failed. Never fails itself. */
  isOver: Promise<void>;
  /** Notes that it failed, or that somebody gave up waiting. */
  failed: (error: unknown) => void;
  /** Somebody gave up waiting. It may still be answered. */
  isLate: boolean;
};

// One entry per dealer that has a website here, so they don't grow without bound.
const memory = new Map<string, Memory>();
const asking = new Map<string, Question>();
let questions = 0;

/**
 * For the middleware: whether the dealer's website is paused. Remembers an answer for 15 seconds, asks the
 * database once for many requests at once, never throws, and holds a page up for a second at most. When the database
 * can't say, the last known answer counts, and otherwise the website is open. Only for the slug of a dealer who
 * exists, so resolve the host first: each slug asked for costs a question and is remembered for good.
 *
 * A form that meets a server without any answer yet, as right after a start, waits as long as a connection may take:
 * a lead that goes through during a pause can't be taken back. How long one request waits decides nothing for another.
 */
export async function isPaused(slug: string, now: number = Date.now(), isForm = false): Promise<boolean> {
  const known = memory.get(slug);
  if (known?.paused !== undefined && now - known.askedAt! < REMEMBER_MS) return known.paused;
  const waitsLonger = isForm && known?.paused === undefined;
  let question = asking.get(slug);
  if (known?.failedAt !== undefined && now - known.failedAt < RETRY_AFTER_MS) {
    // Nothing new is asked now. But a question that was only too slow for a page may still be answered.
    if (!waitsLonger || !question) return known.paused ?? false;
  } else if (!question || question.isLate) {
    question = ask(slug, now);
  }
  await within(waitsLonger ? DATABASE_LIMITS_MS.connect : WAIT_MS, question.isOver).catch(question.failed);
  return memory.get(slug)?.paused ?? false;
}

function ask(slug: string, now: number): Question {
  const number = ++questions;
  const started = performance.now();
  let hasFailed = false;
  const failed = (error: unknown) => {
    const known: Memory = memory.get(slug) ?? { answered: 0 };
    // Only its first failure counts: after the wait, the query usually fails as well.
    if (!hasFailed && known.answered < number) memory.set(slug, { ...known, failedAt: now + performance.now() - started });
    hasFailed = true;
    logFailure(error);
  };

  // The query goes on after the wait: a late answer still updates the memory, a late failure is only logged.
  const isOver = readAccount(slug)
    .then(({ state }) => {
      if ((memory.get(slug)?.answered ?? 0) < number) memory.set(slug, { paused: state === "PAUSED", askedAt: now, answered: number });
    }, failed)
    .finally(() => {
      if (asking.get(slug) === question) asking.delete(slug);
    });
  const question: Question = {
    isOver,
    isLate: false,
    failed: (error) => {
      // However many give up, it is said once.
      if (!question.isLate) failed(error);
      question.isLate = true;
    },
  };
  asking.set(slug, question);
  return question;
}
