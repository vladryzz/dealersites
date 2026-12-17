import { allDealers, type DealerConfig } from "@/dealers";
import type { StepName } from "@/leads/delivery";
import type { Attention, ImportState } from "./attention";
import type { JobName, JobState } from "./jobs";
import { UNBLOCK } from "./undelivered";
import { MANY_WRONG_CODES, type WrongCodes } from "./wrong-codes";

// What the owner is told about, in words for somebody who isn't a programmer. Never anything about a shopper.

type DealerTrouble = "late" | "reply" | "template" | "adf" | "alert" | "import" | "cars" | "deletions" | "refused" | "applications" | "openings";
/** What concerns every dealer, besides the jobs. */
export type SiteTrouble = "key-missing" | "key-wrong" | "scan-storage" | "session-secret" | "owner-openings" | "wrong-codes";

/** One thing that is wrong now. `key` stays the same for as long as it goes on. */
export type Trouble = {
  key: string;
  since: Date;
  /** How many leads or forms it is about, if it is about some. */
  count: number | null;
  words: TroubleWords;
  /** Somebody wants it so: told once, without a reminder every day. */
  isOnPurpose?: boolean;
};
export type TroubleWords = {
  /** For the subject, after the dealer's name. */
  short: string;
  what: string;
  todo: string;
};

/**
 * From how many failed replies within 24 hours the owner is told. One or two are mostly mistyped addresses,
 * and the dealer is told about each one anyway.
 */
const MANY_REPLIES = 3;
/**
 * Once told, it goes on down to this many. Failures that come about every 8 hours make the count swing between
 * 2 and 3, and each swing would be an email.
 */
const STILL_MANY_REPLIES = 2;

/**
 * Whether failed emails are trouble now. DealerCenter's and the dealer's always go to the same address, so a
 * later one that arrived ends it. A reply that reached another shopper says little about those that failed: it
 * ends nothing while there are many, or a steady trickle would be news several times a day.
 */
function isFailing(step: StepName, { newFailures, isReplyTroubleKnown }: Attention): boolean {
  const { count, worksAgain } = newFailures[step];
  if (step === "reply" && count >= (isReplyTroubleKnown ? STILL_MANY_REPLIES : MANY_REPLIES)) return true;
  return count > 0 && !worksAgain && (step !== "reply" || isReplyTroubleKnown);
}

/**
 * The group of replies that shows that Claude doesn't write them, or null: the latest five, or most of at least
 * five within a day. Once told, it goes on until Claude has written most of the latest five and three quarters of
 * the day's: with a middling share, each swing would be an email. With few leads only the latest five count.
 */
function templateTrouble({ templates: { latest, ofDay, isTroubleKnown } }: Attention) {
  if (ofDay.replies >= 5 && ofDay.templates > ofDay.replies / (isTroubleKnown ? 4 : 2)) return ofDay;
  return latest.replies >= 5 && latest.templates >= (isTroubleKnown ? 3 : 5) ? latest : null;
}

const WEBSITE = "ask whoever looks after the website";
/** Why a template went out, by the start of its code (claude.ts, reply.ts). A code of the review starts with "review_". */
const TEMPLATE_REASONS: { codes: RegExp; why: string; todo: string }[] = [
  { codes: /^off$/, why: "Claude is turned off", todo: `If nobody meant to do that, ${WEBSITE} to remove the setting AI_REPLIES.` },
  { codes: /^(?:missing_key$|(?:review_)?api_40[13]$)/, why: "the key for Claude is missing or refused", todo: `Please ${WEBSITE} to check the setting ANTHROPIC_API_KEY.` },
  {
    codes: /^(?:review_)?api_40[02]$/,
    why: "Claude refuses our requests, which mostly means that there is no money left for it",
    todo: `Look at the credit under Billing in your Anthropic account. If there is enough, ${WEBSITE} to look into it.`,
  },
  { codes: /^(?:review_)?api_429$/, why: "we ask Claude more than your account allows", todo: "Look at the limits in your Anthropic account, and raise the one that is reached." },
  {
    codes: /^(?:review_)?(?:timeout|no_time|api_(?:error|5\d\d))$/,
    why: "Claude was away or too slow",
    todo: `That mostly passes by itself. If it goes on for a day, ${WEBSITE} to look into it.`,
  },
  { codes: /^(?:guard|review)_/, why: "our check turned down what Claude wrote", todo: `Please ${WEBSITE} to run check:replies, which shows what is turned down.` },
];
const TURNED_OFF = TEMPLATE_REASONS[0];
const OTHER_REASON = { why: "Claude's answers couldn't be used", todo: `Please ${WEBSITE} to look into it.` };

