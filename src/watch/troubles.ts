import { allDealers, type DealerConfig } from "@/dealers";
import type { Attention, ImportState } from "./attention";
import type { JobName, StoppedJob } from "./jobs";

// What the owner is told about, in words for somebody who isn't a programmer. Never anything about a shopper.

type DealerTrouble = "late" | "reply" | "adf" | "alert" | "import" | "deletions" | "refused";

/** One thing that is wrong now. `key` stays the same for as long as it goes on. */
export type Trouble = { key: string; since: Date; words: TroubleWords };
type TroubleWords = {
  /** For the subject, after the dealer's name. */
  short: string;
  what: string;
  todo: string;
};

/** "1 lead", "3 leads". */
const many = (count: number, one: string, more = `${one}s`) => (count === 1 ? `1 ${one}` : `${count.toLocaleString("en-US")} ${more}`);

const CHECK_JOBS = "Ask whoever looks after the website to check the scheduled jobs in Vercel and their log.";
const IMPORT_WORDS: Record<Exclude<ImportState, "ok">, TroubleWords> = {
  failed: {
    short: "the inventory import failed",
    what: "The last inventory import failed, so the website shows the cars of the last one that worked.",
    todo: "Open the dealer on the page below. The list of imports says what went wrong.",
  },
  overdue: {
    short: "the inventory import is overdue",
    what: "The inventory import is overdue, so the cars on the website may be out of date. It should run every 3 hours.",
    todo: CHECK_JOBS,
  },
  never: { short: "no inventory import has run", what: "No inventory import has run yet, so the website has no cars from DealerCenter.", todo: CHECK_JOBS },
};

/** What is wrong with one dealer. Held leads need attention too, but the dealer has an email for those. */
export function dealerTroubles({ slug }: DealerConfig, attention: Attention, now: Date): Trouble[] {
  const { newFailures, lateLeads, importState, overdueDeletions, manyRefusals } = attention;
  const troubles: Trouble[] = [];
  const add = (kind: DealerTrouble, since: Date | null, words: TroubleWords) => troubles.push({ key: `${slug}:${kind}`, since: since ?? now, words });

  const DAY = "in the last 24 hours";
  if (lateLeads > 0) {
    add("late", attention.lateSince, {
      short: "emails are stuck",
      what: `${many(lateLeads, "lead has", "leads have")} an email that still hasn't gone out 3 minutes after the form was sent.`,
      todo: "We keep trying for about two hours. If this goes on, check that Resend is working and that your account there is in order.",
    });
  }
  const { reply, adf, alert } = newFailures;
  if (reply.count > 0) {
    add("reply", reply.since, {
      short: reply.count === 1 ? "a reply didn't reach a shopper" : "replies didn't reach shoppers",
      what: `${many(reply.count, "reply", "replies")} to ${reply.count === 1 ? "a shopper" : "shoppers"} didn't arrive or ${reply.count === 1 ? "was" : "were"} marked as spam ${DAY}.`,
      todo: "The dealer is asked to contact these shoppers. One is usually a mistyped address. If there are more, look at the emails in your Resend account.",
    });
  }
  if (adf.count > 0) {
    add("adf", adf.since, {
      short: adf.count === 1 ? "a lead didn't reach DealerCenter" : "leads didn't reach DealerCenter",
      what: `${many(adf.count, "lead")} didn't reach DealerCenter or ${adf.count === 1 ? "was" : "were"} marked as spam there ${DAY}.`,
      todo: "Ask DealerCenter whether the address for this dealer's leads is right. The dealer is asked to enter these leads by hand.",
    });
  }
  if (alert.count > 0) {
    add("alert", alert.since, {
      short: alert.count === 1 ? "an alert didn't reach the dealer" : "alerts didn't reach the dealer",
      what: `${many(alert.count, "alert email")} to the dealer didn't arrive or ${alert.count === 1 ? "was" : "were"} marked as spam ${DAY}.`,
      todo: "Call the dealer: they may not know about these leads. Then check the address for their alerts.",
    });
  }
  if (importState !== "ok") {
    add("import", attention.lastGoodImport, IMPORT_WORDS[importState]);
  }
  if (overdueDeletions > 0) {
    add("deletions", null, {
      short: "old credit applications aren't deleted",
      what: `${many(overdueDeletions, "credit application or ID scan", "credit applications or ID scans")} should have been deleted by now. Nobody can open them any more, but the website promises that they are gone.`,
      todo: "Ask whoever looks after the website to check the daily clean-up and the storage for ID scans.",
    });
  }
  if (manyRefusals) {
    add("refused", manyRefusals.since, {
      short: "many forms are being refused",
      what: `${many(manyRefusals.count, "form")} were refused within about an hour. Nothing of a refused form is saved.`,
      todo: "Somebody may be flooding the website. Real shoppers who are refused are asked to call, so let the dealer know.",
    });
  }
  return troubles;
}

export const JOB_WORDS: Record<JobName, TroubleWords> = {
  "retry-leads": {
    short: "unfinished emails aren't sent",
    what: "The job that sends unfinished emails has stopped. It should run every minute. New leads still get their first try, but an email that fails isn't tried again.",
    todo: CHECK_JOBS,
  },
  "import-inventory": {
    short: "cars aren't updated",
    what: "The job that loads the cars from DealerCenter has stopped. It should run every 3 hours. The websites keep showing the cars they have.",
    todo: CHECK_JOBS,
  },
  "purge-pii": {
    short: "the daily clean-up has stopped",
    what: "The job that deletes old credit applications and ID scans hasn't finished its work. It should do so once a day.",
    todo: CHECK_JOBS,
  },
};

export const jobTroubles = (stopped: StoppedJob[], now: Date): Trouble[] =>
  stopped.map(({ name, lastSuccess }) => ({ key: `jobs:${name}`, since: lastSuccess ?? now, words: JOB_WORDS[name] }));

/** How it is told that one is over. Only what we know: a failed email isn't repaired, there are just no new ones. */
const OVER: Record<DealerTrouble | JobName, { short: string; what: string }> = {
  late: { short: "emails go out again", what: "No email is stuck any more." },
  reply: { short: "replies arrive again", what: "No reply to a shopper has failed in the last 24 hours." },
  adf: { short: "leads reach DealerCenter again", what: "No lead has failed to reach DealerCenter in the last 24 hours." },
  alert: { short: "alerts reach the dealer again", what: "No alert to the dealer has failed in the last 24 hours." },
  import: { short: "the inventory import works again", what: "The inventory import works again." },
  deletions: { short: "old credit applications are deleted", what: "Everything that should have been deleted is gone." },
  refused: { short: "hardly any forms are refused now", what: "Fewer than 20 forms were refused in the last hour." },
  "retry-leads": { short: "unfinished emails are sent again", what: "The job that sends unfinished emails works again." },
  "import-inventory": { short: "cars are updated again", what: "The job that loads the cars from DealerCenter works again." },
  "purge-pii": { short: "the daily clean-up works again", what: "The job that deletes old credit applications and ID scans works again." },
};

/** Null for one that this version doesn't know any more. */
export const overWords = (key: string) => OVER[key.slice(key.indexOf(":") + 1) as keyof typeof OVER] ?? null;

/** The dealer that a trouble is about. Undefined for the jobs, which work for all of them. */
export const dealerOf = (key: string): DealerConfig | undefined => allDealers().find(({ slug }) => key.startsWith(`${slug}:`));
