import { platformHost } from "@/auth/platform";
import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import { allDealers } from "@/dealers";
import type { Trouble as TroubleRow } from "@/generated/prisma/client";
import { newNotice, sendDueNotices } from "@/leads/notice";
import { formatMoment } from "@/portal/format";
import { attentionOf } from "./attention";
import { stoppedJobs, type JobName } from "./jobs";
import { ownerAddresses } from "./owner-address";
import { dealerOf, dealerTroubles, jobTroubles, overWords, type Trouble } from "./troubles";

// Tells the owner when something breaks, while it stays broken, and when it is over. A row per trouble holds
// what is so and what the owner's last email said. They differ only until the next email.

const HOUR_MS = 60 * 60 * 1000;
/** After an email about a trouble, the next one about the same trouble waits this long, so one that comes and goes stays bearable. */
const PAUSE_MS = HOUR_MS;
const REMIND_EVERY_MS = 24 * HOUR_MS;

/** Everything that is wrong now, as /admin shows it. `ranNow` has just done its work, which isn't noted yet. */
async function currentTroubles(now: Date, ranNow?: JobName): Promise<Trouble[]> {
  const troubles = jobTroubles((await stoppedJobs(now)).filter(({ name }) => name !== ranNow), now);
  for (const dealer of allDealers()) troubles.push(...dealerTroubles(dealer, await attentionOf(dealer, now), now));
  return troubles;
}

/**
 * Compares what is wrong with what the owner knows, and writes an email for sendDueNotices if there is news.
 * Never throws. False if the check itself failed.
 */
export async function checkForTrouble({ ranNow }: { ranNow?: JobName } = {}): Promise<boolean> {
  if (ownerAddresses().length === 0) return true; // /admin says so
  try {
    const now = new Date();
    const troubles = await currentTroubles(now, ranNow);
    await prisma.$transaction(async (tx) => {
      // One run at a time, so that two can't both find the same news.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('owner-alert'))`;
      // While an email is on its way, what it says must stay what is noted here.
      if (await tx.notice.findFirst({ where: { kind: "OWNER", nextAttemptAt: { not: null } }, select: { id: true } })) return;

      const rows = new Map((await tx.trouble.findMany()).map((row) => [row.key, row]));
      for (const { key, since } of troubles) {
        if (rows.get(key)?.isOn) continue;
        rows.set(key, await tx.trouble.upsert({ where: { key }, create: { key, since, isOn: true }, update: { since, isOn: true } }));
      }
      const isStillOn = new Set(troubles.map(({ key }) => key));
      const over = [...rows.values()].filter(({ key, isOn }) => isOn && !isStillOn.has(key)).map(({ key }) => key);
      if (over.length > 0) await tx.trouble.updateMany({ where: { key: { in: over } }, data: { isOn: false } });
      for (const key of over) rows.set(key, { ...rows.get(key)!, isOn: false });

      const news = [...rows.values()].filter((row) => isNews(row, now));
      if (news.length === 0) return;
      const notice = await tx.notice.create({ data: { kind: "OWNER", ...newNotice(now, buildNotice(news, troubles)) } });
      await tx.trouble.updateMany({ where: { key: { in: news.map(({ key }) => key) } }, data: { noticeId: notice.id } });
    });
    return true;
  } catch (error) {
    console.error("Check for trouble failed", { code: errorCode(error) });
    return false;
  }
}

/** It started or ended since the owner's last email about it, or has gone on for a day since. */
function isNews({ isOn, toldOn, toldAt }: TroubleRow, now: Date): boolean {
  const sinceTold = toldAt ? now.getTime() - toldAt.getTime() : Infinity;
  return isOn === toldOn ? isOn && sinceTold >= REMIND_EVERY_MS : sinceTold >= PAUSE_MS;
}

/** For the two jobs that don't run every minute, before their own work: without them nobody would notice that the retry job is dead. */
export async function watchFromOtherJob(): Promise<void> {
  await checkForTrouble();
  // So that they keep most of their time for themselves.
  await sendDueNotices(Date.now() + 15_000);
}

function buildNotice(news: TroubleRow[], troubles: Trouble[]): { subject: string; text: string } {
  const nameOf = (key: string) => (key.startsWith("jobs:") ? "All dealers" : (dealerOf(key)?.name ?? key.split(":")[0]));
  const time = (key: string, date: Date) => formatMoment(date, (dealerOf(key) ?? allDealers()[0]).timeZone);
  const on = (rows: TroubleRow[]) =>
    rows.map(({ key, since }) => {
      const { what, todo } = troubles.find((trouble) => trouble.key === key)!.words;
      return `${nameOf(key)}: ${what}\nSince: ${time(key, since)}\nWhat to do: ${todo}`;
    });
  const isOver = news.filter(({ isOn }) => !isOn);
  const over = isOver.map(({ key, since }) => `${nameOf(key)}: ${overWords(key)?.what ?? "This is over."}\nIt started: ${time(key, since)}`);
  const section = (title: string, items: string[]) => (items.length > 0 ? [title, ...items] : []);

  const [{ key }] = news;
  const subject =
    news.length > 1
      ? isOver.length === news.length ? `${news.length} problems are over` : `${news.length} things need your attention`
      : isOver.length === 1
        ? `Over: ${overWords(key)?.short ?? "a problem"} (${nameOf(key)})`
        : `${news[0].toldOn ? "Still: " : ""}${nameOf(key)}: ${troubles.find((trouble) => trouble.key === key)!.words.short}`;
  const host = platformHost();
  return {
    subject,
    text: [
      ...section("NEW", on(news.filter(({ isOn, toldOn }) => isOn && !toldOn))),
      ...section("STILL NOT FIXED", on(news.filter(({ isOn, toldOn }) => isOn && toldOn))),
      ...section("OVER", over),
      `See all dealers: ${host ? `https://${host}/admin` : "open the owner's page."}`,
      ...(isOver.length < news.length ? ["We write again when it is over, and once a day until then."] : []),
    ].join("\n\n"),
  };
}