/** The most common one, and of two the newer: the codes of the newest replies come first. */
function reasonOf(codes: (string | null)[]) {
  const reasons = codes.map((code) => TEMPLATE_REASONS.find(({ codes }) => codes.test(code ?? "")) ?? OTHER_REASON);
  const times = (reason: (typeof reasons)[number]) => reasons.filter((other) => other === reason).length;
  return reasons.reduce((most, reason) => (times(reason) > times(most) ? reason : most));
}

/** From the latest five, as the cause may have changed. If Claude wrote all of them, from the day's. */
const presentReason = ({ latest, ofDay }: Attention["templates"]) => reasonOf(latest.templates > 0 ? latest.reasons : ofDay.reasons);

/**
 * Whether the templates are wanted: Claude was turned off within a day or the latest five replies, and since then
 * hasn't failed in most of those for another reason.
 */
function isTurnedOff({ latest, ofDay }: Attention["templates"]): boolean {
  const isOff = (code: string | null) => TURNED_OFF.codes.test(code ?? "");
  return [...latest.reasons, ...ofDay.reasons].some(isOff) && latest.reasons.filter((code) => !isOff(code)).length < 3;
}

/** What /admin says about a dealer whose replies Claude doesn't write, or null. */
export function templateNote(attention: Attention): string | null {
  if (!templateTrouble(attention)) return null;
  const { latest } = attention.templates;
  if (latest.templates === 0) return "Claude wrote the latest five replies, but many in the last 24 hours were the standard text";
  return `${latest.templates === latest.replies ? "Now" : "Often"} the standard text, because ${presentReason(attention.templates).why}`;
}

/** "1 lead", "3 leads". */
const many = (count: number, one: string, more = `${one}s`) => (count === 1 ? `1 ${one}` : `${count.toLocaleString("en-US")} ${more}`);

/** "20 cars: 3 more were skipped, 12 have no photo" */
export function gapsText({ cars, skipped, noPrice, noMileage, noPhoto }: NonNullable<Attention["importGaps"]>): string {
  const parts = [
    skipped > 0 && `${skipped.toLocaleString("en-US")} more ${skipped === 1 ? "was" : "were"} skipped`,
    ...([[noPrice, "price"], [noMileage, "mileage"], [noPhoto, "photo"]] as const).map(
      ([count, what]) => count > 0 && `${count.toLocaleString("en-US")} ${count === 1 ? "has" : "have"} no ${what} that we can use`,
    ),
  ].filter((part) => part !== false);
  return `${many(cars, "car")}: ${new Intl.ListFormat("en-US").format(parts)}`;
}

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
  "old-file": {
    short: "DealerCenter's file is old",
    what: "DealerCenter hasn't sent a new file with the cars for more than a day. The website still shows the cars of the old one, so sold cars may be on it and new ones missing.",
    todo: "Ask DealerCenter why the file for this dealer stopped coming. If they say that they send it, ask whoever looks after the website to check the way it takes into the storage.",
  },
};

/**
 * What is wrong with one dealer. Held leads need attention too, but the dealer has an email for those. Nothing
 * about imports that are missing because their job has stopped or hasn't run yet: that is one trouble for all.
 */
