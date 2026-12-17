import { platformHost } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { allDealers } from "@/dealers";
import type { Prisma, Trouble as TroubleRow } from "@/generated/prisma/client";
import { STEP_FIELDS } from "@/leads/delivery";
import { newNotice, sendDueNotices } from "@/leads/notice";
import { NOT_HELD } from "@/leads/process";
import { formatMoment } from "@/portal/format";
import { attentionOf, type Attention } from "./attention";
import { jobStates, type JobName, type JobState } from "./jobs";
import { ownerAddresses, ownerAddressMark } from "./owner-address";
import { siteTroubles } from "./site";
import { dealerOf, dealerTroubles, endingOf, isForImportJob, jobTroubles, type Ending, type Trouble } from "./troubles";
import { TEST_SUBJECT } from "./undelivered";

// Tells the owner when something breaks, while it stays broken, and when it is over. A row per trouble holds
// what is so and what the owner's last email said. They differ only until the next email.

const HOUR_MS = 60 * 60 * 1000;
/** After an email about a trouble, the next one about the same trouble waits this long, so one that comes and goes stays bearable. */
const PAUSE_MS = HOUR_MS;
const REMIND_EVERY_MS = 24 * HOUR_MS;
const TEST_EVERY_MS = 24 * HOUR_MS;
/** More leads or forms than the last email said are news from this many on, if they are this many times as many. */
const MUCH_WORSE_FROM = 3;
const MUCH_WORSE_TIMES = 3;

/** As of one moment: what is wrong, and how each dealer is doing whose data could be read. */
type Situation = { troubles: Trouble[]; importJob: JobState["state"]; dealers: Map<string, Attention> };

/** Everything that is wrong now, as /admin shows it. `ranNow` has just done its work, which isn't noted yet. */
async function look(now: Date, ranNow?: JobName): Promise<Situation> {
  const jobs = (await jobStates(now)).filter(({ name }) => name !== ranNow);
  const importJob = jobs.find(({ name }) => name === "import-inventory")?.state ?? "ok";
  const troubles = [...jobTroubles(jobs, now), ...(await siteTroubles(now))];
  const dealers: Situation["dealers"] = new Map();
  for (const dealer of allDealers()) {
    try {
      const attention = await attentionOf(dealer, now);
      dealers.set(dealer.slug, attention);
      troubles.push(...dealerTroubles(dealer, attention, importJob, now));
    } catch (error) {
      // The others and the jobs still count.
      console.error("Check of a dealer failed", { dealer: dealer.slug, code: errorCode(error) });
    }
  }
  return { troubles, importJob, dealers };
}

/** Whether we can't say how it is with a trouble: the dealer's data couldn't be read, or the import job has stopped. */
function isUnclear(key: string, { importJob, dealers }: Situation): boolean {
  const dealer = dealerOf(key);
  if (!dealer) return false;
  const attention = dealers.get(dealer.slug);
  if (!attention) return true;
  // What the last file lacked is known only while imports work.
  if (key === `${dealer.slug}:cars`) return attention.importState !== "ok";
  return key === `${dealer.slug}:import` && isForImportJob(attention.importState, importJob);
}

/**
 * Compares what is wrong with what the owner knows, and writes an email for sendDueNotices if there is news.
 * Never throws. False if the check itself failed, for one dealer or for all.
 */