export function dealerTroubles(dealer: DealerConfig, attention: Attention, importJob: JobState["state"], now: Date): Trouble[] {
  const { newFailures, lateLeads, importState, importGaps, overdueDeletions, manyRefusals } = attention;
  const troubles: Trouble[] = [];
  const add = (kind: DealerTrouble, since: Date | null, count: number | null, words: TroubleWords, isOnPurpose = false) =>
    troubles.push({ key: `${dealer.slug}:${kind}`, since: since ?? now, count, words, isOnPurpose });

  const DAY = "in the last 24 hours";
  if (lateLeads > 0) {
    add("late", attention.lateSince, lateLeads, {
      short: "emails are stuck",
      what: `${many(lateLeads, "lead has", "leads have")} an email that still hasn't gone out 3 minutes after the form was sent.`,
      todo: "We keep trying for about two hours. If this goes on, check that Resend is working and that your account there is in order.",
    });
  }
  const { reply, adf, alert } = newFailures;
  if (isFailing("reply", attention)) {
    add("reply", reply.since, reply.count, {
      short: reply.count === 1 ? "a reply didn't reach a shopper" : "replies didn't reach shoppers",
      what: `${many(reply.count, "reply", "replies")} to ${reply.count === 1 ? "a shopper" : "shoppers"} didn't arrive or ${reply.count === 1 ? "was" : "were"} marked as spam ${DAY}.`,
      todo: "The dealer is asked to contact these shoppers. Open the emails in your Resend account: they say why each one failed. If an address is right but blocked, remove it under Suppressions there.",
    });
  }
  const template = templateTrouble(attention);
  if (template) {
    const { why, todo } = presentReason(attention.templates);
    // The reason is that of the latest five, so the number is too, if it says enough.
    const { latest } = attention.templates;
    const { templates, replies } = latest.templates >= 3 ? latest : template;
    add("template", template.since, null, {
      short: "Claude doesn't write the replies",
      what: `${templates} of the last ${replies} replies were the dealer's standard text, because ${why}. The shoppers did get an answer, only not to what they asked.`,
      todo: `${todo} This ends after three replies written by Claude, once they are at least three quarters of a day's replies.`,
    }, isTurnedOff(attention.templates));
  }
  if (isFailing("adf", attention)) {
    add("adf", adf.since, adf.count, {
      short: adf.count === 1 ? "a lead didn't reach DealerCenter" : "leads didn't reach DealerCenter",
      what: `${many(adf.count, "lead")} didn't reach DealerCenter or ${adf.count === 1 ? "was" : "were"} marked as spam there ${DAY}.`,
      todo: `Ask DealerCenter whether the address for this dealer's leads is right. Then ${UNBLOCK} The dealer is asked to enter these leads by hand.`,
    });
  }
  if (isFailing("alert", attention)) {
    add("alert", alert.since, alert.count, {
      short: alert.count === 1 ? "an alert didn't reach the dealer" : "alerts didn't reach the dealer",
      what: `${many(alert.count, "alert email")} to the dealer didn't arrive${dealer.notifyEmails.length > 1 ? " at at least one address" : ""} or ${alert.count === 1 ? "was" : "were"} marked as spam ${DAY}.`,
      todo: `Call the dealer: they may not know about these leads. Check the address for their alerts. Then ${UNBLOCK}`,
    });
  }
  if (importState !== "ok" && !isForImportJob(importState, importJob)) {
    add("import", importState === "old-file" ? attention.lastFile : attention.lastGoodImport, null, IMPORT_WORDS[importState]);
  }
  if (importGaps?.isSerious && importState === "ok") {
    add("cars", attention.lastGoodImport, null, {
      short: "the car file has gaps",
      what: `The last file from DealerCenter had ${gapsText(importGaps)}.`,
      todo: "Open the dealer on the page below: the list of imports says which rows were skipped and why. If DealerCenter's file has changed, ask whoever looks after the website to adapt the settings for it.",
    });
  }
  if (overdueDeletions > 0) {
    add("deletions", null, overdueDeletions, {
      short: "old credit applications aren't deleted",
      what: `${many(overdueDeletions, "credit application or ID scan", "credit applications or ID scans")} should have been deleted by now. Nobody can open them any more, but the website promises that they are gone.`,
      todo: "Ask whoever looks after the website to check the daily clean-up and the storage for ID scans.",
    });
  }
  if (attention.failedApplications) {
    const { count, since } = attention.failedApplications;
    add("applications", since, count, {
      short: count === 1 ? "a credit application may not have been saved" : "credit applications may not have been saved",
      what: `${many(count, "credit application")} may not have been saved ${DAY}. The ${count === 1 ? "shopper was" : "shoppers were"} asked to send ${count === 1 ? "it" : "them"} again or call.`,
      todo: "Let the dealer know that somebody may call. If there is no other email from us about the encryption key or the storage for ID photos, ask whoever looks after the website to look for \"Credit application\" in the log.",
    });
  }
  if (attention.unusualOpenings) add("openings", null, attention.unusualOpenings, openingWords(attention.unusualOpenings, "One person at the dealer"));
  if (manyRefusals) {
    add("refused", manyRefusals.since, manyRefusals.count, {
      short: "many forms are being refused",
      what: `${many(manyRefusals.count, "form")} were refused within an hour. Nothing of a refused form is saved.`,
      todo: "Somebody may be flooding the website. Real shoppers who are refused are asked to call, so let the dealer know.",
    });
  }
  return troubles;
}