export async function checkForTrouble({ ranNow }: { ranNow?: JobName } = {}): Promise<boolean> {
  if (ownerAddresses().length === 0) return true; // /admin says so
  try {
    const now = new Date();
    const situation = await look(now, ranNow);
    const { troubles } = situation;
    await prisma.$transaction(async (tx) => {
      // One run at a time, so that two can't both find the same news.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('owner-alert'))`;
      // While an email is on its way, what it says must stay what is noted here.
      if (await tx.notice.findFirst({ where: { kind: "OWNER", nextAttemptAt: { not: null } }, select: { id: true } })) return;

      // What is unclear stays as it is noted.
      const rows = new Map((await tx.trouble.findMany()).filter(({ key }) => !isUnclear(key, situation)).map((row) => [row.key, row]));
      for (const { key, since } of troubles) {
        if (rows.get(key)?.isOn) continue;
        rows.set(key, await tx.trouble.upsert({ where: { key }, create: { key, since, isOn: true }, update: { since, isOn: true } }));
      }
      const isStillOn = new Set(troubles.map(({ key }) => key));
      const ended = [...rows.values()].filter(({ key, isOn }) => isOn && !isStillOn.has(key)).map(({ key }) => key);
      if (ended.length > 0) await tx.trouble.updateMany({ where: { key: { in: ended } }, data: { isOn: false } });
      for (const key of ended) rows.set(key, { ...rows.get(key)!, isOn: false });

      const news: News[] = [];
      for (const row of rows.values()) {
        const trouble = troubles.find(({ key }) => key === row.key);
        const kind = kindOfNews(row, trouble, now);
        if (!kind) continue;
        if (trouble && kind !== "ended") news.push({ key: row.key, since: row.since, kind, isOnPurpose: trouble.isOnPurpose, ...trouble.words });
        else {
          const { how, ...words } = endingOf(row.key, situation.dealers.get(dealerOf(row.key)?.slug ?? "") ?? null, await givenUpSince(tx, row));
          news.push({ key: row.key, since: row.since, kind: how, ...words });
        }
      }
      // The first email to an address proves that it works, so it doesn't wait for something to break.
      const before = await tx.notice.findFirst({ where: { kind: "OWNER" }, orderBy: { createdAt: "desc" }, select: { sentTo: true, failedAt: true } });
      const isNewAddress = before?.sentTo !== ownerAddressMark();
      // After one that failed, so that the warning on /admin can end although nothing else breaks.
      const isTestDue = before?.failedAt != null && now.getTime() - before.failedAt.getTime() >= TEST_EVERY_MS;
      if (news.length === 0 && !isNewAddress && !isTestDue) return;
      const text = news.length > 0 || isNewAddress ? buildNotice(news, isNewAddress) : testNotice();
      const notice = await tx.notice.create({ data: { kind: "OWNER", ...newNotice(now, text) } });
      for (const { key } of news) {
        const trouble = troubles.find((other) => other.key === key);
        await tx.trouble.update({ where: { key }, data: { noticeId: notice.id, count: trouble?.count ?? null, toldOnPurpose: trouble?.isOnPurpose ?? false } });
      }
    });
    return situation.dealers.size === allDealers().length;
  } catch (error) {
    console.error("Check for trouble failed", { code: errorCode(error) });
    return false;
  }
}

/**
 * What we know about the owner's present address, or null if an email arrived there and none has failed since:
 * nothing bad was heard of it for an hour. `at`: when the last one was sent, or when it failed.
 */
export async function ownerAddressCheck(now: Date): Promise<{ state: "unwritten" | "on-its-way" } | { state: "sent" | "failed"; at: Date } | null> {
  const toOwner = { kind: "OWNER", sentTo: ownerAddressMark() } as const;
  const newest = { orderBy: { createdAt: "desc" } } as const;
  const failed = await prisma.notice.findFirst({ where: { ...toOwner, failedAt: { not: null } }, ...newest });
  const good = { ...toOwner, failedAt: null, problem: null, ...(failed && { createdAt: { gt: failed.createdAt } }) };
  if (await prisma.notice.findFirst({ where: { ...good, sentAt: { lte: new Date(now.getTime() - HOUR_MS) } }, select: { id: true } })) return null;
  const sent = await prisma.notice.findFirst({ where: { ...good, sentAt: { not: null } }, ...newest });
  if (sent?.sentAt) return { state: "sent", at: sent.sentAt };
  if (failed?.failedAt) return { state: "failed", at: failed.failedAt };
  const isOnItsWay = (await prisma.notice.count({ where: { kind: "OWNER", nextAttemptAt: { not: null } } })) > 0;
  return { state: isOnItsWay ? "on-its-way" : "unwritten" };
}

/** How many of a dealer's emails were given up since they were stuck. */
async function givenUpSince(tx: Prisma.TransactionClient, { key, since }: TroubleRow): Promise<number> {
  const dealer = dealerOf(key);
  if (key !== `${dealer?.slug}:late`) return 0;
  let count = 0;
  for (const { status, failedAt } of Object.values(STEP_FIELDS)) {
    count += await tx.lead.count({ where: { dealerSlug: dealer!.slug, ...NOT_HELD, [status]: "FAILED", [failedAt]: { gte: since } } });
  }
  return count;
}

type News = { key: string; since: Date; kind: "new" | "worse" | "still" | Ending["how"]; short: string; what: string; todo?: string; isOnPurpose?: boolean };