/** `who`: at the start of a sentence. Not their name: this goes into an email. */
export const openingWords = (count: number, who: string): TroubleWords => ({
  short: "unusually many credit applications were opened",
  what: `${who} opened ${count} different credit applications within 24 hours. That is far more than usual.`,
  todo: "Ask them whether it was them. If not, give their login a new password at once: that signs them out everywhere. Each opened application says who opened it and when.",
});

/** Without saying whose login it is: this goes into an email. The page shows it. */
export const wrongCodeWords = ({ role }: WrongCodes): TroubleWords => ({
  short: "many wrong codes at a login",
  what: `Somebody who knows the password of ${role === "OWNER" ? "an owner's" : "one"} login typed at least ${MANY_WRONG_CODES} wrong codes within an hour. Without the right code nobody gets in.`,
  todo: `"Wrong tries" in the list of ${role === "OWNER" ? "owners" : "who can sign in, on the dealer's page,"} shows which login. Ask that person whether it was them. If not, give the login a new password at once.`,
});

const READ_BY = "Until then nobody can read the stored applications or finish signing in, and you can't either.";
export const SITE_WORDS: Record<Exclude<SiteTrouble, "owner-openings" | "wrong-codes">, TroubleWords> = {
  "key-missing": {
    short: "credit applications are off",
    what: "The encryption key is missing or damaged, so the websites take no credit applications and show the phone number instead.",
    todo: `Ask whoever looks after the website to enter PII_ENCRYPTION_KEY again from the safe copy. ${READ_BY}`,
  },
  "key-wrong": {
    short: "the encryption key is a wrong one",
    what: "The encryption key isn't the one that the stored credit applications were encrypted with.",
    todo: `Ask whoever looks after the website to put back the right PII_ENCRYPTION_KEY from the safe copy, and to keep the wrong one: applications that came in meanwhile need it. The README says how, also if every copy of the right one is lost. ${READ_BY}`,
  },
  "scan-storage": {
    short: "ID photos can't be stored",
    what: "The storage for ID photos failed its test. A credit application with a photo of the ID can't be sent now, but one without still can.",
    todo: "Ask whoever looks after the website to check the storage account and its settings, which start with S3_. We test it again every 10 minutes.",
  },
  "session-secret": {
    short: "nobody can sign in",
    what: "SESSION_SECRET is missing or too short. Nobody can sign in, and forms aren't checked for spam programs.",
    todo: "Ask whoever looks after the website to enter SESSION_SECRET again.",
  },
};

/** Whether a missing import is only what follows from its job not running. */
export const isForImportJob = (importState: ImportState, importJob: JobState["state"]) =>
  (importState === "overdue" && importJob === "stopped") || (importState === "never" && importJob !== "ok");

/** `name`: in the middle of a sentence. */
export const JOB_WORDS: Record<JobName, TroubleWords & { name: string }> = {
  "retry-leads": {
    name: "unfinished emails",
    short: "unfinished emails aren't sent",
    what: "The job that sends unfinished emails has stopped. It should run every minute. New leads still get their first try, but an email that fails isn't tried again.",
    todo: CHECK_JOBS,
  },
  "import-inventory": {
    name: "the inventory import",
    short: "cars aren't updated",
    what: "The job that loads the cars from DealerCenter has stopped. It should run every 3 hours. The websites keep showing the cars they have.",
    todo: CHECK_JOBS,
  },
  "purge-pii": {
    name: "the daily clean-up",
    short: "the daily clean-up has stopped",
    what: "The job that deletes old credit applications and ID scans hasn't finished its work. It should do so once a day.",
    todo: CHECK_JOBS,
  },
};

export const jobTroubles = (jobs: JobState[], now: Date): Trouble[] =>
  jobs
    .filter(({ state }) => state === "stopped")
    .map(({ name, since }) => ({ key: `jobs:${name}`, since: since ?? now, count: null, words: JOB_WORDS[name] }));

/** How a trouble ended. "unknown" and "given-up": it doesn't go on, but nobody should think that all is well. */
export type Ending = { how: "over" | "unknown" | "given-up"; short: string; what: string; todo?: string };

const OVER: Record<DealerTrouble | SiteTrouble | JobName, Omit<Ending, "how">> = {
  late: { short: "emails go out again", what: "No email is stuck any more." },
  reply: { short: "replies go out again", what: `Fewer than ${STILL_MANY_REPLIES} replies failed in the last 24 hours. A later reply went out, and no problem with it was reported for an hour.` },
  template: { short: "Claude writes the replies again", what: "Claude wrote most of the latest replies." },
  adf: { short: "leads reach DealerCenter again", what: "A later lead went to DealerCenter, and no problem with it was reported for an hour." },
  alert: { short: "alerts reach the dealer again", what: "A later alert went to the dealer, and no problem with it was reported for an hour." },
  import: { short: "cars come in from DealerCenter again", what: "The last inventory import worked, and the file from DealerCenter isn't an old one." },
  cars: { short: "the car file has hardly any gaps now", what: "The last file from DealerCenter had the price, mileage and photos of most cars, and few or none were skipped." },
  deletions: { short: "old credit applications are deleted", what: "Everything that should have been deleted is gone." },
  refused: { short: "hardly any forms are refused now", what: "Fewer than 20 forms were refused in the last hour." },
  applications: { short: "credit applications are saved again", what: "A later credit application was saved, or none has failed in the last 24 hours." },
  openings: { short: "no more unusual openings", what: "Nobody at the dealer opened an unusual number of credit applications in the last 24 hours. Each opened one still says who opened it and when." },
  "owner-openings": { short: "no more unusual openings", what: "No owner's login opened an unusual number of credit applications in the last 24 hours." },
  "wrong-codes": { short: "no more wrong codes at a login", what: "Nobody typed many wrong codes for it in the last 24 hours." },
  "key-missing": { short: "the encryption key is back", what: "The websites take credit applications again." },
  "key-wrong": { short: "the encryption key is right again", what: "The stored credit applications can be read again." },
  "scan-storage": { short: "ID photos can be stored again", what: "The storage for ID photos passed its test." },
  "session-secret": { short: "people can sign in again", what: "SESSION_SECRET is there again." },
  "retry-leads": { short: "unfinished emails are sent again", what: "The job that sends unfinished emails works again." },
  "import-inventory": { short: "cars are updated again", what: "The job that loads the cars from DealerCenter works again." },
  "purge-pii": { short: "the daily clean-up works again", what: "The job that deletes old credit applications and ID scans works again." },
};
const STEP_NOUNS: Record<StepName, string> = { reply: "reply to a shopper", adf: "lead for DealerCenter", alert: "alert to the dealer" };
const TEST_FORM = "Send a test form from the dealer's website";
/** How the owner can find out whether it is fixed. */
const STEP_TESTS: Record<StepName, string> = {
  reply: `${TEST_FORM} with your own email address, and check that the reply arrives.`,
  adf: `${TEST_FORM}, and ask the dealer whether the lead shows up in DealerCenter.`,
  alert: `${TEST_FORM}, and ask the dealer whether the alert arrives.`,
};

/** In words only what we know. `attention` is the dealer's, null for a job or a dealer who left. `givenUp`: emails given up since the trouble began. */
export function endingOf(key: string, attention: Attention | null, givenUp: number): Ending {
  // A third part says whose login it is about.
  const kind = key.split(":")[1];
  if (kind === "late" && givenUp > 0) {
    return {
      how: "given-up",
      short: givenUp === 1 ? "a stuck email was never sent" : "stuck emails were never sent",
      what: `We gave up on ${many(givenUp, "email")} after trying for about two hours. Open the dealer on the page below: the list of leads shows which. Make sure that somebody answers these shoppers.`,
    };
  }
  if ((kind === "reply" || kind === "adf" || kind === "alert") && !attention?.newFailures[kind].worksAgain) {
    return {
      how: "unknown",
      short: "no new failures, but maybe not fixed",
      what:
        "There were no new failures in the last 24 hours, but we can't tell whether it is fixed: " +
        `no later ${STEP_NOUNS[kind]} has gone out without a problem yet.`,
      // A dealer who left has no website.
      ...(attention && { todo: STEP_TESTS[kind] }),
    };
  }
  // This version may not know an old one any more.
  return { how: "over", ...(OVER[kind as keyof typeof OVER] ?? { short: "a problem", what: "This is over." }) };
}

/** The dealer that a trouble is about. Undefined for the jobs, which work for all of them. */
export const dealerOf = (key: string): DealerConfig | undefined => allDealers().find(({ slug }) => key.startsWith(`${slug}:`));