/** It started, ended, is no longer wanted or got much worse since the owner's last email about it, or has gone on for a day since. */
function kindOfNews({ isOn, toldOn, toldAt, toldCount, toldOnPurpose }: TroubleRow, trouble: Trouble | undefined, now: Date): "new" | "worse" | "still" | "ended" | null {
  const sinceTold = toldAt ? now.getTime() - toldAt.getTime() : Infinity;
  if (sinceTold < PAUSE_MS) return null;
  if (isOn !== toldOn) return isOn ? "new" : "ended";
  if (!isOn) return null;
  // Claude was turned on again, say, but with a wrong key.
  if (toldOnPurpose && !trouble?.isOnPurpose) return "new";
  const count = trouble?.count ?? null;
  if (count !== null && toldCount !== null && count >= Math.max(MUCH_WORSE_FROM, MUCH_WORSE_TIMES * toldCount)) return "worse";
  return sinceTold >= REMIND_EVERY_MS && !trouble?.isOnPurpose ? "still" : null;
}

/** For the two jobs that don't run every minute, before their own work: without them nobody would notice that the retry job is dead. */
export async function watchFromOtherJob(): Promise<void> {
  await checkForTrouble();
  // So that they keep most of their time for themselves.
  await sendDueNotices(Date.now() + 15_000);
}

const TITLES: [News["kind"], string][] = [
  ["new", "NEW"],
  ["worse", "MUCH WORSE"],
  ["still", "STILL NOT FIXED"],
  ["given-up", "GIVEN UP"],
  ["unknown", "NO REMINDERS FROM NOW ON"],
  ["over", "OVER"],
];
const GOES_ON = new Set<News["kind"]>(["new", "worse", "still"]);
const PREFIXES: Partial<Record<News["kind"], string>> = { worse: "Worse: ", still: "Still: " };

const NEW_ADDRESS = "Alerts now go to this address. We write here when something about the dealer websites breaks.";

function allDealersLine(): string {
  const host = platformHost();
  return `See all dealers: ${host ? `https://${host}/admin` : "open the owner's page."}`;
}

function testNotice(): { subject: string; text: string } {
  const text =
    ownerAddresses().length > 1
      ? "One of your addresses doesn't get our emails. See the owner's page."
      : "Our last email to you didn't arrive. This is a test, and we send one a day until it arrives. If you can read this, it did. There is nothing to do.";
  return { subject: TEST_SUBJECT, text: [text, allDealersLine()].join("\n\n") };
}

function buildNotice(news: News[], isNewAddress: boolean): { subject: string; text: string } {
  const nameOf = (key: string) => (/^(?:jobs|all):/.test(key) ? "All dealers" : (dealerOf(key)?.name ?? key.split(":")[0]));
  const itemOf = ({ key, kind, since, what, todo }: News) =>
    [
      `${nameOf(key)}: ${what}`,
      `${GOES_ON.has(kind) ? "Since" : "It started"}: ${formatMoment(since, (dealerOf(key) ?? allDealers()[0]).timeZone)}`,
      ...(todo ? [`What to do: ${todo}`] : []),
    ].join("\n");
  const sections = TITLES.flatMap(([kind, title]) => {
    const items = news.filter((item) => item.kind === kind).map(itemOf);
    return items.length > 0 ? [title, ...items] : [];
  });
  const goesOn = news.filter(({ kind }) => GOES_ON.has(kind));
  const hasReminder = goesOn.some(({ isOnPurpose }) => !isOnPurpose);
  return {
    subject: news.length > 0 ? subjectOf(news, nameOf) : "Alerts now go to this address",
    text: [
      ...sections,
      ...(isNewAddress ? [news.length > 0 ? NEW_ADDRESS : `${NEW_ADDRESS} There is nothing to do.`] : []),
      allDealersLine(),
      ...(goesOn.length > 0 ? [`We write again when something changes${hasReminder ? ", and once a day until then" : ""}.`] : []),
    ].join("\n\n"),
  };
}

function subjectOf(news: News[], nameOf: (key: string) => string): string {
  if (news.length > 1) {
    if (news.every(({ kind }) => kind === "over")) return `${news.length} problems are over`;
    return `${news.length} things ${news.some(({ kind }) => GOES_ON.has(kind)) ? "need your attention" : "have changed"}`;
  }
  const [{ key, kind, short }] = news;
  return kind === "over" ? `Over: ${short} (${nameOf(key)})` : `${PREFIXES[kind] ?? ""}${nameOf(key)}: ${short}`;
}
